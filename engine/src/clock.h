#pragma once
#include <chrono>
#include <cstdint>

namespace oo {

// Wall-clock milliseconds, not a steady clock: retry times are stored in the
// log and must still mean something after a reboot.
class Clock {
 public:
  virtual ~Clock() = default;
  virtual int64_t now_ms() const = 0;
};

class SystemClock : public Clock {
 public:
  int64_t now_ms() const override {
    using namespace std::chrono;
    return duration_cast<milliseconds>(system_clock::now().time_since_epoch()).count();
  }
};

}  // namespace oo
