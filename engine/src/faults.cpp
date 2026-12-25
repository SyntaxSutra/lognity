#include "faults.h"

#include <unistd.h>

#include <cstdio>
#include <utility>

namespace oo {

std::optional<Fault> fault_from_name(const std::string& name) {
  static const std::pair<const char*, Fault> names[] = {
      {"before_write", Fault::BeforeCreatedWrite}, {"after_write", Fault::AfterCreatedWrite},
      {"power_cut", Fault::PowerCut},              {"disk_full", Fault::DiskFull},
      {"after_fsync", Fault::AfterRunningSync},    {"after_payment", Fault::AfterPayment},
      {"before_done", Fault::BeforeDoneWrite}};
  for (const auto& [n, f] : names)
    if (name == n) return f;
  return std::nullopt;
}

void Faults::arm(Fault fault, std::string job_id) {
  std::lock_guard lock(mu_);
  fault_ = fault;
  job_id_ = std::move(job_id);
}

bool Faults::hit(Fault fault, const std::string& job_id) {
  std::lock_guard lock(mu_);
  if (fault_ != fault || job_id_ != job_id) return false;
  fault_.reset();
  return true;
}

void crash_now(const char* where) {
  std::fprintf(stderr, "injected crash: %s\n", where);
  ::_exit(137);
}

}  // namespace oo
