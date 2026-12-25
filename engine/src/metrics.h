#pragma once
#include <array>
#include <atomic>
#include <cstdint>
#include <string>

namespace oo {

// Counts durations into fixed buckets, in the way Prometheus expects.
class Histogram {
 public:
  void observe_ms(double ms);
  std::string prometheus(const std::string& name, const std::string& help) const;

 private:
  static constexpr std::array<double, 12> kBoundsMs{1,   2.5, 5,    10,   25,   50,
                                                    100, 250, 500, 1000, 2500, 5000};
  std::array<std::atomic<uint64_t>, kBoundsMs.size() + 1> buckets_{};
  std::atomic<uint64_t> sum_us_{0};
};

struct ProcessUsage {
  double cpu_seconds = 0;
  uint64_t memory_bytes = 0;
};
ProcessUsage process_usage();

struct DiskSpace {
  uint64_t free_bytes = 0;
  uint64_t total_bytes = 0;
};
DiskSpace disk_space(const std::string& dir);

}  // namespace oo
