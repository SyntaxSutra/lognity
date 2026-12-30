#include "wal.h"

#include <fcntl.h>
#include <unistd.h>

#include <algorithm>
#include <cerrno>
#include <charconv>
#include <cstdio>
#include <filesystem>
#include <system_error>

#include "crc32c.h"

namespace oo {
namespace {

constexpr std::string_view kMagic = "\xF7OOW";

template <class T>
void put(std::string& out, T value) {
  for (size_t i = 0; i < sizeof(T); ++i) out += static_cast<char>(value >> (8 * i));
}

template <class T>
T take(std::string_view bytes, size_t at) {
  T value = 0;
  for (size_t i = 0; i < sizeof(T); ++i)
    value |= static_cast<T>(static_cast<unsigned char>(bytes[at + i])) << (8 * i);
  return value;
}

bool parse_u64(std::string_view s, uint64_t& out) {
  const auto r = std::from_chars(s.data(), s.data() + s.size(), out);
  return r.ec == std::errc() && r.ptr == s.data() + s.size() && !s.empty();
}

// Version 1 was a text format. Each line began with a checksum: "a1b2c3d4 1 CREATED ...".
bool is_version_1(std::string_view bytes) {
  return bytes.size() > 8 && bytes[8] == ' ' &&
         bytes.substr(0, 8).find_first_not_of("0123456789abcdef") == std::string_view::npos;
}

std::string prepare(std::string dir) {
  make_dirs(dir);
  return dir;
}

}  // namespace

static void check_size(const Record& r) {
  if (r.type.empty() || r.type.size() > 0xFF || r.job_id.empty() || r.job_id.size() > 0xFFFF ||
      r.data.size() > 0xFFFFFFFF - sizeof r.synced)
    throw std::invalid_argument("record field is empty or too long");
}

std::string encode_record(const Record& r) {
  check_size(r);
  std::string data;
  put<uint64_t>(data, r.synced);
  data += r.data;
  std::string head(kMagic);
  put<uint8_t>(head, kFormatVersion);
  put<uint8_t>(head, static_cast<uint8_t>(r.type.size()));
  put<uint16_t>(head, static_cast<uint16_t>(r.job_id.size()));
  put<uint32_t>(head, static_cast<uint32_t>(data.size()));
  put<uint64_t>(head, r.seq);
  const std::string body = r.type + r.job_id + data;
  put<uint32_t>(head, crc32c(head + body));
  return head + body;
}

Decoded decode_record(std::string_view bytes, Record& out, size_t& size) {
  if (bytes.size() < kHeaderSize) return Decoded::Incomplete;
  if (bytes.substr(0, 4) != kMagic) return Decoded::Damaged;
  const size_t type_len = take<uint8_t>(bytes, 5), job_len = take<uint16_t>(bytes, 6),
               data_len = take<uint32_t>(bytes, 8);
  const size_t total = kHeaderSize + type_len + job_len + data_len;
  if (bytes.size() < total) return Decoded::Incomplete;
  std::string checked(bytes.substr(0, 20));
  checked += bytes.substr(kHeaderSize, total - kHeaderSize);
  if (take<uint32_t>(bytes, 20) != crc32c(checked)) return Decoded::Damaged;
  const auto version = take<uint8_t>(bytes, 4);
  if (version != kFormatVersion && version != 2) return Decoded::NewerVersion;
  out.seq = take<uint64_t>(bytes, 12);
  out.type = bytes.substr(kHeaderSize, type_len);
  out.job_id = bytes.substr(kHeaderSize + type_len, job_len);
  std::string_view data = bytes.substr(kHeaderSize + type_len + job_len, data_len);
  if (version == 2) {
    out.synced = out.seq - 1;  // it does not say, so assume the worst about damage before it
  } else {
    if (data.size() < sizeof out.synced) return Decoded::Damaged;
    out.synced = take<uint64_t>(data, 0);
    data.remove_prefix(sizeof out.synced);
  }
  out.data = data;
  size = total;
  return Decoded::Ok;
}

Wal::Wal(std::string dir, Options options)
    : dir_(prepare(std::move(dir))), options_(options), lock_(dir_) {}

Wal::~Wal() {
  if (fd_ >= 0) ::close(fd_);
}

std::string Wal::segment_path(uint64_t first_seq) const {
  char name[40];
  std::snprintf(name, sizeof name, "wal-%020llu.log", static_cast<unsigned long long>(first_seq));
  return dir_ + "/" + name;
}

void Wal::open_segment(uint64_t first_seq) {
  const std::string path = segment_path(first_seq);
  const int fd = ::open(path.c_str(), O_WRONLY | O_CREAT | O_APPEND | O_CLOEXEC, 0644);
  if (fd < 0) throw std::system_error(errno, std::generic_category(), "open " + path);
  if (fd_ >= 0) ::close(fd_);
  fd_ = fd;
  // A killed process may have left records in the page cache only. We are about
  // to act on what we replayed, so force it to disk first. The folder is synced
  // too: without that, a new file can vanish in a power cut.
  fsync_fd(fd_);
  fsync_dir(dir_);
  segments_[first_seq] = path;
}

void Wal::replay_segment(uint64_t first_seq, bool is_last, uint64_t after_seq, uint64_t& expected,
                         RecoveryInfo& info, const std::function<void(const Record&)>& apply) {
  const std::string path = segments_.at(first_seq);
  const std::string bytes = read_file(path);
  const std::string_view all = bytes;
  // Never treat an old log as one big torn record. Other strange bytes at the start are no
  // reason to refuse: a power cut during the first write to a new segment leaves such bytes.
  if (is_version_1(all))
    throw CorruptLog(path + ": this is not a log file this version can read");
  Record r;
  size_t pos = 0, size = 0;
  while (pos < all.size()) {
    const Decoded result = decode_record(all.substr(pos), r, size);
    if (result == Decoded::NewerVersion)
      throw CorruptLog(path + ": written by a newer version of Lognity");
    if (result == Decoded::Ok) {
      if (r.seq != expected)
        throw CorruptLog(path + ": expected record " + std::to_string(expected) + ", found " +
                         std::to_string(r.seq));
      ++expected;
      if (r.seq > after_seq) {
        apply(r);
        ++info.records;
      }
      pos += size;
      continue;
    }
    // Bad record. It is a torn tail if it was never synced. A disk may save the end of one
    // write and lose its middle, so good records can follow. They say whether this one was
    // synced when they were written. The length field may itself be damaged, so look for the
    // next magic bytes instead of trusting it. Older segments were fully synced.
    bool was_synced = !is_last;
    for (size_t p = all.find(kMagic, pos + 1); p != std::string_view::npos && !was_synced;
         p = all.find(kMagic, p + 1)) {
      Record later;
      const Decoded found = decode_record(all.substr(p), later, size);
      was_synced = found == Decoded::NewerVersion ||
                   (found == Decoded::Ok && later.synced >= expected);
    }
    if (was_synced)
      throw CorruptLog(path + ": damaged record at byte " + std::to_string(pos) +
                       " (expected record " + std::to_string(expected) + ")");
    info.truncated_bytes = all.size() - pos;
    if (::truncate(path.c_str(), static_cast<off_t>(pos)) != 0)
      throw std::system_error(errno, std::generic_category(), "truncate " + path);
    return;  // open_segment() fsyncs the shortened file
  }
}

Wal::RecoveryInfo Wal::recover(uint64_t after_seq,
                               const std::function<void(const Record&)>& apply) {
  std::lock_guard lock(mu_);
  if (fd_ >= 0) throw std::logic_error("Wal::recover called twice");
  for (const auto& entry : std::filesystem::directory_iterator(dir_)) {
    const std::string name = entry.path().filename().string();
    uint64_t first = 0;
    if (name.size() == 28 && name.rfind("wal-", 0) == 0 && name.substr(24) == ".log" &&
        parse_u64(std::string_view(name).substr(4, 20), first))
      segments_[first] = entry.path().string();
  }

  RecoveryInfo info;
  uint64_t expected = 1;
  if (!segments_.empty()) {
    // Start at the last segment that begins at or before the first record we need.
    auto it = segments_.upper_bound(after_seq + 1);
    if (it == segments_.begin()) throw CorruptLog(dir_ + ": the oldest log segment is missing");
    --it;
    expected = it->first;
    for (; it != segments_.end(); ++it) {
      if (it->first != expected) throw CorruptLog(dir_ + ": a log segment is missing");
      replay_segment(it->first, std::next(it) == segments_.end(), after_seq, expected, info, apply);
    }
  }
  if (expected <= after_seq)
    throw CorruptLog(dir_ + ": the log ends before the snapshot it should follow");
  last_seq_ = durable_seq_ = expected - 1;
  open_segment(segments_.empty() ? 1 : segments_.rbegin()->first);
  return info;
}

uint64_t Wal::append(std::string type, std::string job_id, std::string data) {
  std::lock_guard lock(mu_);
  if (failed_) throw WalFailed("log is closed after an earlier write error");
  if (fd_ < 0) throw std::logic_error("Wal::append before recover");
  Record r{last_seq_ + 1, std::move(type), std::move(job_id), std::move(data)};
  check_size(r);
  pending_.push_back(std::move(r));
  return ++last_seq_;
}

void Wal::write_batch(int fd, const std::vector<Record>& batch) {
  std::string bytes;
  for (const Record& r : batch) bytes += encode_record(r);

  const auto hit = [&](Fault fault, const char* type) {
    if (!options_.faults) return false;
    for (const Record& r : batch)
      if (r.type == type && options_.faults->hit(fault, r.job_id)) return true;
    return false;
  };
  if (hit(Fault::BeforeCreatedWrite, "CREATED")) crash_now("before CREATED was written");
  if (hit(Fault::BeforeDoneWrite, "DONE")) crash_now("before DONE was written");
  if (hit(Fault::DiskFull, "CREATED")) {
    write_all(fd, std::string_view(bytes).substr(0, bytes.size() / 2));
    throw std::runtime_error("no space left on device (simulated)");
  }
  const off_t start = ::lseek(fd, 0, SEEK_END);
  write_all(fd, bytes);
  if (hit(Fault::PowerCut, "CREATED")) {
    // A power cut may keep any part of what was never synced. Keep half.
    if (::ftruncate(fd, start + static_cast<off_t>(bytes.size() / 2)) != 0) ::_exit(1);
    crash_now("power cut before fsync");
  }
  if (hit(Fault::AfterCreatedWrite, "CREATED")) crash_now("after write, before fsync");
  fsync_fd(fd);
}

// Group commit. The first thread to arrive becomes the leader: it takes every
// queued record and does one write and one fsync for all of them. Threads that
// arrive during that fsync queue up, and one of them leads the next batch.
void Wal::sync(uint64_t seq) {
  std::unique_lock lock(mu_);
  if (seq > last_seq_) throw std::logic_error("Wal::sync of a record that was never appended");
  while (durable_seq_ < seq) {
    if (failed_) throw WalFailed("log is closed after an earlier write error");
    if (flushing_) {
      cv_.wait(lock);
      continue;
    }
    flushing_ = true;
    std::vector<Record> batch;
    if (options_.group_commit) {
      batch.swap(pending_);
    } else {
      batch.push_back(std::move(pending_.front()));
      pending_.erase(pending_.begin());
    }
    for (Record& r : batch) r.synced = durable_seq_;
    const int fd = fd_;
    lock.unlock();

    std::string error;
    try {
      write_batch(fd, batch);
    } catch (const std::exception& e) {
      error = e.what();
    }

    lock.lock();
    flushing_ = false;
    if (error.empty()) {
      durable_seq_ = batch.back().seq;
      ++fsyncs_;
    } else {
      failed_ = true;  // memory is now ahead of the disk, so stop for good
    }
    cv_.notify_all();
    if (failed_) throw WalFailed("log write failed: " + error);
  }
}

void Wal::rotate() {
  sync(last_seq());
  std::unique_lock lock(mu_);
  cv_.wait(lock, [&] { return !flushing_; });
  if (!pending_.empty()) throw std::logic_error("Wal::rotate during append");
  if (segments_.rbegin()->first == last_seq_ + 1) return;  // still empty
  open_segment(last_seq_ + 1);
}

std::vector<Record> Wal::read(uint64_t after_seq, size_t limit) const {
  std::vector<std::string> paths;
  uint64_t durable = 0;
  {
    std::lock_guard lock(mu_);
    durable = durable_seq_;
    auto it = segments_.upper_bound(after_seq + 1);
    if (it != segments_.begin()) --it;
    for (; it != segments_.end(); ++it) paths.push_back(it->second);
  }
  std::vector<Record> out;
  Record r;
  for (const std::string& path : paths) {
    if (out.size() >= limit) break;
    const std::string bytes = read_file(path);
    const std::string_view all = bytes;
    for (size_t pos = 0, size = 0; pos < all.size() && out.size() < limit; pos += size) {
      // Bytes past the last durable record may be a write in progress.
      if (r.seq == durable) return out;
      if (decode_record(all.substr(pos), r, size) != Decoded::Ok)
        throw CorruptLog(path + ": damaged record");
      if (r.seq > durable) return out;
      if (r.seq > after_seq) out.push_back(r);
    }
  }
  return out;
}

uint64_t Wal::last_seq() const {
  std::lock_guard lock(mu_);
  return last_seq_;
}
uint64_t Wal::durable_seq() const {
  std::lock_guard lock(mu_);
  return durable_seq_;
}
uint64_t Wal::fsync_count() const {
  std::lock_guard lock(mu_);
  return fsyncs_;
}

std::vector<Wal::Segment> Wal::segments() const {
  std::map<uint64_t, std::string> paths;
  {
    std::lock_guard lock(mu_);
    paths = segments_;
  }
  std::vector<Segment> out;
  for (const auto& [first, path] : paths) out.push_back({first, std::filesystem::file_size(path)});
  return out;
}

}  // namespace oo
