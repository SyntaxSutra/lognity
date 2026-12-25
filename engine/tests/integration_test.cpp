// The real engine and the real provider talking HTTP inside one process.
#include <gtest/gtest.h>

#include <thread>

#include "engine.h"
#include "http_server.h"
#include "httplib.h"
#include "locale_warmup.h"
#include "nlohmann/json.hpp"
#include "provider.h"
#include "provider_client.h"
#include "temp_dir.h"

using namespace oo;
using json = nlohmann::json;

namespace {
// The real programs do this at the start of main().
const bool warmed_up = (warm_up_locale(), true);

struct Stack {
  TempDir engine_dir, provider_dir;
  SystemClock clock;
  Provider provider;
  int provider_port;
  std::thread provider_thread;
  JobStore store;
  ProviderClient client;
  Engine engine;
  EngineHttp http;
  int port;
  std::thread http_thread;

  static JobStore::Options fast() {
    JobStore::Options o;
    o.backoff_base_ms = 5;
    o.backoff_cap_ms = 20;
    o.workers = 4;
    return o;
  }
  static Provider::Options with_delay(Provider::Options o) {
    o.delay_ms = 400;
    return o;
  }
  static EngineHttp::Options http_options(bool demo) {
    EngineHttp::Options o;
    o.demo_mode = demo;
    o.threads = 8;
    return o;
  }

  explicit Stack(Provider::Options po = {}, bool demo = false, Provider::Behaviour pb = {})
      : provider(provider_dir.path, with_delay(po), pb),
        provider_port(provider.bind("127.0.0.1", 0)),
        provider_thread([this] { provider.serve(); }),
        store(engine_dir.path, clock, fast()),
        client("127.0.0.1", provider_port, 150),
        engine(store, clock, [this](const Job& j) { return client.call(j); },
               [](const std::string& why) { ADD_FAILURE() << why; }),
        http(engine, store, clock, http_options(demo), [](const std::string&) {}),
        port(http.bind("127.0.0.1", 0)),
        http_thread([this] { http.serve(); }) {
    engine.start();
  }
  ~Stack() {
    http.stop();
    http_thread.join();
    engine.stop();
    provider.stop();
    provider_thread.join();
  }

  httplib::Result post(const std::string& key, const std::string& body) {
    httplib::Client c("127.0.0.1", port);
    return c.Post("/jobs", {{"Idempotency-Key", key}}, body, "application/json");
  }
  json get(const std::string& path, int* status = nullptr) {
    httplib::Client c("127.0.0.1", port);
    const auto r = c.Get(path);
    if (status) *status = r ? r->status : 0;
    return r ? json::parse(r->body) : json();
  }
  json wait_until_final(const std::string& id) {
    for (int i = 0; i < 1000; ++i) {
      const json j = get("/jobs/" + id);
      if (j["state"] == "DONE" || j["state"] == "DEAD") return j;
      std::this_thread::sleep_for(std::chrono::milliseconds(10));
    }
    ADD_FAILURE() << "job never finished";
    return {};
  }
  json run(const std::string& key, const std::string& body) {
    return wait_until_final(json::parse(post(key, body)->body)["id"]);
  }
};
}  // namespace

TEST(Integration, PaysAndReportsDone) {
  Stack s;
  const auto res = s.post("k", R"({"amount_cents":500})");
  EXPECT_EQ(res->status, 201);
  const json j = s.wait_until_final(json::parse(res->body)["id"]);
  EXPECT_EQ(j["state"], "DONE");
  EXPECT_EQ(j["payment_id"], s.provider.payments().at(0).id);
}

TEST(Integration, IdempotencyKeyRulesOverHttp) {
  Stack s;
  const auto first = s.post("k", R"({"amount_cents":500,"order":"A"})");
  const auto same = s.post("k", R"({"order":"A", "amount_cents":500})");
  EXPECT_EQ(same->status, 200) << "field order must not matter";
  EXPECT_EQ(json::parse(first->body)["id"], json::parse(same->body)["id"]);
  EXPECT_EQ(s.post("k", R"({"amount_cents":501})")->status, 409);
  EXPECT_EQ(s.post("", "{}")->status, 400);
  EXPECT_EQ(s.post("has space", "{}")->status, 400);
  EXPECT_EQ(s.post("k2", "not json")->status, 400);
  EXPECT_EQ(s.post("k2", "[1]")->status, 400);
  EXPECT_EQ(s.post("k2", "{\"a\":\"" + std::string(70'000, 'x') + "\"}")->status, 413);
}

TEST(Integration, LostReplyIsFoundByLookup) {
  Stack s;
  const json j = s.run("k", R"({"amount_cents":500,"simulate":"lose_reply"})");
  EXPECT_EQ(j["state"], "DONE");
  EXPECT_EQ(j["attempts"], 1);
  EXPECT_TRUE(j["maybe_paid"]);
  EXPECT_EQ(s.provider.payments().size(), 1u);
  EXPECT_EQ(s.provider.repeated_calls(), 0u);
}

// The lookup comes too early and finds nothing, because the first call has not
// paid yet. Only the saved key protects the retry.
TEST(Integration, SlowFirstCallThatPaysAfterTheRetryIsSafe) {
  Stack s;
  const json j = s.run("k", R"({"amount_cents":500,"simulate":"slow"})");
  EXPECT_EQ(j["state"], "DONE");
  EXPECT_EQ(j["attempts"], 2);
  std::this_thread::sleep_for(std::chrono::milliseconds(500));  // let the first call land
  EXPECT_EQ(s.provider.payments().size(), 1u);
  EXPECT_EQ(s.provider.repeated_calls(), 1u);
}

TEST(Integration, WithoutIdempotencyALostReplyDoesPayTwice) {
  Provider::Options o;
  o.idempotent = o.lookup = false;
  Stack s(o);
  s.run("k", R"({"amount_cents":500,"simulate":"lose_reply"})");
  EXPECT_EQ(s.provider.payments().size(), 2u) << "the provider's keys are what protect us";
}

TEST(Integration, FailuresRetryThenDie) {
  Stack s;
  EXPECT_EQ(s.run("a", R"({"amount_cents":1,"simulate":"fail_twice"})")["attempts"], 3);
  const json dead = s.run("b", R"({"amount_cents":1,"simulate":"always_fail"})");
  EXPECT_EQ(dead["state"], "DEAD");
  EXPECT_EQ(dead["failures"], 10);
  EXPECT_FALSE(dead["maybe_paid"]);
  // The HTTP door refuses this one, so hand it straight to the engine.
  const json rejected = s.wait_until_final(s.engine.submit("c", R"({"amount_cents":0})").job.id);
  EXPECT_EQ(rejected["state"], "DEAD");
  EXPECT_EQ(rejected["attempts"], 1) << "rejected, not retried";
}

TEST(Integration, RandomTroubleStillPaysEachJobOnce) {
  Provider::Behaviour b;
  b.fail_rate = 0.1;
  b.drop_rate = 0.1;
  Stack s({}, false, b);
  std::vector<std::string> ids;
  for (int i = 0; i < 100; ++i)
    ids.push_back(json::parse(s.post("k" + std::to_string(i), R"({"amount_cents":7})")->body)["id"]);
  size_t done = 0;
  for (const auto& id : ids) done += s.wait_until_final(id)["state"] == "DONE";
  std::set<std::string> keys;
  for (const auto& p : s.provider.payments()) EXPECT_TRUE(keys.insert(p.key).second) << p.key;
  EXPECT_GE(keys.size(), done);
}

// The engine keeps spare threads. If each held its own open connection, they
// would use up the provider's threads and real payments would wait for seconds.
TEST(Integration, IdleThreadsDoNotHoldConnections) {
  Provider::Options o;
  o.threads = 6;  // the engine pays with 4 workers
  Stack s(o);
  const auto started = std::chrono::steady_clock::now();
  std::vector<std::string> ids;
  for (int i = 0; i < 100; ++i)
    ids.push_back(json::parse(s.post("k" + std::to_string(i), R"({"amount_cents":1})")->body)["id"]);
  for (const auto& id : ids) EXPECT_EQ(s.wait_until_final(id)["attempts"], 1);
  EXPECT_LT(std::chrono::steady_clock::now() - started, std::chrono::seconds(4));
}

TEST(Integration, OperatorActionsOverHttp) {
  Stack s;
  httplib::Client c("127.0.0.1", s.port);
  const auto post = [&](const std::string& path) {
    return c.Post(path, R"({"by":"ann"})", "application/json")->status;
  };
  EXPECT_EQ(post("/admin/pause"), 200);
  const std::string id = json::parse(s.post("a", R"({"amount_cents":1})")->body)["id"];
  std::this_thread::sleep_for(std::chrono::milliseconds(50));
  EXPECT_EQ(s.get("/jobs/" + id)["state"], "PENDING");
  EXPECT_EQ(post("/jobs/" + id + "/retry"), 409);
  EXPECT_EQ(post("/jobs/" + id + "/cancel"), 200);
  EXPECT_EQ(post("/jobs/" + id + "/cancel"), 409);
  EXPECT_EQ(post("/jobs/none/cancel"), 404);
  EXPECT_EQ(post("/admin/resume"), 200);

  const json dead = s.run("b", R"({"amount_cents":1,"simulate":"always_fail"})");
  EXPECT_EQ(dead["state"], "DEAD");
  EXPECT_EQ(post("/jobs/" + dead["id"].get<std::string>() + "/retry"), 200);

  const auto put = [&](const std::string& body) {
    return c.Put("/admin/settings", body, "application/json")->status;
  };
  EXPECT_EQ(put(R"({"max_failures":3,"workers":2,"backoff_base_ms":5,"backoff_cap_ms":9})"), 200);
  EXPECT_EQ(s.get("/stats")["settings"]["max_failures"], 3);
  EXPECT_EQ(put(R"({"max_failures":0,"workers":2,"backoff_base_ms":5,"backoff_cap_ms":9})"), 400);
  EXPECT_EQ(put(R"({"max_failures":3,"workers":2,"backoff_base_ms":9,"backoff_cap_ms":5})"), 400);
  EXPECT_EQ(put("{}"), 400);
}

TEST(Integration, MetricsAndReadiness) {
  Stack s;
  s.run("k", R"({"amount_cents":500})");
  httplib::Client c("127.0.0.1", s.port);
  EXPECT_NE(c.Get("/metrics")->body.find("lognity_jobs{state=\"DONE\"} 1"), std::string::npos);
  EXPECT_EQ(c.Get("/readyz")->status, 200);
  EXPECT_GT(s.get("/stats")["memory_bytes"], 0);
}

TEST(Integration, ProviderBehaviourCanChangeWhileRunning) {
  Stack s;
  httplib::Client c("127.0.0.1", s.provider_port);
  const auto put = [&](const std::string& body) {
    return c.Put("/behaviour", body, "application/json")->status;
  };
  EXPECT_EQ(put(R"({"available":false,"latency_ms":0,"fail_percent":0,"delay_percent":0,"drop_percent":0})"), 200);
  EXPECT_EQ(s.run("k", R"({"amount_cents":500})")["state"], "DEAD");
  EXPECT_EQ(put(R"({"available":true,"latency_ms":0,"fail_percent":101,"delay_percent":0,"drop_percent":0})"), 400);
  EXPECT_EQ(s.provider.payments().size(), 0u);
}

TEST(Integration, FaultHeaderIsIgnoredOutsideDemoMode) {
  Stack s;
  httplib::Client c("127.0.0.1", s.port);
  const auto r = c.Post("/jobs", {{"Idempotency-Key", "k"}, {"X-Fault", "before_write"}},
                        R"({"amount_cents":500})", "application/json");
  ASSERT_TRUE(r);
  EXPECT_EQ(r->status, 201);
}

TEST(Integration, EventsPageInOrder) {
  Stack s;
  s.run("k", R"({"amount_cents":500})");
  const json page = s.get("/events?after=1&limit=1");
  ASSERT_EQ(page["events"].size(), 1u);
  EXPECT_EQ(page["events"][0]["seq"], 2);
  EXPECT_EQ(page["events"][0]["type"], "RUNNING");
  EXPECT_EQ(s.get("/events?after=999")["events"].size(), 0u);
  int status = 0;
  s.get("/events?after=-1", &status);
  EXPECT_EQ(status, 400);
  s.get("/jobs/nope", &status);
  EXPECT_EQ(status, 404);
}

TEST(Integration, CrashEndpointIsHiddenOutsideDemoModeAndLimitedInside) {
  {
    Stack s;
    httplib::Client c("127.0.0.1", s.port);
    EXPECT_EQ(c.Post("/debug/crash")->status, 404);
  }
  Stack s({}, true);
  httplib::Client c("127.0.0.1", s.port);
  EXPECT_EQ(c.Post("/debug/crash")->status, 429) << "too soon after start";
}

TEST(Provider, RemembersKeysAcrossARestart) {
  TempDir d;
  const auto pay = [&](const char* body) {
    Provider p(d.path, {});
    const int port = p.bind("127.0.0.1", 0);
    std::thread t([&] { p.serve(); });
    httplib::Client c("127.0.0.1", port);
    const auto r = c.Post("/payments", {{"Idempotency-Key", "k"}}, body, "application/json");
    p.stop();
    t.join();
    return std::make_pair(r->status, p.payments().size());
  };
  EXPECT_EQ(pay(R"({"amount_cents":5})"), std::make_pair(201, size_t{1}));
  EXPECT_EQ(pay(R"({"amount_cents":5})"), std::make_pair(200, size_t{1}));
  EXPECT_EQ(pay(R"({"amount_cents":6})"), std::make_pair(422, size_t{1}));
}

TEST(ProviderClient, ALookupNamesTheOriginalPayment) {
  httplib::Server server;
  std::string reference, key;
  server.Get("/payments/lookup", [&](const httplib::Request& req, httplib::Response& res) {
    reference = req.get_header_value("X-Payment-Reference");
    key = req.get_header_value("Idempotency-Key");
    res.set_content(R"({"payment_id":"re_1"})", "application/json");
  });
  const int port = server.bind_to_any_port("127.0.0.1");
  std::thread t([&] { server.listen_after_bind(); });
  server.wait_until_ready();
  Job job;
  job.key = "a1:order-9";
  job.payload = R"({"amount_cents":5,"payment_reference":"pi_123"})";
  const ProviderClient client("127.0.0.1", port, 2000);
  EXPECT_EQ(client.lookup(job).payment_id, "re_1");
  EXPECT_EQ(reference, "pi_123");
  EXPECT_EQ(key, "a1:order-9");
  job.payload = R"({"amount_cents":5})";
  client.lookup(job);
  EXPECT_EQ(reference, "");
  server.stop();
  t.join();
}

// The provider pays again for a repeated key, but it can say what it did.
TEST(Integration, AskingFirstIsEnoughWhenTheProviderIgnoresKeys) {
  Provider::Options o;
  o.idempotent = false;
  Stack s(o);
  EXPECT_EQ(s.run("k", R"({"amount_cents":500,"simulate":"lose_reply"})")["attempts"], 1);
  EXPECT_EQ(s.provider.payments().size(), 1u);
}

TEST(Integration, AllFourTypesRunOnceAndKeepTheirData) {
  Stack s;
  const std::vector<std::string> bodies = {
      R"({"type":"refund","amount_cents":500})", R"({"type":"payment","amount_cents":1200000})",
      R"({"type":"order","order_id":"ORD-1"})", R"({"type":"message","text":"Your order left"})"};
  for (size_t i = 0; i < bodies.size(); ++i)
    EXPECT_EQ(s.run("k" + std::to_string(i), bodies[i])["state"], "DONE") << bodies[i];
  const auto done = s.provider.payments();
  ASSERT_EQ(done.size(), bodies.size());
  for (size_t i = 0; i < bodies.size(); ++i) {
    EXPECT_EQ(done[i].type, json::parse(bodies[i])["type"]);
    EXPECT_EQ(done[i].body, json::parse(bodies[i]).dump());
  }
}

TEST(Integration, RefusesABadJobBeforeItReachesTheLog) {
  Stack s;
  for (const char* body : {R"({"type":"gift","amount_cents":5})", R"({"type":7})", R"({"type":"refund"})", "{}",
                           R"({"type":"payment","amount_cents":0})", R"({"type":"refund","amount_cents":1.5})",
                           R"({"type":"order","amount_cents":-5})", R"({"type":"message","amount_cents":"5"})"})
    EXPECT_EQ(s.post("k", body)->status, 400) << body;
  EXPECT_EQ(s.store.durable_seq(), 0u);
  EXPECT_EQ(s.post("k", R"({"type":"order"})")->status, 201) << "the key is still free";
  EXPECT_EQ(s.post("k", R"({"type":"message"})")->status, 409) << "another type is other data";
}
