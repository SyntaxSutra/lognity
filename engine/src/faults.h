#pragma once
#include <mutex>
#include <optional>
#include <string>

namespace oo {

// Exact places where the engine can be made to fail, for tests and for the
// crash laboratory. Only demo mode can arm one.
enum class Fault {
  BeforeCreatedWrite,  // the job exists only in memory
  AfterCreatedWrite,   // write() returned, fsync has not run
  PowerCut,            // as above, and half of the unsynced bytes are lost
  DiskFull,            // write() fails half-way
  AfterRunningSync,    // "about to pay" is on disk, nothing was sent
  AfterPayment,        // the money moved, the engine knows, nothing is logged
  BeforeDoneWrite,     // DONE is queued in memory, not written
};

std::optional<Fault> fault_from_name(const std::string& name);

// Holds at most one armed fault. It belongs to one job, so other jobs are not
// affected, and it lives in memory only, so it cannot fire again after a restart.
class Faults {
 public:
  void arm(Fault fault, std::string job_id);
  bool hit(Fault fault, const std::string& job_id);  // true once, then disarmed

 private:
  std::mutex mu_;
  std::optional<Fault> fault_;
  std::string job_id_;
};

// Ends the process at once: no destructors, no flushing, no thread joins.
[[noreturn]] void crash_now(const char* where);

}  // namespace oo
