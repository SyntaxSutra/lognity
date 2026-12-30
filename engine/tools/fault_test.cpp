// Crashes the real engine once at each exact fault point, restarts it, sends the
// same request again as a careful client would, and checks the provider's ledger.
// The random campaign in crash_test finds surprises; this one is repeatable.
#include <filesystem>
#include <iostream>

#include "locale_warmup.h"
#include "process.h"

using namespace oo;
using json = nlohmann::json;

namespace {
struct Case {
  const char* fault;
  const char* simulate;    // provider trouble, or ""
  bool may_answer;         // may the client hear "accepted"? Only if the job is safe on disk
  bool survives;           // is the job still there after the restart?
  bool torn;               // must recovery cut off a half-written record?
  int payment_calls;       // calls that reached the provider for this key
};
// A crash right after CREATED became durable is not the same as before it: in
// both cases the client heard nothing, and only the restart shows which it was.
// Where an answer is allowed, the crash can still come first: another thread runs
// the job while the reply is on its way. The repeated request must work either way.
const Case kCases[] = {
    {"before_write", "", false, false, false, 1},
    {"after_write", "", false, true, false, 1},
    {"power_cut", "", false, false, true, 1},
    {"disk_full", "", false, false, true, 1},
    {"after_fsync", "", true, true, false, 1},
    {"after_payment", "", true, true, false, 1},
    {"before_done", "", true, true, false, 1},
    {"after_payment", "lose_reply", true, true, false, 1},
};
}  // namespace

int main(int argc, char** argv) {
  warm_up_locale();
  std::string engine_bin = "./lognity-engine", provider_bin = "./lognity-provider";
  for (int i = 1; i + 1 < argc; i += 2) {
    if (std::string(argv[i]) == "--engine") engine_bin = argv[i + 1];
    if (std::string(argv[i]) == "--provider") provider_bin = argv[i + 1];
  }
  std::string dir = (std::filesystem::temp_directory_path() / "lognity-fault-XXXXXX").string();
  if (!::mkdtemp(dir.data())) return 2;
  const int port = reserve_port(), provider_port = reserve_port();
  int failures = 0;
  try {
    const pid_t provider = spawn(provider_bin,
                                 {{"PROVIDER_DATA_DIR", dir + "/provider"},
                                  {"PROVIDER_PORT", std::to_string(provider_port)}},
                                 dir + "/log");
    const auto start = [&] {
      const pid_t pid = spawn(engine_bin,
                              {{"LOGNITY_DATA_DIR", dir + "/engine"},
                               {"LOGNITY_PORT", std::to_string(port)},
                               {"PROVIDER_PORT", std::to_string(provider_port)},
                               {"LOGNITY_DEMO", "1"},
                               {"LOGNITY_BACKOFF_BASE_MS", "20"}},
                              dir + "/log");
      if (!wait_healthy(port, 15'000)) throw std::runtime_error("the engine did not start");
      return pid;
    };
    if (!wait_healthy(provider_port, 15'000)) throw std::runtime_error("the provider did not start");
    pid_t engine = start();

    int n = 0;
    for (const Case& c : kCases) {
      const std::string key = "fault-" + std::to_string(++n);
      json body{{"amount_cents", 100 + n}};
      if (*c.simulate) body["simulate"] = c.simulate;
      httplib::Client http("127.0.0.1", port);
      std::string why;
      const auto expect = [&](bool ok, const std::string& what) {
        if (!ok && why.empty()) why = what;
      };

      const auto first = http.Post("/jobs", {{"Idempotency-Key", key}, {"X-Fault", c.fault}},
                                   body.dump(), "application/json");
      expect(!first || (c.may_answer && first->status == 201), "unexpected first answer");
      int status = 0;
      bool died = false;
      for (int i = 0; i < 1500 && !died; ++i) {
        died = ::waitpid(engine, &status, WNOHANG) == engine;
        if (!died) std::this_thread::sleep_for(std::chrono::milliseconds(10));
      }
      if (!died) throw std::runtime_error(std::string(c.fault) + ": the engine did not die");
      const int want_code = std::string(c.fault) == "disk_full" ? 1 : 137;
      expect(WIFEXITED(status) && WEXITSTATUS(status) == want_code, "wrong exit code");

      engine = start();
      const json recovery = get_json(port, "/healthz")["recovery"];
      expect((recovery["truncated_bytes"] > 0) == c.torn, "torn tail handled wrongly");

      const auto again =
          http.Post("/jobs", {{"Idempotency-Key", key}}, body.dump(), "application/json");
      expect(again && again->status == (c.survives ? 200 : 201), "wrong answer to the repeat");
      const std::string id = again ? json::parse(again->body)["id"].get<std::string>() : "none";
      json job;
      for (int i = 0; i < 1000; ++i) {
        job = get_json(port, "/jobs/" + id);
        if (job["state"] == "DONE" || job["state"] == "DEAD") break;
        std::this_thread::sleep_for(std::chrono::milliseconds(10));
      }
      expect(job["state"] == "DONE", "ended as " + job["state"].get<std::string>());
      const json ledger = get_json(provider_port, "/ledger?q=" + key)["payments"];
      expect(ledger.size() == 1, std::to_string(ledger.size()) + " payments in the ledger");
      if (ledger.size() == 1) {
        expect(ledger[0]["calls"] == c.payment_calls, "wrong number of payment calls");
        expect(ledger[0]["payment_id"] == job["payment_id"], "engine and ledger disagree");
      }
      std::cout << (why.empty() ? "ok   " : "FAIL ") << c.fault
                << (*c.simulate ? std::string(" + ") + c.simulate : "") << ": "
                << (why.empty() ? "paid once" : why) << std::endl;
      failures += !why.empty();
    }
    stop_process(engine, SIGTERM);
    stop_process(provider, SIGTERM);
  } catch (const std::exception& e) {
    std::cout << "FAIL " << e.what() << ", logs in " << dir << "\n";
    return 1;
  }
  std::filesystem::remove_all(dir);
  return failures ? 1 : 0;
}
