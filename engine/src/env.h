#pragma once
#include <charconv>
#include <cstdlib>
#include <stdexcept>
#include <string>

namespace oo {

inline std::string env_str(const char* name, const std::string& fallback) {
  const char* v = std::getenv(name);
  return v && *v ? v : fallback;
}

inline int64_t env_int(const char* name, int64_t fallback, int64_t min, int64_t max) {
  const std::string s = env_str(name, "");
  if (s.empty()) return fallback;
  int64_t v = 0;
  const auto r = std::from_chars(s.data(), s.data() + s.size(), v);
  if (r.ec != std::errc() || r.ptr != s.data() + s.size() || v < min || v > max)
    throw std::runtime_error(std::string(name) + " must be a whole number from " +
                             std::to_string(min) + " to " + std::to_string(max));
  return v;
}

}  // namespace oo
