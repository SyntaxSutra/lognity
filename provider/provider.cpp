#include "provider.h"

#include <chrono>
#include <cmath>
#include <cstdlib>

#include "crc32c.h"
#include "http_util.h"
#include "job_type.h"

namespace oo {
namespace {
using json = nlohmann::json;

json to_json(const Provider::Payment& p) {
  return {{"payment_id", p.id},     {"key", p.key},
          {"job_id", p.job_id},     {"type", p.type},
          {"amount_cents", p.amount_cents > 0 ? json(p.amount_cents) : json()},
          {"currency", p.currency}, {"status", "SETTLED"},
          {"reference", p.reference}, {"at", p.at_ms},
          {"calls", p.calls}};
}

json to_json(const Provider::Behaviour& b) {
  const auto percent = [](double rate) { return static_cast<int>(std::lround(rate * 100)); };
  return {{"kind", "simulator"},
          {"available", b.available},
          {"latency_ms", b.latency_ms},
          {"fail_percent", percent(b.fail_rate)},
          {"delay_percent", percent(b.delay_rate)},
          {"drop_percent", percent(b.drop_rate)}};
}

int64_t now_ms() {
  using namespace std::chrono;
  return duration_cast<milliseconds>(system_clock::now().time_since_epoch()).count();
}
}  // namespace

Provider::Provider(const std::string& dir, Options options, Behaviour behaviour)
    : options_(options),
      ledger_(dir),
      behaviour_(behaviour),
      rng_(options.seed),
      server_(std::make_unique<httplib::Server>()) {
  ledger_.recover(0, [this](const Record& r) { apply(r); });
  configure_server(*server_, options_.threads);
  add_routes();
}

void Provider::add_routes() {
  server_->Post("/payments", [this](const httplib::Request& req, httplib::Response& res) {
    const std::string key = req.get_header_value("Idempotency-Key");
    if (!valid_key(key)) return send_error(res, 400, "missing or bad Idempotency-Key");
    const json body = json::parse(req.body, nullptr, false);
    if (!body.is_object()) return send_error(res, 422, "body must be a JSON object");
    if (const std::string problem = job_problem(body); !problem.empty())
      return send_error(res, 422, problem);

    const std::string simulate =
        options_.allow_simulate && body.contains("simulate") && body["simulate"].is_string()
            ? body["simulate"].get<std::string>()
            : "";
    const int call = calls_for(key);
    const Behaviour b = behaviour();

    if (b.latency_ms > 0) sleep_ms(b.latency_ms);
    if (!b.available) return send_error(res, 503, "provider is unavailable, nothing was paid");
    if (simulate == "always_fail" || (simulate == "fail_twice" && call <= 2) || chance(b.fail_rate))
      return send_error(res, 503, "provider is busy, nothing was paid");
    // The engine gives up waiting while this call is still on its way to paying.
    // It may even look the payment up too early and find nothing. The saved key
    // makes the retry safe.
    if ((simulate == "slow" && call == 1) || chance(b.delay_rate)) sleep_ms(options_.delay_ms);

    Payment p;
    const Outcome outcome = pay(key, req.get_header_value("X-Job-Id"), body.dump(), p);
    if (outcome == Outcome::Conflict)
      return send_error(res, 422, "this key was already used with different data");

    if ((simulate == "lose_reply" && call == 1) || chance(b.drop_rate)) {
      // The hard case: the money has moved, but the caller will never hear so.
      // Promise a body, then hang up instead of sending it.
      res.set_content_provider(64, "application/json",
                               [](size_t, size_t, httplib::DataSink&) { return false; });
      return;
    }
    json reply = to_json(p);
    reply["repeated"] = outcome == Outcome::Repeated;
    send_json(res, outcome == Outcome::Paid ? 201 : 200, reply);
  });

  // "Did you pay this key?" The engine asks this after an unclear answer.
  server_->Get("/payments/lookup", [this](const httplib::Request& req, httplib::Response& res) {
    const std::string key = req.get_header_value("Idempotency-Key");
    if (!valid_key(key)) return send_error(res, 400, "missing or bad Idempotency-Key");
    const Behaviour b = behaviour();
    if (b.latency_ms > 0) sleep_ms(b.latency_ms);
    if (!b.available) return send_error(res, 503, "provider is unavailable");
    Payment p;
    {
      std::lock_guard lock(mu_);
      const auto it = by_key_.find(key);
      if (it == by_key_.end() || !options_.lookup)
        return send_json(res, 404, {{"status", "NOT_FOUND"}});
      p = payments_[it->second];
    }
    ledger_.sync(p.seq);
    send_json(res, 200, to_json(p));
  });

  // The ledger is evidence that does not depend on the engine: what was really
  // paid. Newest first when a limit is given.
  server_->Get("/ledger", [this](const httplib::Request& req, httplib::Response& res) {
    const auto all = payments();
    const std::string q = req.get_param_value("q");
    size_t limit = all.size();
    if (req.has_param("limit")) limit = static_cast<size_t>(std::atoi(req.get_param_value("limit").c_str()));
    json list = json::array();
    size_t matches = 0;
    for (auto it = all.rbegin(); it != all.rend(); ++it) {
      if (!q.empty() && it->key.find(q) == std::string::npos && it->id != q && it->job_id != q &&
          it->reference != q)
        continue;
      if (++matches <= limit) list.push_back(to_json(*it));
    }
    send_json(res, 200,
              {{"payments", std::move(list)}, {"total", matches}, {"repeated_calls", repeated_calls()}});
  });

  server_->Get("/behaviour", [this](const httplib::Request&, httplib::Response& res) {
    send_json(res, 200, to_json(behaviour()));
  });
  server_->Put("/behaviour", [this](const httplib::Request& req, httplib::Response& res) {
    const json o = json::parse(req.body, nullptr, false);
    const auto whole = [&](const char* name, int max) {
      return o.is_object() && o.contains(name) && o[name].is_number_integer() && o[name] >= 0 &&
             o[name] <= max;
    };
    if (!whole("latency_ms", 5000) || !whole("fail_percent", 100) || !whole("delay_percent", 100) ||
        !whole("drop_percent", 100) || !o.contains("available") || !o["available"].is_boolean())
      return send_error(res, 400, "need available, latency_ms (0-5000) and three percentages");
    Behaviour b;
    b.available = o["available"];
    b.latency_ms = o["latency_ms"];
    b.fail_rate = o["fail_percent"].get<int>() / 100.0;
    b.delay_rate = o["delay_percent"].get<int>() / 100.0;
    b.drop_rate = o["drop_percent"].get<int>() / 100.0;
    {
      std::lock_guard lock(mu_);
      behaviour_ = b;
    }
    send_json(res, 200, to_json(b));
  });
  server_->Get("/healthz", [](const httplib::Request&, httplib::Response& res) {
    send_json(res, 200, {{"ok", true}});
  });
}

Provider::Behaviour Provider::behaviour() const {
  std::lock_guard lock(mu_);
  return behaviour_;
}

Provider::~Provider() = default;

void Provider::apply(const Record& r) {
  const json d = json::parse(r.data);
  Payment p;
  p.id = r.job_id;
  p.key = d.at("key");
  p.job_id = d.at("job_id");
  p.at_ms = d.at("at");
  p.body = d.at("body").dump();
  p.type = job_type(d.at("body"));
  p.amount_cents = d.at("body").value("amount_cents", int64_t{0});
  p.currency = d.at("body").value("currency", "");
  char reference[16];
  std::snprintf(reference, sizeof reference, "TXN-%08X", crc32c(p.id + p.key));
  p.reference = reference;
  p.seq = r.seq;
  by_key_.emplace(p.key, payments_.size());  // keeps the first payment for a key
  payments_.push_back(std::move(p));
}

// The saved key and the payment are one ledger record, so no crash can keep
// one and lose the other.
Provider::Outcome Provider::pay(const std::string& key, const std::string& job_id,
                                const std::string& body, Payment& out) {
  Outcome outcome = Outcome::Paid;
  {
    std::lock_guard lock(mu_);
    const auto it = by_key_.find(key);
    if (it != by_key_.end() && options_.idempotent) {
      Payment& first = payments_[it->second];
      if (first.body != body) return Outcome::Conflict;
      ++first.calls;
      out = first;
      outcome = Outcome::Repeated;
      ++repeated_;
    } else {
      Record r;
      r.type = "PAID";
      r.job_id = "pay-" + std::to_string(ledger_.last_seq() + 1);
      r.data = json{{"at", now_ms()}, {"key", key}, {"job_id", job_id}, {"body", json::parse(body)}}.dump();
      r.seq = ledger_.append(r.type, r.job_id, r.data);
      apply(r);
      out = payments_.back();
    }
  }
  ledger_.sync(out.seq);  // on disk before anyone is told
  return outcome;
}

bool Provider::chance(double probability) {
  if (probability <= 0) return false;
  std::lock_guard lock(mu_);
  return std::uniform_real_distribution<>(0, 1)(rng_) < probability;
}

int Provider::calls_for(const std::string& key) {
  std::lock_guard lock(mu_);
  return ++calls_[key];
}

void Provider::sleep_ms(int ms) {
  std::unique_lock lock(mu_);
  stop_cv_.wait_for(lock, std::chrono::milliseconds(ms), [this] { return stopping_; });
}

std::vector<Provider::Payment> Provider::payments() const {
  std::lock_guard lock(mu_);
  return payments_;
}
uint64_t Provider::repeated_calls() const {
  std::lock_guard lock(mu_);
  return repeated_;
}

int Provider::bind(const std::string& host, int port) {
  if (port == 0) return server_->bind_to_any_port(host);
  return server_->bind_to_port(host, port) ? port : -1;
}
void Provider::serve() { server_->listen_after_bind(); }
void Provider::stop() {
  {
    std::lock_guard lock(mu_);
    stopping_ = true;
  }
  stop_cv_.notify_all();
  server_->stop();
}

}  // namespace oo
