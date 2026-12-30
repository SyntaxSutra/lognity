// Load test against real engine and provider processes. Two modes:
//
//   (default)   Closed loop. Each client sends its next job as soon as the last
//               one is accepted. Shows the highest rate of durable accepts.
//   --rate N    Open loop. Sends N jobs per second whether or not the engine
//               keeps up, and measures from the time each job was DUE to be
//               sent. Shows the latency of a load the engine can sustain.
//
// "End to end" is the time from a job's CREATED record to its DONE record, both
// stamped by the engine's clock. It includes queueing, two fsyncs in the engine
// and the provider's own fsync.
#include <sys/utsname.h>

#include <algorithm>
#include <atomic>
#include <cmath>
#include <filesystem>
#include <fstream>
#include <iomanip>
#include <iostream>
#include <map>

#include "locale_warmup.h"
#include "process.h"

using namespace oo;
using json = nlohmann::json;
using SteadyClock = std::chrono::steady_clock;

namespace {
double ms_since(SteadyClock::time_point t) {
  return std::chrono::duration<double, std::milli>(SteadyClock::now() - t).count();
}

double percentile(std::vector<double>& v, double p) {
  if (v.empty()) return 0;
  std::sort(v.begin(), v.end());
  const size_t rank = static_cast<size_t>(std::ceil(p / 100 * static_cast<double>(v.size())));
  return v[std::max<size_t>(rank, 1) - 1];
}

void print_machine(const std::string& dir) {
  std::ifstream cpu("/proc/cpuinfo"), mounts("/proc/mounts");
  std::string line, model = "unknown CPU", fs = "?", device, mount, type, rest;
  while (std::getline(cpu, line))
    if (line.rfind("model name", 0) == 0) {
      model = line.substr(line.find(':') + 2);
      break;
    }
  size_t best = 0;
  while (mounts >> device >> mount >> type && std::getline(mounts, rest))
    if (dir.rfind(mount, 0) == 0 && mount.size() >= best) {
      best = mount.size();
      fs = type;
    }
  utsname u{};
  ::uname(&u);
  std::cout << "machine: " << model << ", " << std::thread::hardware_concurrency()
            << " threads, Linux " << u.release << ", data on " << fs << "\n";
}
}  // namespace

int main(int argc, char** argv) {
  warm_up_locale();
  int clients = 32, seconds = 10, port = 22000, workers = 32;
  double rate = 0;
  bool group_commit = true;
  std::string engine_bin = "./lognity-engine", provider_bin = "./lognity-provider", base;
  try {
    base = std::filesystem::temp_directory_path().string();
    for (int i = 1; i < argc; ++i) {
      const std::string a = argv[i];
      const auto next = [&]() -> std::string {
        if (++i >= argc) throw std::runtime_error(a + " needs a value");
        return argv[i];
      };
      if (a == "--clients") clients = std::stoi(next());
      else if (a == "--seconds") seconds = std::stoi(next());
      else if (a == "--rate") rate = std::stod(next());
      else if (a == "--workers") workers = std::stoi(next());
      else if (a == "--port") port = std::stoi(next());
      else if (a == "--dir") base = next();
      else if (a == "--engine") engine_bin = next();
      else if (a == "--provider") provider_bin = next();
      else if (a == "--no-group-commit") group_commit = false;
      else throw std::runtime_error("unknown option " + a);
    }

    std::string dir = base + "/lognity-load-XXXXXX";
    if (!::mkdtemp(dir.data())) throw std::runtime_error("mkdtemp failed in " + base);
    print_machine(dir);
    std::cout << "group commit " << (group_commit ? "on" : "OFF") << ", " << clients
              << " clients, " << workers << " workers, " << seconds << " s, "
              << (rate > 0 ? "open loop at " + std::to_string(static_cast<int>(rate)) + " jobs/s"
                           : std::string("closed loop"))
              << std::endl;

    const pid_t provider = spawn(provider_bin,
                                 {{"PROVIDER_DATA_DIR", dir + "/provider"},
                                  {"PROVIDER_PORT", std::to_string(port + 1)},
                                  {"PROVIDER_HTTP_THREADS", std::to_string(workers + 4)}},
                                 dir + "/provider.log");
    const pid_t engine = spawn(engine_bin,
                               {{"LOGNITY_DATA_DIR", dir + "/engine"},
                                {"LOGNITY_PORT", std::to_string(port)},
                                {"PROVIDER_PORT", std::to_string(port + 1)},
                                {"LOGNITY_WORKERS", std::to_string(workers)},
                                {"LOGNITY_HTTP_THREADS", std::to_string(clients + 4)},
                                {"LOGNITY_GROUP_COMMIT", group_commit ? "1" : "0"}},
                               dir + "/engine.log");
    if (!wait_healthy(port, 10'000) || !wait_healthy(port + 1, 10'000))
      throw std::runtime_error("the services did not start, see " + dir);

    std::vector<std::vector<double>> per_client(clients);
    std::atomic<uint64_t> next{0}, errors{0};
    const auto t0 = SteadyClock::now();
    const uint64_t planned = static_cast<uint64_t>(rate * seconds);
    std::vector<std::thread> threads;
    for (int c = 0; c < clients; ++c)
      threads.emplace_back([&, c] {
        httplib::Client http("127.0.0.1", port);
        http.set_keep_alive(true);
        http.set_tcp_nodelay(true);
        for (;;) {
          const uint64_t n = next++;
          auto due = SteadyClock::now();
          if (rate > 0) {
            if (n >= planned) return;
            due = t0 + std::chrono::microseconds(static_cast<int64_t>(1e6 * double(n) / rate));
            std::this_thread::sleep_until(due);
          } else if (ms_since(t0) >= seconds * 1000.0) {
            return;
          }
          const auto r = http.Post("/jobs", {{"Idempotency-Key", "load-" + std::to_string(n)}},
                                   R"({"amount_cents":500,"order_id":"ORD-1"})", "application/json");
          if (r && r->status == 201) per_client[c].push_back(ms_since(due));
          else ++errors;
        }
      });
    for (auto& t : threads) t.join();
    const double send_s = ms_since(t0) / 1000;
    while (unfinished(port) > 0) std::this_thread::sleep_for(std::chrono::milliseconds(5));
    const double total_s = ms_since(t0) / 1000;

    std::vector<double> accept, end_to_end;
    for (auto& v : per_client) accept.insert(accept.end(), v.begin(), v.end());
    std::map<std::string, int64_t> created;
    uint64_t done = 0;
    const uint64_t records = for_each_event(port, 0, [&](const json& e) {
      const std::string type = e["type"];
      if (type == "CREATED") created[e["job_id"]] = e["data"]["at"];
      if (type == "DONE") {
        ++done;
        end_to_end.push_back(double(e["data"]["at"].get<int64_t>() - created[e["job_id"]]));
      }
    });
    const uint64_t fsyncs = get_json(port, "/stats")["fsyncs"];
    stop_process(engine, SIGTERM);
    stop_process(provider, SIGTERM);
    std::filesystem::remove_all(dir);

    std::cout << std::fixed << std::setprecision(1)
              << "accepted    " << accept.size() / send_s << " jobs/s, p50 " << percentile(accept, 50)
              << " ms, p99 " << percentile(accept, 99) << " ms\n"
              << "completed   " << double(done) / total_s << " jobs/s (" << done << " jobs in "
              << total_s << " s, last " << total_s - send_s << " s after sending stopped)\n"
              << "end to end  p50 " << percentile(end_to_end, 50) << " ms, p99 "
              << percentile(end_to_end, 99) << " ms\n"
              << "log         " << double(records) / double(std::max<uint64_t>(fsyncs, 1))
              << " records per fsync\n"
              << "errors      " << errors << std::endl;
    return errors == 0 && done == accept.size() ? 0 : 1;
  } catch (const std::exception& e) {
    std::cerr << e.what() << "\n";
    return 2;
  }
}
