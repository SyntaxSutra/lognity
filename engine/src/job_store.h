#pragma once
#include <array>
#include <deque>
#include <mutex>
#include <optional>
#include <string>
#include <unordered_map>
#include <utility>
#include <vector>

#include "clock.h"
#include "job.h"
#include "scheduler.h"
#include "wal.h"

namespace oo {

// The job state machine. Every change is one log record, and the same apply()
// handles live changes and replay, so a restart rebuilds exactly this state.
//
//   PENDING ----> RUNNING ----> DONE | RETRY_WAIT | DEAD      (clear answer)
//   RUNNING ----> UNKNOWN                    (no answer, or the engine crashed)
//   UNKNOWN ----> RECONCILING ----> DONE            (the provider did pay)
//                             ----> RETRY_WAIT | DEAD   (it did not)
//                             ----> UNKNOWN             (it cannot say; ask again)
//   RETRY_WAIT -> RUNNING
//   DEAD -------> PENDING, or UNKNOWN if money may have moved  (manual retry)
//   PENDING | RETRY_WAIT -> CANCELLED                          (manual cancel)
//
// Public methods return only after the records behind their answer are durable.
class JobStore {
 public:
  // Can be changed while running. Changes are logged, so they survive a restart.
  struct Settings {
    bool paused = false;
    int max_failures = 10;
    int64_t backoff_base_ms = 500;
    int64_t backoff_cap_ms = 30'000;
    int workers = 16;
  };
  struct Options {
    int workers = 16;
    int max_failures = 10;
    int64_t backoff_base_ms = 500;
    int64_t backoff_cap_ms = 30'000;
    uint64_t snapshot_every = 10'000;  // records; 0 = never
    uint64_t jitter_seed = 1;
    bool group_commit = true;
    // After a crash, wait this long before asking about interrupted jobs. The dead
    // engine's last call may still be on its way, and asking too early finds nothing.
    // Needed only for a provider that does not recognise repeated keys.
    int64_t settle_ms = 0;
    Faults* faults = nullptr;
  };
  struct Recovery {
    uint64_t snapshot_seq = 0;
    uint64_t replayed_records = 0;
    uint64_t truncated_bytes = 0;
    uint64_t interrupted_jobs = 0;  // found RUNNING or RECONCILING, now UNKNOWN
    double took_ms = 0;
  };
  enum class SubmitStatus { Created, Existing, Conflict };
  struct SubmitResult {
    SubmitStatus status;
    Job job;
  };

  JobStore(const std::string& dir, const Clock& clock, Options options);

  // `payload` must be canonical JSON, because equality decides "same data".
  // `fault` is armed for the new job, if there is one.
  SubmitResult submit(const std::string& key, const std::string& payload,
                      std::optional<Fault> fault = std::nullopt);

  // Logs RUNNING, or RECONCILING for an UNKNOWN job. When this returns, it is
  // safe to call the provider. Empty if the job may not start, for example
  // because it was cancelled while it waited.
  std::optional<Job> start(const std::string& id);
  // Logs what came of it.
  Job finish(const std::string& id, const PaymentResult& result);

  enum class ActionStatus { Ok, NoSuchJob, NotAllowed };
  struct ActionResult {
    ActionStatus status;
    Job job;
  };
  // Gives a DEAD job a fresh set of attempts with its original key.
  ActionResult retry(const std::string& id, const std::string& by);
  // Stops a job, but only while it is certain that no money moved.
  ActionResult cancel(const std::string& id, const std::string& by);

  Settings settings() const;
  void set_paused(bool paused, const std::string& by);
  void change_settings(const Settings& s, const std::string& by);  // ignores s.paused

  std::optional<Job> get(const std::string& id);
  std::vector<Record> events(uint64_t after_seq, size_t limit) const;
  std::vector<std::pair<int64_t, std::string>> runnable() const;  // (time, id)
  std::array<uint64_t, kJobStateCount> counts() const;

  bool snapshot_due() const;
  void snapshot();

  const Recovery& recovery() const { return recovery_; }
  // Random name for this log. A copy made from a different log is useless, and
  // this is how a reader finds out that the log was replaced.
  const std::string& log_id() const { return log_id_; }
  uint64_t durable_seq() const { return wal_.durable_seq(); }
  uint64_t fsync_count() const { return wal_.fsync_count(); }
  std::vector<Wal::Segment> segments() const { return wal_.segments(); }
  uint64_t snapshot_seq() const;
  const std::string& dir() const { return dir_; }

 private:
  uint64_t log_and_apply(const char* type, const std::string& job_id, const std::string& data);
  void apply(const Record& r);
  void set_state(Job& job, JobState next);
  Job& must_find(const std::string& id);
  bool load_snapshot();
  void apply_to_engine(const Record& r);
  void clear();

  const std::string dir_;
  const Clock& clock_;
  const Options options_;
  Wal wal_;
  std::string log_id_;
  Recovery recovery_;

  std::mutex snapshot_mu_;  // one snapshot at a time; taken before mu_
  mutable std::mutex mu_;   // guards everything below; taken before the Wal's own lock
  Backoff backoff_;
  std::unordered_map<std::string, Job> jobs_;
  std::unordered_map<std::string, std::string> id_by_key_;
  std::array<uint64_t, kJobStateCount> counts_{};
  Settings settings_;
  std::deque<Record> recent_;  // newest records, so polling rarely reads files
  uint64_t snapshot_seq_ = 0;
};

}  // namespace oo
