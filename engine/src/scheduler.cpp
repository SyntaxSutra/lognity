#include "scheduler.h"

#include <algorithm>

namespace oo {

void Scheduler::push(int64_t run_at_ms, std::string job_id) {
  heap_.emplace(run_at_ms, arrivals_++, std::move(job_id));
}

std::optional<std::string> Scheduler::pop_due(int64_t now_ms) {
  if (heap_.empty() || std::get<0>(heap_.top()) > now_ms) return std::nullopt;
  std::string id = std::get<2>(heap_.top());
  heap_.pop();
  return id;
}

std::optional<int64_t> Scheduler::next_time() const {
  if (heap_.empty()) return std::nullopt;
  return std::get<0>(heap_.top());
}

int64_t Backoff::delay_ms(int failures) {
  int64_t d = base_;
  for (int i = 1; i < failures && d < cap_; ++i) d *= 2;
  d = std::min(d, cap_);
  return std::uniform_int_distribution<int64_t>(d / 2, d)(rng_);
}

}  // namespace oo
