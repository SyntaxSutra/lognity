#include "wal.h"

#include <gtest/gtest.h>
#include <sys/resource.h>

#include <atomic>
#include <csignal>
#include <thread>

#include "crc32c.h"
#include "temp_dir.h"

using namespace oo;

namespace {
const char* kFirst = "/wal-00000000000000000001.log";

std::vector<Record> replay(const std::string& dir, uint64_t after = 0,
                           Wal::RecoveryInfo* info = nullptr) {
  std::vector<Record> out;
  Wal wal(dir);
  auto i = wal.recover(after, [&](const Record& r) { out.push_back(r); });
  if (info) *info = i;
  return out;
}

// Byte offsets where each record of a segment starts, plus the end of the file.
std::vector<size_t> offsets(const std::string& bytes) {
  std::vector<size_t> out{0};
  Record r;
  size_t size = 0;
  while (out.back() < bytes.size() &&
         decode_record(std::string_view(bytes).substr(out.back()), r, size) == Decoded::Ok)
    out.push_back(out.back() + size);
  return out;
}

void write_records(const std::string& dir, int n) {
  Wal wal(dir);
  wal.recover(0, [](const Record&) {});
  for (int i = 0; i < n; ++i)
    wal.sync(wal.append("CREATED", "job-" + std::to_string(i), "{\"n\":" + std::to_string(i) + "}"));
}
}  // namespace

TEST(Crc32c, MatchesThePublishedCheckValue) { EXPECT_EQ(crc32c("123456789"), 0xE3069283u); }

TEST(Wal, EmptyLogReplaysNothing) {
  TempDir d;
  EXPECT_TRUE(replay(d.path).empty());
  EXPECT_TRUE(std::filesystem::exists(d.path + kFirst));
}

TEST(Wal, ReplaysRecordsInOrder) {
  TempDir d;
  write_records(d.path, 3);
  const auto r = replay(d.path);
  ASSERT_EQ(r.size(), 3u);
  EXPECT_EQ(r[0].seq, 1u);
  EXPECT_EQ(r[2].seq, 3u);
  EXPECT_EQ(r[2].type, "CREATED");
  EXPECT_EQ(r[2].job_id, "job-2");
  EXPECT_EQ(r[2].data, "{\"n\":2}");
}

// A crash can stop a write after any byte. Try every one of them.
TEST(Wal, TornLastRecordIsCutOffAtEveryPossibleByte) {
  TempDir d;
  write_records(d.path, 3);
  const std::string full = slurp(d.path + kFirst);
  const size_t third = offsets(full).at(2);
  for (size_t len = third; len < full.size(); ++len) {
    spit(d.path + kFirst, full.substr(0, len));
    Wal::RecoveryInfo info;
    EXPECT_EQ(replay(d.path, 0, &info).size(), 2u) << "cut at " << len;
    EXPECT_EQ(info.truncated_bytes, len - third);
    EXPECT_EQ(slurp(d.path + kFirst), full.substr(0, third));
  }
}

// A power cut during the first write to a new segment may leave zeros or nonsense at its
// very start. Found by sim_test, seeds 22 and 534: the engine refused to start.
TEST(Wal, TornFirstRecordOfANewSegmentIsCutOff) {
  TempDir d;
  {
    Wal wal(d.path);
    wal.recover(0, [](const Record&) {});
    wal.sync(wal.append("CREATED", "j", "{}"));
    wal.rotate();
  }
  const std::string second = d.path + "/wal-00000000000000000002.log";
  const std::string good = encode_record({2, "CREATED", "j", "{}"});
  for (const std::string& start : {std::string(good.size(), '\0'), "\x01" + good.substr(1)}) {
    spit(second, start);
    Wal::RecoveryInfo info;
    EXPECT_EQ(replay(d.path, 0, &info).size(), 1u);
    EXPECT_EQ(info.truncated_bytes, good.size());
    EXPECT_EQ(slurp(second), "");
    // The same bytes with a good record behind them are not an unfinished write.
    spit(second, start + encode_record({3, "CREATED", "k", "{}", 2}));
    EXPECT_THROW(replay(d.path), CorruptLog);
    spit(second, "");
  }
}

// One write can hold many records, and a power cut may keep the last and damage the first.
// Found by sim_test, seed 101775. Only a record that had been synced before may stop the engine.
TEST(Wal, DamageInsideAnUnfinishedWriteIsCutOff) {
  TempDir d;
  write_records(d.path, 1);
  const std::string saved = slurp(d.path + kFirst);
  std::string damaged = encode_record({2, "CREATED", "j", "{}", 1});
  damaged[30] ^= 1;
  spit(d.path + kFirst, saved + damaged + encode_record({3, "CREATED", "k", "{}", 1}));
  EXPECT_EQ(replay(d.path).size(), 1u);
  EXPECT_EQ(slurp(d.path + kFirst), saved);

  // Record 3 was written when record 2 was already safe, so this is a broken disk.
  const std::string broken = saved + damaged + encode_record({3, "CREATED", "k", "{}", 2});
  spit(d.path + kFirst, broken);
  EXPECT_THROW(replay(d.path), CorruptLog);
  EXPECT_EQ(slurp(d.path + kFirst), broken);
}

TEST(Wal, RecordsWrittenTogetherShareWhatWasSynced) {
  TempDir d;
  {
    Wal wal(d.path);
    wal.recover(0, [](const Record&) {});
    wal.sync(wal.append("A", "j", "{}"));
    wal.append("B", "j", "{}");
    wal.sync(wal.append("C", "j", "{}"));
  }
  const auto r = replay(d.path);
  ASSERT_EQ(r.size(), 3u);
  EXPECT_EQ(r[0].synced, 0u);
  EXPECT_EQ(r[1].synced, 1u);
  EXPECT_EQ(r[2].synced, 1u);
}

// Logs written by version 2 have no `synced`. They must load, and new records go behind them.
TEST(Wal, ReadsLogsOfVersionTwo) {
  const auto old_record = [](uint64_t seq) {
    const std::string body = "CREATEDj{}";
    std::string head("\xF7OOW\x02\x07\x01\x00\x02\x00\x00\x00", 12);
    for (int i = 0; i < 8; ++i) head += static_cast<char>(seq >> (8 * i));
    const uint32_t crc = crc32c(head + body);
    for (int i = 0; i < 4; ++i) head += static_cast<char>(crc >> (8 * i));
    return head + body;
  };
  TempDir d;
  const std::string old = old_record(1) + old_record(2);
  spit(d.path + kFirst, old);
  write_records(d.path, 1);
  const auto r = replay(d.path);
  ASSERT_EQ(r.size(), 3u);
  EXPECT_EQ(r[1].data, "{}");
  EXPECT_EQ(slurp(d.path + kFirst).substr(0, old.size()), old);

  std::string bytes = old;
  bytes[30] ^= 1;  // record 1 is damaged, and record 2 cannot say that this is harmless
  spit(d.path + kFirst, bytes);
  EXPECT_THROW(replay(d.path), CorruptLog);
}

TEST(Wal, AppendsCleanlyAfterATornTail) {
  TempDir d;
  write_records(d.path, 2);
  spit(d.path + kFirst, slurp(d.path + kFirst) + encode_record({3, "CREATED", "j", "{}"}).substr(0, 29));
  write_records(d.path, 1);
  const auto r = replay(d.path);
  ASSERT_EQ(r.size(), 3u);
  EXPECT_EQ(r[2].seq, 3u);
}

TEST(Wal, DamageInTheMiddleStopsRecoveryAndKeepsTheFile) {
  TempDir d;
  write_records(d.path, 3);
  std::string bytes = slurp(d.path + kFirst);
  bytes[bytes.find("job-1")] ^= 1;
  spit(d.path + kFirst, bytes);
  EXPECT_THROW(replay(d.path), CorruptLog);
  EXPECT_EQ(slurp(d.path + kFirst), bytes);
}

// A damaged length field must not hide the good records behind it.
TEST(Wal, DamageAnywhereInAMiddleRecordIsFound) {
  TempDir d;
  write_records(d.path, 3);
  const std::string good = slurp(d.path + kFirst);
  const auto at = offsets(good);
  for (size_t i = at[1]; i < at[2]; ++i) {
    std::string bytes = good;
    bytes[i] = static_cast<char>(bytes[i] ^ 0x55);
    spit(d.path + kFirst, bytes);
    EXPECT_THROW(replay(d.path), CorruptLog) << "byte " << i;
  }
}

TEST(Wal, RefusesFilesInAnotherFormat) {
  TempDir d;
  spit(d.path + kFirst, "a1b2c3d4 1 CREATED job-1 {}\n");
  EXPECT_THROW(replay(d.path), CorruptLog);
  EXPECT_EQ(slurp(d.path + kFirst).size(), 28u) << "must not be cut off as a torn record";

  std::string newer = encode_record({1, "CREATED", "j", "{}"});
  newer[4] = kFormatVersion + 1;
  const uint32_t crc = crc32c(newer.substr(0, 20) + newer.substr(kHeaderSize));
  for (int i = 0; i < 4; ++i) newer[20 + i] = static_cast<char>(crc >> (8 * i));
  spit(d.path + kFirst, newer);
  EXPECT_THROW(replay(d.path), CorruptLog);
}

TEST(Wal, MissingRecordIsCorruption) {
  TempDir d;
  write_records(d.path, 3);
  std::string bytes = slurp(d.path + kFirst);
  const auto at = offsets(bytes);
  spit(d.path + kFirst, bytes.substr(0, at[1]) + bytes.substr(at[2]));
  EXPECT_THROW(replay(d.path), CorruptLog);
}

TEST(Wal, RotationKeepsHistoryAndRecoveryCanSkipOldSegments) {
  TempDir d;
  {
    Wal wal(d.path);
    wal.recover(0, [](const Record&) {});
    for (int i = 0; i < 4; ++i) wal.append("A", "j", "{}");
    wal.rotate();
    wal.rotate();  // no effect on an empty segment
    for (int i = 0; i < 2; ++i) wal.sync(wal.append("B", "j", "{}"));
    EXPECT_EQ(wal.read(0, 100).size(), 6u);
    const auto page = wal.read(3, 2);
    ASSERT_EQ(page.size(), 2u);
    EXPECT_EQ(page[0].seq, 4u);
  }
  EXPECT_EQ(replay(d.path).size(), 6u);
  const auto tail = replay(d.path, 4);
  ASSERT_EQ(tail.size(), 2u);
  EXPECT_EQ(tail[0].seq, 5u);
}

TEST(Wal, DamageInAnOlderSegmentIsNeverTreatedAsATornTail) {
  TempDir d;
  {
    Wal wal(d.path);
    wal.recover(0, [](const Record&) {});
    wal.append("A", "j", "{}");
    wal.rotate();
  }
  const std::string bytes = slurp(d.path + kFirst);
  spit(d.path + kFirst, bytes.substr(0, bytes.size() - 3));
  EXPECT_THROW(replay(d.path), CorruptLog);
}

TEST(Wal, ReadersNeverSeeRecordsThatAreNotDurable) {
  TempDir d;
  Wal wal(d.path);
  wal.recover(0, [](const Record&) {});
  const uint64_t seq = wal.append("A", "j", "{}");
  EXPECT_TRUE(wal.read(0, 10).empty());
  wal.sync(seq);
  EXPECT_EQ(wal.read(0, 10).size(), 1u);
}

TEST(Wal, SecondProcessCannotOpenTheSameLog) {
  TempDir d;
  Wal first(d.path);
  EXPECT_THROW(Wal second(d.path), std::runtime_error);
}

TEST(Wal, OneFsyncCoversEveryQueuedRecord) {
  TempDir d;
  Wal wal(d.path);
  wal.recover(0, [](const Record&) {});
  uint64_t last = 0;
  for (int i = 0; i < 50; ++i) last = wal.append("A", "j", "{}");
  wal.sync(last);
  EXPECT_EQ(wal.fsync_count(), 1u);
}

TEST(Wal, WithoutGroupCommitEachRecordGetsItsOwnFsync) {
  TempDir d;
  Wal wal(d.path, {false});
  wal.recover(0, [](const Record&) {});
  uint64_t last = 0;
  for (int i = 0; i < 5; ++i) last = wal.append("A", "j", "{}");
  wal.sync(last);
  EXPECT_EQ(wal.fsync_count(), 5u);
}

TEST(Wal, ConcurrentWritersLoseNothing) {
  TempDir d;
  {
    Wal wal(d.path);
    wal.recover(0, [](const Record&) {});
    std::vector<std::thread> threads;
    std::atomic<bool> ok{true};
    for (int t = 0; t < 8; ++t)
      threads.emplace_back([&, t] {
        for (int i = 0; i < 50; ++i) {
          const uint64_t s = wal.append("A", "t" + std::to_string(t), std::to_string(i));
          wal.sync(s);
          if (wal.durable_seq() < s) ok = false;
        }
      });
    for (auto& t : threads) t.join();
    EXPECT_TRUE(ok);
  }
  EXPECT_EQ(replay(d.path).size(), 400u);
}

// A file size limit stands in for a full disk: write() fails part-way through.
TEST(Wal, FullDiskClosesTheLogAndKeepsEarlierRecords) {
  TempDir d;
  write_records(d.path, 2);
  const auto size = slurp(d.path + kFirst).size();
  rlimit old{};
  ASSERT_EQ(getrlimit(RLIMIT_FSIZE, &old), 0);
  auto old_handler = std::signal(SIGXFSZ, SIG_IGN);
  {
    Wal wal(d.path);
    wal.recover(0, [](const Record&) {});
    const uint64_t seq = wal.append("A", "j", std::string(200, 'x'));
    rlimit small = old;
    small.rlim_cur = size + 20;
    ASSERT_EQ(setrlimit(RLIMIT_FSIZE, &small), 0);
    EXPECT_THROW(wal.sync(seq), WalFailed);
    ASSERT_EQ(setrlimit(RLIMIT_FSIZE, &old), 0);
    EXPECT_THROW(wal.append("A", "j", "{}"), WalFailed);  // space is back; still closed
  }
  std::signal(SIGXFSZ, old_handler);
  Wal::RecoveryInfo info;
  EXPECT_EQ(replay(d.path, 0, &info).size(), 2u);
  EXPECT_EQ(info.truncated_bytes, 20u);
}
