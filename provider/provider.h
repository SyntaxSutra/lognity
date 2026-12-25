#pragma once
#include <condition_variable>
#include <cstdint>
#include <memory>
#include <mutex>
#include <random>
#include <string>
#include <unordered_map>
#include <vector>

#include "wal.h"

namespace httplib {
class Server;
}

namespace oo {

// A pretend payment company. It keeps its own ledger on disk, separate from the
// engine's log, and it can misbehave on purpose.
class Provider {
 public:
  struct Options {
    bool idempotent = true;  // false = pays again for a repeated key
    bool lookup = true;      // false = cannot say whether it did something
    int delay_ms = 3000;     // how long "too late" is
    uint64_t seed = 1;
    size_t threads = 64;
    bool allow_simulate = true;  // obey the "simulate" field in a payment
  };
  // How it misbehaves. Can be changed while running; not kept after a restart.
  struct Behaviour {
    bool available = true;   // false = answers 503 to everything
    int latency_ms = 0;      // added to every call
    double fail_rate = 0;    // 503 before paying
    double delay_rate = 0;   // waits delay_ms before paying
    double drop_rate = 0;    // pays, then drops the reply
  };
  struct Payment {
    std::string id, key, job_id, type, body, currency, reference;
    int64_t amount_cents = 0;  // 0 = none, as in a message
    int64_t at_ms = 0;
    uint64_t seq = 0;
    uint64_t calls = 1;  // payment calls with this key since the provider started
  };

  Provider(const std::string& dir, Options options, Behaviour behaviour);
  Provider(const std::string& dir, Options options) : Provider(dir, options, Behaviour{}) {}
  ~Provider();

  int bind(const std::string& host, int port);
  void serve();
  void stop();

  std::vector<Payment> payments() const;
  uint64_t repeated_calls() const;  // calls answered from a saved key

 private:
  enum class Outcome { Paid, Repeated, Conflict };
  Outcome pay(const std::string& key, const std::string& job_id, const std::string& body,
              Payment& out);
  void add_routes();
  Behaviour behaviour() const;
  void apply(const Record& r);
  bool chance(double probability);
  int calls_for(const std::string& key);  // 1 on the first call
  void sleep_ms(int ms);                  // returns early on stop()

  const Options options_;
  Wal ledger_;
  mutable std::mutex mu_;
  std::condition_variable stop_cv_;
  bool stopping_ = false;
  Behaviour behaviour_;
  std::vector<Payment> payments_;
  std::unordered_map<std::string, size_t> by_key_;
  std::unordered_map<std::string, int> calls_;
  uint64_t repeated_ = 0;
  std::mt19937_64 rng_;
  std::unique_ptr<httplib::Server> server_;
};

}  // namespace oo
