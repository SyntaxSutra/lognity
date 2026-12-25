#pragma once
#include <cstdint>
#include <optional>
#include <queue>
#include <random>
#include <string>
#include <tuple>
#include <vector>

namespace oo {

// Min-heap of jobs ordered by the time they may run. Not thread safe; the
// Engine guards it with a mutex.
class Scheduler {
 public:
  void push(int64_t run_at_ms, std::string job_id);
  std::optional<std::string> pop_due(int64_t now_ms);
  std::optional<int64_t> next_time() const;
  size_t size() const { return heap_.size(); }

 private:
  using Entry = std::tuple<int64_t, uint64_t, std::string>;  // time, arrival order, job
  std::priority_queue<Entry, std::vector<Entry>, std::greater<>> heap_;
  uint64_t arrivals_ = 0;
};

// Exponential backoff with jitter: a random wait in [d/2, d] where d doubles
// after each failure up to a cap. Jitter stops failed jobs retrying in step.
class Backoff {
 public:
  Backoff(int64_t base_ms, int64_t cap_ms, uint64_t seed)
      : base_(base_ms), cap_(cap_ms), rng_(seed) {}
  void set_limits(int64_t base_ms, int64_t cap_ms) {
    base_ = base_ms;
    cap_ = cap_ms;
  }
  int64_t delay_ms(int failures);  // failures >= 1

 private:
  int64_t base_, cap_;
  std::mt19937_64 rng_;
};

}  // namespace oo
