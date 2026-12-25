#include "metrics.h"

#include <sys/resource.h>
#include <sys/statvfs.h>
#include <unistd.h>

#include <fstream>
#include <sstream>

namespace oo {

void Histogram::observe_ms(double ms) {
  size_t i = 0;
  while (i < kBoundsMs.size() && ms > kBoundsMs[i]) ++i;
  ++buckets_[i];
  sum_us_ += static_cast<uint64_t>(ms * 1000);
}

std::string Histogram::prometheus(const std::string& name, const std::string& help) const {
  std::ostringstream out;
  out << "# HELP " << name << ' ' << help << "\n# TYPE " << name << " histogram\n";
  uint64_t total = 0;
  for (size_t i = 0; i < kBoundsMs.size(); ++i) {
    total += buckets_[i];
    out << name << "_bucket{le=\"" << kBoundsMs[i] / 1000 << "\"} " << total << '\n';
  }
  total += buckets_.back();
  out << name << "_bucket{le=\"+Inf\"} " << total << '\n'
      << name << "_sum " << static_cast<double>(sum_us_) / 1e6 << '\n'
      << name << "_count " << total << '\n';
  return out.str();
}

ProcessUsage process_usage() {
  ProcessUsage u;
  rusage r{};
  ::getrusage(RUSAGE_SELF, &r);
  u.cpu_seconds = static_cast<double>(r.ru_utime.tv_sec + r.ru_stime.tv_sec) +
                  static_cast<double>(r.ru_utime.tv_usec + r.ru_stime.tv_usec) / 1e6;
  uint64_t size = 0, resident = 0;
  std::ifstream("/proc/self/statm") >> size >> resident;
  u.memory_bytes = resident * static_cast<uint64_t>(::sysconf(_SC_PAGESIZE));
  return u;
}

DiskSpace disk_space(const std::string& dir) {
  struct statvfs s {};
  if (::statvfs(dir.c_str(), &s) != 0) return {};
  return {static_cast<uint64_t>(s.f_bavail) * s.f_frsize,
          static_cast<uint64_t>(s.f_blocks) * s.f_frsize};
}

}  // namespace oo
