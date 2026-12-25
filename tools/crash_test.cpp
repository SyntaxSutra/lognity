// Kills the real engine with SIGKILL at random moments while clients keep
// sending refunds, then compares three independent records:
//   1. what the clients were told was accepted,
//   2. what the engine's log says,
//   3. what the provider's own ledger says was paid.
//
// Cells are independent engine+provider pairs that run side by side, so 10,000
// kills do not take an hour.
//
// What this does NOT test: a power cut. After SIGKILL the kernel still writes
// out everything the process handed to write(), so a missing fsync would not
// be noticed here.
#include <atomic>
#include <cstring>
#include <filesystem>
#include <fstream>
#include <iostream>
#include <map>
#include <mutex>
#include <random>
#include <set>

#include "locale_warmup.h"
#include "process.h"

using namespace oo;
using json = nlohmann::json;

namespace {

struct Config {
  int kills = 10'000;
  int cells = 8;
  int min_life_ms = 2;
  int max_life_ms = 150;
  uint64_t seed = std::random_device{}();
  bool idempotent = true;  // the provider does a repeated key only once
  bool lookup = true;      // the provider can say whether it did something
  int settle_ms = 0;
  bool expect_duplicates = false;
  std::string engine = "./lognity-engine";
  std::string provider = "./lognity-provider";
  std::string dir;
};

struct Report {
  uint64_t kills = 0, jobs = 0, payments = 0;
  uint64_t interrupted = 0;     // jobs caught between "about to pay" and "outcome saved"
  uint64_t found_by_lookup = 0; // payments the engine learned about by asking
  uint64_t repeated_calls = 0;  // provider calls answered from a saved key
  uint64_t torn_tails = 0;
  uint64_t double_paid = 0;
  std::map<std::string, uint64_t> by_type;  // done exactly once
  std::vector<std::string> problems;
};

struct Accepted {
  std::string id;
  json job;
};

class Cell {
 public:
  Cell(const Config& c, int index, int kills)
      : c_(c),
        index_(index),
        kills_(kills),
        engine_port_(reserve_port()),
        provider_port_(reserve_port()),
        dir_(c.dir + "/cell-" + std::to_string(index)) {}

  Report run() {
    try {
      std::filesystem::create_directories(dir_);
      const pid_t provider = spawn(
          c_.provider,
          {{"PROVIDER_DATA_DIR", dir_ + "/provider"},
           {"PROVIDER_PORT", std::to_string(provider_port_)},
           {"PROVIDER_IDEMPOTENCY", c_.idempotent ? "1" : "0"},
           {"PROVIDER_LOOKUP", c_.lookup ? "1" : "0"},
           {"PROVIDER_FAIL_PERCENT", "5"},
           {"PROVIDER_DROP_PERCENT", "5"},
           {"PROVIDER_LATENCY_MS", "3"},
           {"PROVIDER_HTTP_THREADS", "16"},
           {"PROVIDER_SEED", std::to_string((c_.seed + index_) & 0x7FFFFFFF)}},
          dir_ + "/provider.log");
      if (!wait_healthy(provider_port_, 10'000)) throw std::runtime_error("provider did not start");

      std::vector<std::thread> clients;
      for (int t = 0; t < 2; ++t) clients.emplace_back([this, t] { client(t); });

      std::mt19937_64 rng(c_.seed * 1000 + index_);
      std::uniform_int_distribution<int> life_us(c_.min_life_ms * 1000, c_.max_life_ms * 1000);
      for (int k = 0; k < kills_; ++k) {
        const pid_t pid = start_engine();
        std::this_thread::sleep_for(std::chrono::microseconds(life_us(rng)));
        const int status = stop_process(pid, SIGKILL);
        // If it died before our signal, recovery itself failed.
        if (!WIFSIGNALED(status) || WTERMSIG(status) != SIGKILL) {
          problem("engine stopped by itself after kill " + std::to_string(k) + ": " + last_log_line());
          break;
        }
        ++report_.kills;
      }

      const pid_t engine = start_engine();
      if (!wait_healthy(engine_port_, 10'000)) problem("engine did not come back");
      stopping_ = true;
      for (auto& t : clients) t.join();
      const auto end = std::chrono::steady_clock::now() + std::chrono::seconds(60);
      while (unfinished(engine_port_) > 0) {
        if (std::chrono::steady_clock::now() > end) {
          problem("jobs still unfinished after 60 s");
          break;
        }
        std::this_thread::sleep_for(std::chrono::milliseconds(20));
      }
      check();
      stop_process(engine, SIGTERM);
      stop_process(provider, SIGTERM);
      read_logs();
    } catch (const std::exception& e) {
      stopping_ = true;
      problem(e.what());
    }
    return report_;
  }

 private:
  void problem(const std::string& text) {
    std::lock_guard lock(mu_);
    if (report_.problems.size() < 20)
      report_.problems.push_back("cell " + std::to_string(index_) + ": " + text);
  }

  pid_t start_engine() {
    return spawn(c_.engine,
                 {{"LOGNITY_DATA_DIR", dir_ + "/engine"},
                  {"LOGNITY_PORT", std::to_string(engine_port_)},
                  {"PROVIDER_PORT", std::to_string(provider_port_)},
                  // Without keys, a call that is given up but still lands is paid twice.
                  // That is a limit of such providers, so do not provoke it here.
                  {"PROVIDER_TIMEOUT_MS", c_.idempotent ? "500" : "5000"},
                  {"LOGNITY_SETTLE_MS", std::to_string(c_.settle_ms)},
                  {"LOGNITY_WORKERS", "4"},
                  {"LOGNITY_HTTP_THREADS", "8"},
                  {"LOGNITY_SNAPSHOT_EVERY", "50"},
                  {"LOGNITY_BACKOFF_BASE_MS", "5"},
                  {"LOGNITY_BACKOFF_CAP_MS", "20"},
                  // This test is about paying once, not about giving up.
                  {"LOGNITY_MAX_FAILURES", "1000000"}},
                 dir_ + "/engine.log");
  }

  // Behaves like a careful caller: repeats a request with the same key until it
  // gets an answer, however many times the engine dies meanwhile.
  void client(int t) {
    std::mt19937_64 rng(c_.seed * 7919 + index_ * 100 + t);
    httplib::Client http("127.0.0.1", engine_port_);
    http.set_read_timeout(2);
    http.set_keep_alive(true);
    for (int n = 0; !stopping_; ++n) {
      const std::string key = "c" + std::to_string(t) + "-" + std::to_string(n);
      static const char* const kTypes[] = {"refund", "payment", "order", "message"};
      json job{{"type", kTypes[rng() % 4]}};
      if (job["type"] != "message") job["amount_cents"] = 100 + static_cast<int64_t>(rng() % 100'000);
      const std::string id = submit(http, key, job);
      {
        std::lock_guard lock(mu_);
        accepted_[key] = {id, job};
      }
      if (rng() % 10 == 0 && submit(http, key, job) != id)
        problem("key " + key + " was accepted as two different jobs");
      std::this_thread::sleep_for(std::chrono::milliseconds(rng() % 15));
    }
  }

  std::string submit(httplib::Client& http, const std::string& key, const json& job) {
    const std::string body = job.dump();
    const auto end = std::chrono::steady_clock::now() + std::chrono::seconds(60);
    while (std::chrono::steady_clock::now() < end) {
      const auto r = http.Post("/jobs", {{"Idempotency-Key", key}}, body, "application/json");
      if (r && (r->status == 200 || r->status == 201)) return json::parse(r->body)["id"];
      if (r) {
        problem("unexpected HTTP " + std::to_string(r->status) + ": " + r->body);
        return "";
      }
      std::this_thread::sleep_for(std::chrono::milliseconds(2));
    }
    problem("no answer for 60 s for key " + key);
    return "";
  }

  void check() {
    struct Final {
      std::string key, state, payment_id;
    };
    std::map<std::string, Final> jobs;
    uint64_t expected_seq = 1;
    for_each_event(engine_port_, 0, [&](const json& e) {
      if (e["seq"] != expected_seq++) problem("gap in the event numbers");
      Final& j = jobs[e["job_id"]];
      j.state = e["type"];
      if (j.state == "CREATED") j.key = e["data"]["key"];
      if (j.state == "DONE") {
        j.payment_id = e["data"]["payment_id"];
        if (e["data"]["by_lookup"]) ++report_.found_by_lookup;
      }
      if (j.state == "RECOVERED") ++report_.interrupted;
    });

    const json ledger = get_json(provider_port_, "/ledger");
    std::map<std::string, std::vector<json>> paid;
    for (const json& p : ledger["payments"]) paid[p["key"]].push_back(p);
    report_.repeated_calls = ledger["repeated_calls"];
    report_.payments = ledger["payments"].size();
    report_.jobs = accepted_.size();

    std::map<std::string, int> jobs_per_key;
    for (const auto& [id, j] : jobs) ++jobs_per_key[j.key];
    for (const auto& [key, a] : accepted_) {
      const auto it = jobs.find(a.id);
      if (it == jobs.end() || it->second.key != key) {
        problem("accepted job " + a.id + " is missing from the log");
        continue;
      }
      if (it->second.state != "DONE") problem(a.id + " ended as " + it->second.state);
      if (jobs_per_key[key] != 1) problem("key " + key + " has more than one job");
      const auto& p = paid[key];
      if (p.empty()) {
        problem(a.id + " was accepted but never paid");
        continue;
      }
      if (p.size() > 1) {
        ++report_.double_paid;
        continue;
      }
      if (p[0]["type"] != a.job["type"]) problem(a.id + " was done as the wrong type");
      if (p[0]["amount_cents"] != a.job.value("amount_cents", json()))
        problem(a.id + " was paid the wrong amount");
      ++report_.by_type[a.job["type"]];
      if (p[0]["payment_id"] != it->second.payment_id) problem(a.id + " recorded the wrong payment id");
    }
    for (const auto& [key, p] : paid)
      if (!accepted_.count(key)) problem("payment for a key nobody sent: " + key);
  }

  std::string last_log_line() const {
    std::ifstream log(dir_ + "/engine.log");
    std::string line, last;
    while (std::getline(log, line)) last = line;
    return last;
  }

  void read_logs() {
    for (const char* name : {"/engine.log", "/provider.log"}) {
      std::ifstream log(dir_ + name);
      for (std::string line; std::getline(log, line);) {
        if (line.rfind("recovered:", 0) == 0 &&
            line.find("truncated_bytes=0 ") == std::string::npos)
          ++report_.torn_tails;
        // Sanitizer reports from a killed process would otherwise go unseen.
        if (line.find("Sanitizer:") != std::string::npos) problem(name + (": " + line));
      }
    }
  }

  const Config& c_;
  const int index_, kills_, engine_port_, provider_port_;
  const std::string dir_;
  std::atomic<bool> stopping_{false};
  std::mutex mu_;
  std::map<std::string, Accepted> accepted_;
  Report report_;
};

Config parse(int argc, char** argv) {
  Config c;
  for (int i = 1; i < argc; ++i) {
    const std::string a = argv[i];
    const auto next = [&]() -> std::string {
      if (++i >= argc) throw std::runtime_error(a + " needs a value");
      return argv[i];
    };
    if (a == "--kills") c.kills = std::stoi(next());
    else if (a == "--cells") c.cells = std::stoi(next());
    else if (a == "--seed") c.seed = std::stoull(next());
    else if (a == "--min-life-ms") c.min_life_ms = std::stoi(next());
    else if (a == "--max-life-ms") c.max_life_ms = std::stoi(next());
    else if (a == "--engine") c.engine = next();
    else if (a == "--provider") c.provider = next();
    else if (a == "--no-idempotency") c.idempotent = c.lookup = false;
    else if (a == "--lookup-only") c.idempotent = false;
    else if (a == "--settle-ms") c.settle_ms = std::stoi(next());
    else if (a == "--expect-duplicates") c.expect_duplicates = true;
    else throw std::runtime_error("unknown option " + a);
  }
  if (c.kills < 1 || c.cells < 1 || c.cells > 15 || c.min_life_ms < 0 ||
      c.max_life_ms < c.min_life_ms)
    throw std::runtime_error("need kills >= 1, cells 1-15 and min-life <= max-life");
  return c;
}

}  // namespace

int main(int argc, char** argv) {
  warm_up_locale();
  Config c;
  try {
    c = parse(argc, argv);
  } catch (const std::exception& e) {
    std::cerr << e.what() << "\n";
    return 2;
  }
  std::string dir = (std::filesystem::temp_directory_path() / "lognity-crash-XXXXXX").string();
  if (!::mkdtemp(dir.data())) return 2;
  c.dir = dir;
  std::cout << "seed " << c.seed << ", " << c.kills << " kills, " << c.cells
            << " cells, provider idempotency " << (c.idempotent ? "on" : "OFF")
            << ", lookup " << (c.lookup ? "on" : "OFF") << std::endl;

  const auto t0 = std::chrono::steady_clock::now();
  std::vector<std::unique_ptr<Cell>> cells;
  std::vector<Report> reports(c.cells);
  std::vector<std::thread> threads;
  for (int i = 0; i < c.cells; ++i)
    cells.push_back(std::make_unique<Cell>(c, i, c.kills / c.cells + (i < c.kills % c.cells)));
  for (int i = 0; i < c.cells; ++i) threads.emplace_back([&, i] { reports[i] = cells[i]->run(); });
  for (auto& t : threads) t.join();

  Report sum;
  for (const Report& r : reports) {
    sum.kills += r.kills;
    sum.jobs += r.jobs;
    sum.payments += r.payments;
    sum.interrupted += r.interrupted;
    sum.found_by_lookup += r.found_by_lookup;
    sum.repeated_calls += r.repeated_calls;
    sum.torn_tails += r.torn_tails;
    sum.double_paid += r.double_paid;
    for (const auto& [type, n] : r.by_type) sum.by_type[type] += n;
    sum.problems.insert(sum.problems.end(), r.problems.begin(), r.problems.end());
  }
  const double secs = std::chrono::duration<double>(std::chrono::steady_clock::now() - t0).count();
  std::cout << "kills delivered             " << sum.kills << "\n"
            << "jobs accepted               " << sum.jobs << "\n"
            << "payments in the ledger      " << sum.payments << "\n"
            << "jobs paid more than once    " << sum.double_paid << "\n"
            << "jobs interrupted mid-payment " << sum.interrupted << "\n"
            << "payments found by lookup    " << sum.found_by_lookup << "\n"
            << "repeat calls caught by key  " << sum.repeated_calls << "\n"
            << "torn log tails repaired     " << sum.torn_tails << "\n"
            << "seconds                     " << secs << "\n";
  std::cout << "done exactly once          ";
  for (const auto& [type, n] : sum.by_type) std::cout << " " << type << "=" << n;
  std::cout << "\n";
  for (const auto& p : sum.problems) std::cout << "PROBLEM " << p << "\n";

  const bool exactly_once = sum.problems.empty() && sum.double_paid == 0 && sum.jobs > 0;
  const bool ok = c.expect_duplicates ? sum.problems.empty() && sum.double_paid > 0 : exactly_once;
  std::cout << (exactly_once ? "PASS: every accepted job was paid exactly once"
                             : "FAIL: some jobs were not paid exactly once");
  if (c.expect_duplicates)
    std::cout << (ok ? "\n(expected here: the checker noticed that a protection is off)"
                     : "\n(but double payments and nothing else were expected here)");
  std::cout << std::endl;
  if (ok) std::filesystem::remove_all(dir);
  else std::cout << "logs kept in " << dir << std::endl;
  return ok ? 0 : 1;
}
