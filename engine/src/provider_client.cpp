#include "provider_client.h"

#include <chrono>

#include "httplib.h"
#include "nlohmann/json.hpp"

namespace oo {

namespace {
using Kind = PaymentResult::Kind;

std::string text_field(const std::string& body, const char* field) {
  const auto o = nlohmann::json::parse(body, nullptr, false);
  return o.is_object() && o.contains(field) && o[field].is_string() ? o[field].get<std::string>()
                                                                    : "";
}

std::string describe(const httplib::Response& res) {
  const std::string status = "HTTP " + std::to_string(res.status), detail = text_field(res.body, "error");
  return detail.empty() ? status : status + ": " + detail;
}

// Real payment companies are asked "which refunds does this payment have?", so
// a lookup also names the original payment, if the job has one.
httplib::Headers lookup_headers(const Job& job) {
  httplib::Headers headers{{"Idempotency-Key", job.key}, {"X-Job-Id", job.id}};
  const std::string reference = text_field(job.payload, "payment_reference");
  if (!reference.empty()) headers.emplace("X-Payment-Reference", reference);
  return headers;
}
}  // namespace

ProviderClient::ProviderClient(std::string host, int port, int timeout_ms)
    : host_(std::move(host)), port_(port), timeout_ms_(timeout_ms) {}
ProviderClient::~ProviderClient() = default;

// Takes an open connection, or makes one if all are in use. A new connection
// per payment would use up local ports under load. One per thread would keep a
// provider thread busy for every engine thread, including the ones that sleep.
ProviderClient::Connection ProviderClient::take() const {
  {
    std::lock_guard lock(mu_);
    if (!idle_.empty()) {
      Connection c = std::move(idle_.back());  // the last one used
      idle_.pop_back();
      return c;
    }
  }
  auto c = std::make_unique<httplib::Client>(host_, port_);
  c->set_keep_alive(true);
  c->set_tcp_nodelay(true);
  const std::chrono::milliseconds timeout(timeout_ms_);
  c->set_connection_timeout(timeout);
  c->set_read_timeout(timeout);
  c->set_write_timeout(timeout);
  return c;
}

void ProviderClient::give_back(Connection c) const {
  std::lock_guard lock(mu_);
  idle_.push_back(std::move(c));
}

PaymentResult ProviderClient::pay(const Job& job) const {
  Connection c = take();
  const auto res = c->Post("/payments", {{"Idempotency-Key", job.key}, {"X-Job-Id", job.id}},
                           job.payload, "application/json");
  give_back(std::move(c));
  if (!res) {
    const std::string why = httplib::to_string(res.error());
    // No connection means the request was never sent. Any later error could
    // have happened after the provider moved the money.
    if (res.error() == httplib::Error::Connection ||
        res.error() == httplib::Error::ConnectionTimeout)
      return {Kind::Failed, "", "could not reach the provider: " + why};
    return {Kind::Unknown, "", "no reply from the provider: " + why};
  }
  if (res->status == 200 || res->status == 201) {
    const std::string id = text_field(res->body, "payment_id");
    if (id.empty()) return {Kind::Unknown, "", describe(*res) + " without a payment id"};
    return {Kind::Paid, id, ""};
  }
  // 503 is the provider's promise that nothing was paid. Other 5xx codes promise nothing.
  if (res->status == 503 || res->status == 429) return {Kind::Failed, "", describe(*res)};
  if (res->status >= 400 && res->status < 500) return {Kind::Rejected, "", describe(*res)};
  return {Kind::Unknown, "", describe(*res)};
}

PaymentResult ProviderClient::lookup(const Job& job) const {
  Connection c = take();
  const auto res = c->Get("/payments/lookup", lookup_headers(job));
  give_back(std::move(c));
  if (!res)
    return {Kind::Unknown, "", "lookup failed: " + httplib::to_string(res.error())};
  if (res->status == 200) {
    const std::string id = text_field(res->body, "payment_id");
    if (!id.empty()) return {Kind::Paid, id, ""};
  }
  // Only this exact answer counts as "not paid". A 404 from some other server
  // or an unknown path must not.
  if (res->status == 404 && text_field(res->body, "status") == "NOT_FOUND")
    return {Kind::NotFound, "", "the provider has no payment for this key"};
  return {Kind::Unknown, "", "lookup failed: " + describe(*res)};
}

}  // namespace oo
