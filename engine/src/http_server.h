#pragma once
#include <functional>
#include <memory>
#include <string>

#include "engine.h"
#include "job_store.h"
#include "metrics.h"

namespace httplib {
class Server;
}

namespace oo {

class EngineHttp {
 public:
  struct Options {
    bool demo_mode = false;  // enables POST /debug/crash and the X-Fault header
    uint64_t min_free_bytes = 100ull << 20;  // refuse new jobs below this
    int crash_min_uptime_ms = 5000;
    size_t threads = 64;
  };
  EngineHttp(Engine& engine, JobStore& store, const Clock& clock, Options options,
             Engine::Fatal on_fatal, const Histogram* provider_calls = nullptr);
  ~EngineHttp();

  int bind(const std::string& host, int port);  // port 0 = any; returns the port or -1
  void serve();                                 // blocks until stop()
  void stop();

 private:
  std::unique_ptr<httplib::Server> server_;
};

}  // namespace oo
