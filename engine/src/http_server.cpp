#include "http_server.h"

#include <unistd.h>

#include <algorithm>
#include <charconv>
#include <random>

#include "http_util.h"
#include "job_type.h"

namespace oo {
namespace {
using json = nlohmann::json;

json to_json(const Job& j) {
  json o{{"id", j.id},
         {"key", j.key},
         {"state", to_string(j.state)},
         {"attempts", j.attempts},
         {"failures", j.failures},
         {"maybe_paid", j.maybe_paid},
         {"lookups", j.lookups},
         {"payload", json::parse(j.payload)},
         {"created_ms", j.created_ms},
         {"updated_ms", j.updated_ms}};
  if (j.state == JobState::RetryWait || j.state == JobState::Unknown)
    o["next_run_ms"] = j.next_run_ms;
  if (!j.payment_id.empty()) o["payment_id"] = j.payment_id;
  if (!j.last_error.empty()) o["last_error"] = j.last_error;
  return o;
}

// Reads a whole-number query parameter. A missing one gives the default.
bool read_param(const httplib::Request& req, const char* name, uint64_t& value) {
  if (!req.has_param(name)) return true;
  const std::string s = req.get_param_value(name);
  const auto r = std::from_chars(s.data(), s.data() + s.size(), value);
  return !s.empty() && r.ec == std::errc() && r.ptr == s.data() + s.size() &&
         value <= (uint64_t{1} << 62);
}

// Operator requests carry {"by": "who"} for the audit trail in the log.
std::string read_by(const json& body) {
  if (!body.is_object() || !body.contains("by") || !body["by"].is_string()) return "unknown";
  return body["by"].get<std::string>().substr(0, 200);
}

json settings_json(const JobStore::Settings& s) {
  return {{"paused", s.paused},
          {"max_failures", s.max_failures},
          {"backoff_base_ms", s.backoff_base_ms},
          {"backoff_cap_ms", s.backoff_cap_ms},
          {"workers", s.workers}};
}

// Returns an empty string if everything is in range.
std::string parse_settings(const json& body, JobStore::Settings& s) {
  if (!body.is_object()) return "body must be a JSON object";
  const auto read = [&](const char* name, auto& target, int64_t min, int64_t max) -> std::string {
    if (!body.contains(name) || !body[name].is_number_integer() || body[name] < min ||
        body[name] > max)
      return std::string(name) + " must be a whole number from " + std::to_string(min) + " to " +
             std::to_string(max);
    target = body[name];
    return "";
  };
  for (const std::string& error :
       {read("max_failures", s.max_failures, 1, 100), read("workers", s.workers, 1, 64),
        read("backoff_base_ms", s.backoff_base_ms, 1, 3'600'000),
        read("backoff_cap_ms", s.backoff_cap_ms, 1, 86'400'000)})
    if (!error.empty()) return error;
  if (s.backoff_cap_ms < s.backoff_base_ms)
    return "backoff_cap_ms must not be smaller than backoff_base_ms";
  return "";
}

uint64_t log_bytes(const JobStore& store) {
  uint64_t total = 0;
  for (const auto& s : store.segments()) total += s.bytes;
  return total;
}
}  // namespace

EngineHttp::EngineHttp(Engine& engine, JobStore& store, const Clock& clock, Options options,
                       Engine::Fatal on_fatal, const Histogram* provider_calls)
    : server_(std::make_unique<httplib::Server>()) {
  configure_server(*server_, options.threads);
  const int64_t started_ms = clock.now_ms();
  const std::string boot_id = std::to_string(started_ms) + "-" + std::to_string(::getpid());

  const auto disk_low = [&store, options] {
    return disk_space(store.dir()).free_bytes < options.min_free_bytes;
  };

  server_->Post("/jobs", [&engine, options, disk_low](const httplib::Request& req, httplib::Response& res) {
    const std::string key = req.get_header_value("Idempotency-Key");
    if (!valid_key(key))
      return send_error(res, 400, "Idempotency-Key must be 1-200 printable characters, no spaces");
    const json payload = json::parse(req.body, nullptr, false);
    if (!payload.is_object()) return send_error(res, 400, "body must be a JSON object");
    if (const std::string problem = job_problem(payload); !problem.empty())
      return send_error(res, 400, problem);
    // dump() sorts object keys, so field order does not matter for "same data".
    std::optional<Fault> fault;
    if (options.demo_mode && req.has_header("X-Fault")) {
      fault = fault_from_name(req.get_header_value("X-Fault"));
      if (!fault) return send_error(res, 400, "unknown fault");
    }
    // Stop early: jobs already accepted still need room to record their outcome.
    if (disk_low()) return send_error(res, 507, "the engine's disk is almost full");
    const auto result = engine.submit(key, payload.dump(), fault);
    if (result.status == JobStore::SubmitStatus::Conflict)
      return send_error(res, 409, "this Idempotency-Key was already used with different data");
    send_json(res, result.status == JobStore::SubmitStatus::Created ? 201 : 200,
              to_json(result.job));
  });

  server_->Get(R"(/jobs/([A-Za-z0-9-]+))",
               [&store](const httplib::Request& req, httplib::Response& res) {
                 const auto job = store.get(req.matches[1]);
                 if (!job) return send_error(res, 404, "no such job");
                 send_json(res, 200, to_json(*job));
               });

  const auto reply_to_action = [](httplib::Response& res, const JobStore::ActionResult& r,
                                  const std::string& why_not) {
    if (r.status == JobStore::ActionStatus::NoSuchJob) return send_error(res, 404, "no such job");
    if (r.status == JobStore::ActionStatus::NotAllowed)
      return send_error(res, 409, why_not + " (it is " + to_string(r.job.state) + ")");
    send_json(res, 200, to_json(r.job));
  };
  server_->Post(R"(/jobs/([A-Za-z0-9-]+)/retry)", [&engine, reply_to_action](
                                                      const httplib::Request& req,
                                                      httplib::Response& res) {
    reply_to_action(res, engine.retry(req.matches[1], read_by(json::parse(req.body, nullptr, false))),
                    "only a job that gave up can be retried");
  });
  server_->Post(R"(/jobs/([A-Za-z0-9-]+)/cancel)", [&store, reply_to_action](
                                                       const httplib::Request& req,
                                                       httplib::Response& res) {
    reply_to_action(res, store.cancel(req.matches[1], read_by(json::parse(req.body, nullptr, false))),
                    "a job can be cancelled only while it is certain that no money moved");
  });

  server_->Post("/admin/pause", [&engine, &store](const httplib::Request& req, httplib::Response& res) {
    engine.set_paused(true, read_by(json::parse(req.body, nullptr, false)));
    send_json(res, 200, settings_json(store.settings()));
  });
  server_->Post("/admin/resume", [&engine, &store](const httplib::Request& req, httplib::Response& res) {
    engine.set_paused(false, read_by(json::parse(req.body, nullptr, false)));
    send_json(res, 200, settings_json(store.settings()));
  });
  server_->Put("/admin/settings", [&engine, &store](const httplib::Request& req, httplib::Response& res) {
    const json body = json::parse(req.body, nullptr, false);
    JobStore::Settings s;
    if (const std::string error = parse_settings(body, s); !error.empty())
      return send_error(res, 400, error);
    engine.change_settings(s, read_by(body));
    send_json(res, 200, settings_json(store.settings()));
  });

  server_->Get("/events", [&store](const httplib::Request& req, httplib::Response& res) {
    uint64_t after = 0, limit = 1000;
    if (!read_param(req, "after", after) || !read_param(req, "limit", limit))
      return send_error(res, 400, "after and limit must be whole numbers");
    limit = std::clamp<uint64_t>(limit, 1, 5000);
    json list = json::array();
    for (const Record& r : store.events(after, limit))
      list.push_back({{"seq", r.seq},
                      {"type", r.type},
                      {"job_id", r.job_id},
                      {"data", json::parse(r.data)}});
    send_json(res, 200,
              {{"log_id", store.log_id()},
               {"last_seq", store.durable_seq()},
               {"events", std::move(list)}});
  });

  server_->Get("/stats", [&store, &engine, &clock, started_ms](const httplib::Request&,
                                                              httplib::Response& res) {
    const auto counts = store.counts();
    json jobs;
    for (int i = 0; i < kJobStateCount; ++i) jobs[to_string(static_cast<JobState>(i))] = counts[i];
    const auto usage = process_usage();
    const auto disk = disk_space(store.dir());
    json segments = json::array();
    for (const auto& s : store.segments())
      segments.push_back({{"first_seq", s.first_seq}, {"bytes", s.bytes}});
    send_json(res, 200,
              {{"jobs", std::move(jobs)},
               {"last_seq", store.durable_seq()},
               {"snapshot_seq", store.snapshot_seq()},
               {"fsyncs", store.fsync_count()},
               {"settings", settings_json(store.settings())},
               {"running", engine.running()},
               {"waiting", engine.waiting()},
               {"segments", std::move(segments)},
               {"cpu_seconds", usage.cpu_seconds},
               {"memory_bytes", usage.memory_bytes},
               {"disk_free_bytes", disk.free_bytes},
               {"disk_total_bytes", disk.total_bytes},
               {"uptime_ms", clock.now_ms() - started_ms}});
  });

  server_->Get("/metrics", [&store, &engine, provider_calls](const httplib::Request&,
                                                             httplib::Response& res) {
    std::string out = "# HELP lognity_jobs Jobs in each state\n# TYPE lognity_jobs gauge\n";
    const auto counts = store.counts();
    for (int i = 0; i < kJobStateCount; ++i)
      out += std::string("lognity_jobs{state=\"") + to_string(static_cast<JobState>(i)) + "\"} " +
             std::to_string(counts[i]) + "\n";
    const auto add = [&](const char* name, const char* type, const char* help, auto value) {
      out += std::string("# HELP ") + name + ' ' + help + "\n# TYPE " + name + ' ' + type + '\n' +
             name + ' ' + std::to_string(value) + '\n';
    };
    const auto usage = process_usage();
    add("lognity_log_records_total", "counter", "Records in the log", store.durable_seq());
    add("lognity_log_fsyncs_total", "counter", "fsync calls since start", store.fsync_count());
    add("lognity_log_bytes", "gauge", "Size of all log segments", log_bytes(store));
    add("lognity_workers_running", "gauge", "Workers busy now", engine.running());
    add("lognity_jobs_waiting", "gauge", "Jobs waiting to run", engine.waiting());
    add("lognity_paused", "gauge", "1 while paused", store.settings().paused ? 1 : 0);
    add("lognity_disk_free_bytes", "gauge", "Free space for the log",
        disk_space(store.dir()).free_bytes);
    add("process_cpu_seconds_total", "counter", "CPU time used", usage.cpu_seconds);
    add("process_resident_memory_bytes", "gauge", "Memory in use", usage.memory_bytes);
    if (provider_calls)
      out += provider_calls->prometheus("lognity_provider_call_seconds", "Time per provider call");
    res.set_content(out, "text/plain; version=0.0.4");
  });

  // Healthy = the process works. Ready = it can also take new jobs. The port
  // opens only after recovery, so an answer means that replay has finished.
  server_->Get("/readyz", [disk_low](const httplib::Request&, httplib::Response& res) {
    const bool low = disk_low();
    send_json(res, low ? 503 : 200, {{"ready", !low}, {"disk_low", low}});
  });

  server_->Get("/healthz", [&store, options, started_ms, boot_id](const httplib::Request&,
                                                                  httplib::Response& res) {
    const auto& r = store.recovery();
    send_json(res, 200,
              {{"ok", true},
               {"boot_id", boot_id},
               {"started_ms", started_ms},
               {"demo_mode", options.demo_mode},
               {"log_id", store.log_id()},
               {"recovery",
                {{"snapshot_seq", r.snapshot_seq},
                 {"replayed_records", r.replayed_records},
                 {"truncated_bytes", r.truncated_bytes},
                 {"interrupted_jobs", r.interrupted_jobs},
                 {"took_ms", r.took_ms}}}});
  });

  server_->Post("/debug/crash", [&clock, options, started_ms](const httplib::Request&,
                                                             httplib::Response& res) {
    if (!options.demo_mode) return send_error(res, 404, "not found");
    if (clock.now_ms() - started_ms < options.crash_min_uptime_ms)
      return send_error(res, 429, "the engine has only just started; wait a few seconds");
    // _exit skips destructors, buffers and thread joins: as close to a real
    // crash as a process can do to itself. The caller sees a dropped connection.
    ::_exit(137);
  });

  server_->set_exception_handler(
      [on_fatal](const httplib::Request&, httplib::Response& res, std::exception_ptr ep) {
        try {
          std::rethrow_exception(ep);
        } catch (const WalFailed& e) {
          send_error(res, 503, "the log is not writable");
          on_fatal(e.what());
        } catch (const std::exception& e) {
          std::fprintf(stderr, "request failed: %s\n", e.what());
          send_error(res, 500, "internal error");
        }
      });
}

EngineHttp::~EngineHttp() = default;

int EngineHttp::bind(const std::string& host, int port) {
  if (port == 0) return server_->bind_to_any_port(host);
  return server_->bind_to_port(host, port) ? port : -1;
}
void EngineHttp::serve() { server_->listen_after_bind(); }
void EngineHttp::stop() { server_->stop(); }

}  // namespace oo
