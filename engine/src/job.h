#pragma once
#include <cstdint>
#include <string>

namespace oo {

enum class JobState {
  Pending,      // accepted, not tried yet
  Running,      // about to call the provider, or calling it
  Unknown,      // a try ended without a clear answer
  Reconciling,  // asking the provider whether it paid
  RetryWait,    // known not paid, waiting to try again
  Done,
  Dead,       // gave up; an operator may retry it
  Cancelled,  // stopped by an operator before any money could move
};
inline constexpr int kJobStateCount = 8;

inline const char* to_string(JobState s) {
  switch (s) {
    case JobState::Pending: return "PENDING";
    case JobState::Running: return "RUNNING";
    case JobState::Unknown: return "UNKNOWN";
    case JobState::Reconciling: return "RECONCILING";
    case JobState::RetryWait: return "RETRY_WAIT";
    case JobState::Done: return "DONE";
    case JobState::Dead: return "DEAD";
    case JobState::Cancelled: return "CANCELLED";
  }
  return "?";
}

struct Job {
  std::string id;
  std::string key;      // idempotency key, also sent to the provider
  std::string payload;  // canonical JSON text
  JobState state = JobState::Pending;
  int attempts = 0;  // times started, including attempts cut short by a crash
  int failures = 0;  // attempts that ended in a failure; this one leads to DEAD
  int lookups = 0;   // times the provider was asked what happened, since the last try
  // True once any attempt ended without a clear answer (timeout, lost reply,
  // crash). Even after a lookup finds nothing, a slow request may still land, so
  // this stays true and a manual retry starts with another lookup.
  bool maybe_paid = false;
  int64_t next_run_ms = 0;
  int64_t created_ms = 0;
  int64_t updated_ms = 0;
  std::string payment_id;
  std::string last_error;
  uint64_t last_seq = 0;  // newest log record about this job
};

// What the payment provider told us, or failed to tell us.
struct PaymentResult {
  enum class Kind {
    Paid,      // confirmed, by a payment call or by a lookup
    Failed,    // this call definitely did not pay; try again later
    Unknown,   // no clear answer
    NotFound,  // a lookup found no payment for this key
    Rejected,  // the provider refuses this request for good
  };
  Kind kind = Kind::Unknown;
  std::string payment_id;
  std::string error;
};

}  // namespace oo
