#pragma once
#include <condition_variable>
#include <cstdint>
#include <functional>
#include <map>
#include <mutex>
#include <stdexcept>
#include <string>
#include <string_view>
#include <vector>

#include "faults.h"
#include "file_util.h"

namespace oo {

// One record on disk. Numbers are little-endian.
//
//   offset size
//        0    4  magic bytes F7 'O' 'O' 'W': "a record starts here"
//        4    1  format version
//        5    1  length of type
//        6    2  length of job_id
//        8    4  length of data
//       12    8  sequence number
//       20    4  CRC-32C of bytes 0-19 and everything from byte 24 on
//       24       type, job_id, data
//
// Data is `synced` (8 bytes) and then JSON text. Version 2 has only the text.
//
// The first 24 bytes keep this layout in every future version, so an old
// program can tell "written by a newer version" from "damaged".
struct Record {
  uint64_t seq = 0;
  std::string type;
  std::string job_id;
  std::string data;
  // The newest record that was surely on disk when this one was written. It tells recovery
  // whether a damaged record had been saved before (then the disk is broken) or was part of
  // the same unfinished write (then a power cut explains it).
  uint64_t synced = 0;
};

inline constexpr uint8_t kFormatVersion = 3;  // 1 was a text format, no longer read
inline constexpr size_t kHeaderSize = 24;

std::string encode_record(const Record& r);

enum class Decoded {
  Ok,
  Incomplete,    // the bytes end before the record does
  Damaged,       // wrong magic bytes or checksum
  NewerVersion,  // intact, but this program does not know the format
};
// Reads the record at the start of `bytes`. On Ok, `size` is its length.
Decoded decode_record(std::string_view bytes, Record& out, size_t& size);

// The log on disk is damaged in a way a crash cannot explain. A person must look.
struct CorruptLog : std::runtime_error {
  using std::runtime_error::runtime_error;
};
// A write or fsync failed. The log refuses all further work until a restart.
struct WalFailed : std::runtime_error {
  using std::runtime_error::runtime_error;
};

// Append-only log, split into segment files named after their first sequence
// number. Thread safe.
//
// append() only queues a record and gives it a number. The record is durable
// after sync(seq) returns. Nobody outside may see its effects before that.
class Wal {
 public:
  struct Options {
    bool group_commit = true;  // false = one fsync per record, for comparison
    Faults* faults = nullptr;
  };
  struct Segment {
    uint64_t first_seq;
    uint64_t bytes;
  };
  struct RecoveryInfo {
    uint64_t records = 0;          // records replayed
    uint64_t truncated_bytes = 0;  // torn tail that was cut off
  };

  explicit Wal(std::string dir) : Wal(std::move(dir), Options{}) {}
  Wal(std::string dir, Options options);
  ~Wal();
  Wal(const Wal&) = delete;
  Wal& operator=(const Wal&) = delete;

  // Call once before anything else. Replays every record with seq > after_seq,
  // cuts off a torn tail, and throws CorruptLog on damage in the middle.
  RecoveryInfo recover(uint64_t after_seq, const std::function<void(const Record&)>& apply);

  uint64_t append(std::string type, std::string job_id, std::string data);
  void sync(uint64_t seq);

  // Starts a new segment. The caller must make sure nobody appends meanwhile.
  void rotate();

  // Reads durable records with seq > after_seq from the files.
  std::vector<Record> read(uint64_t after_seq, size_t limit) const;

  uint64_t last_seq() const;     // newest record, maybe not durable yet
  uint64_t durable_seq() const;  // newest record known to be on disk
  uint64_t fsync_count() const;
  std::vector<Segment> segments() const;

 private:
  void write_batch(int fd, const std::vector<Record>& batch);
  std::string segment_path(uint64_t first_seq) const;
  void open_segment(uint64_t first_seq);
  void replay_segment(uint64_t first_seq, bool is_last, uint64_t after_seq, uint64_t& expected,
                      RecoveryInfo& info, const std::function<void(const Record&)>& apply);

  const std::string dir_;
  const Options options_;
  DirLock lock_;

  mutable std::mutex mu_;
  std::condition_variable cv_;
  std::map<uint64_t, std::string> segments_;  // first seq -> path
  std::vector<Record> pending_;               // appended, not yet written
  uint64_t last_seq_ = 0;
  uint64_t durable_seq_ = 0;
  uint64_t fsyncs_ = 0;
  bool flushing_ = false;  // one thread is writing outside the lock
  bool failed_ = false;
  int fd_ = -1;
};

}  // namespace oo
