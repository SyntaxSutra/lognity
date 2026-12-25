#include "job_store.h"

#include <algorithm>
#include <chrono>
#include <cstdio>
#include <random>
#include <stdexcept>

#include "crc32c.h"
#include "nlohmann/json.hpp"

namespace oo {
namespace {
using json = nlohmann::json;
constexpr size_t kRecentLimit = 20'000;
constexpr const char* kSnapshotFile = "snapshot.json";

std::string random_hex_id() {
  std::random_device rd;
  char buf[33];
  std::snprintf(buf, sizeof buf, "%08x%08x%08x%08x", rd(), rd(), rd(), rd());
  return buf;
}

json job_to_json(const Job& j) {
  return {{"id", j.id},           {"key", j.key},
          {"payload", j.payload}, {"state", static_cast<int>(j.state)},
          {"attempts", j.attempts},       {"failures", j.failures},
          {"maybe_paid", j.maybe_paid},   {"next_run_ms", j.next_run_ms},
          {"lookups", j.lookups},
          {"created_ms", j.created_ms},   {"updated_ms", j.updated_ms},
          {"payment_id", j.payment_id},   {"last_error", j.last_error},
          {"last_seq", j.last_seq}};
}

Job job_from_json(const json& o) {
  Job j;
  j.id = o.at("id");
  j.key = o.at("key");
  j.payload = o.at("payload");
  const int state = o.at("state");
  if (state < 0 || state >= kJobStateCount) throw std::runtime_error("bad state");
  j.state = static_cast<JobState>(state);
  j.attempts = o.at("attempts");
  j.failures = o.at("failures");
  j.maybe_paid = o.at("maybe_paid");
  j.lookups = o.at("lookups");
  j.next_run_ms = o.at("next_run_ms");
  j.created_ms = o.at("created_ms");
  j.updated_ms = o.at("updated_ms");
  j.payment_id = o.at("payment_id");
  j.last_error = o.at("last_error");
  j.last_seq = o.at("last_seq");
  return j;
}

json settings_to_json(const JobStore::Settings& s) {
  return {{"max_failures", s.max_failures},
          {"backoff_base_ms", s.backoff_base_ms},
          {"backoff_cap_ms", s.backoff_cap_ms},
          {"workers", s.workers}};
}

void read_settings(const json& o, JobStore::Settings& s) {
  s.max_failures = o.at("max_failures");
  s.backoff_base_ms = o.at("backoff_base_ms");
  s.backoff_cap_ms = o.at("backoff_cap_ms");
  s.workers = o.at("workers");
}

Wal::Options wal_options(const JobStore::Options& o) {
  Wal::Options w;
  w.group_commit = o.group_commit;
  w.faults = o.faults;
  return w;
}
}  // namespace

JobStore::JobStore(const std::string& dir, const Clock& clock, Options options)
    : dir_(dir),
      clock_(clock),
      options_(options),
      wal_(dir, wal_options(options)),
      backoff_(options.backoff_base_ms, options.backoff_cap_ms, options.jitter_seed) {
  const auto t0 = std::chrono::steady_clock::now();

  if (!file_exists(dir_ + "/log_id")) atomic_write_file(dir_, "log_id", random_hex_id());
  log_id_ = read_file(dir_ + "/log_id");

  // Old segments are kept, so a bad snapshot costs time and not data.
  clear();
  if (!load_snapshot()) clear();
  recovery_.snapshot_seq = snapshot_seq_;
  const auto info = wal_.recover(snapshot_seq_, [this](const Record& r) { apply(r); });
  recovery_.replayed_records = info.records;
  recovery_.truncated_bytes = info.truncated_bytes;

  // RUNNING means we died between "about to pay" and "outcome saved". We cannot
  // know whether the money moved, so the first thing to do is ask the provider.
  std::vector<std::string> interrupted;
  for (const auto& [id, job] : jobs_)
    if (job.state == JobState::Running || job.state == JobState::Reconciling)
      interrupted.push_back(id);
  uint64_t last = 0;
  const int64_t now = clock_.now_ms();
  for (const std::string& id : interrupted)
    last = log_and_apply("RECOVERED", id,
                         json{{"at", now}, {"next_run_ms", now + options_.settle_ms}}.dump());
  if (last) wal_.sync(last);
  recovery_.interrupted_jobs = interrupted.size();

  recovery_.took_ms =
      std::chrono::duration<double, std::milli>(std::chrono::steady_clock::now() - t0).count();
}

void JobStore::clear() {
  jobs_.clear();
  id_by_key_.clear();
  counts_ = {};
  snapshot_seq_ = 0;
  settings_ = Settings{false, options_.max_failures, options_.backoff_base_ms,
                       options_.backoff_cap_ms, options_.workers};
  backoff_.set_limits(settings_.backoff_base_ms, settings_.backoff_cap_ms);
}

Job& JobStore::must_find(const std::string& id) {
  const auto it = jobs_.find(id);
  if (it == jobs_.end()) throw std::logic_error("unknown job " + id);
  return it->second;
}

void JobStore::set_state(Job& job, JobState next) {
  --counts_[static_cast<int>(job.state)];
  ++counts_[static_cast<int>(next)];
  job.state = next;
}

// Order matters: apply() validates before the caller syncs, and the append
// happens under mu_, so records reach the log in the order they took effect.
uint64_t JobStore::log_and_apply(const char* type, const std::string& job_id,
                                 const std::string& data) {
  Record r{0, type, job_id, data};
  r.seq = wal_.append(r.type, r.job_id, r.data);
  apply(r);
  return r.seq;
}

// Records about the engine itself use this in place of a job id.
constexpr const char* kEngineId = "engine";

void JobStore::apply_to_engine(const Record& r) {
  if (r.type == "PAUSED" || r.type == "RESUMED") {
    settings_.paused = r.type == "PAUSED";
  } else if (r.type == "SETTINGS") {
    read_settings(json::parse(r.data), settings_);
    backoff_.set_limits(settings_.backoff_base_ms, settings_.backoff_cap_ms);
  } else {
    throw CorruptLog("record " + std::to_string(r.seq) + ": unknown type " + r.type);
  }
}

void JobStore::apply(const Record& r) {
  const json d = json::parse(r.data);
  if (r.job_id == kEngineId) {
    apply_to_engine(r);
  } else if (r.type == "CREATED") {
    Job j;
    j.id = r.job_id;
    j.key = d.at("key");
    j.payload = d.at("payload").dump();
    j.created_ms = j.updated_ms = j.next_run_ms = d.at("at");
    j.last_seq = r.seq;
    if (!id_by_key_.emplace(j.key, j.id).second)
      throw CorruptLog("record " + std::to_string(r.seq) + " reuses an idempotency key");
    ++counts_[static_cast<int>(JobState::Pending)];
    jobs_.emplace(j.id, std::move(j));
  } else {
    Job& j = must_find(r.job_id);
    const auto expect = [&](bool ok) {
      if (!ok)
        throw CorruptLog("record " + std::to_string(r.seq) + ": " + r.type +
                         " is not allowed while " + to_string(j.state));
    };
    const auto in = [&](std::initializer_list<JobState> allowed) {
      expect(std::find(allowed.begin(), allowed.end(), j.state) != allowed.end());
    };
    using S = JobState;
    if (r.type == "RUNNING") {
      in({S::Pending, S::RetryWait});
      set_state(j, S::Running);
      j.attempts = d.at("attempt");
      j.lookups = 0;
    } else if (r.type == "RECONCILING") {
      in({S::Unknown});
      set_state(j, S::Reconciling);
      j.lookups = d.at("lookup");
    } else if (r.type == "DONE") {
      in({S::Running, S::Reconciling});
      set_state(j, S::Done);
      j.payment_id = d.at("payment_id");
      j.last_error.clear();
    } else if (r.type == "RETRY_WAIT" || r.type == "DEAD" || r.type == "UNKNOWN") {
      in({S::Running, S::Reconciling});
      set_state(j, r.type == "DEAD" ? S::Dead : r.type == "UNKNOWN" ? S::Unknown : S::RetryWait);
      j.failures = d.at("failures");
      j.last_error = d.at("error");
      j.maybe_paid = d.at("maybe_paid");
      if (j.state != S::Dead) j.next_run_ms = d.at("next_run_ms");
    } else if (r.type == "RECOVERED") {
      in({S::Running, S::Reconciling});
      set_state(j, S::Unknown);
      j.maybe_paid = true;
      j.last_error = "the engine stopped before the outcome was saved";
      j.next_run_ms = d.value("next_run_ms", d.at("at").get<int64_t>());  // older logs lack it
    } else if (r.type == "REQUEUED") {
      in({S::Dead});
      set_state(j, j.maybe_paid ? S::Unknown : S::Pending);
      j.failures = 0;
      j.lookups = 0;
      j.next_run_ms = d.at("at");
    } else if (r.type == "CANCELLED") {
      in({S::Pending, S::RetryWait});
      set_state(j, S::Cancelled);
    } else {
      throw CorruptLog("record " + std::to_string(r.seq) + ": unknown type " + r.type);
    }
    j.updated_ms = d.at("at");
    j.last_seq = r.seq;
  }
  recent_.push_back(r);
  if (recent_.size() > kRecentLimit) recent_.pop_front();
}

JobStore::SubmitResult JobStore::submit(const std::string& key, const std::string& payload,
                                        std::optional<Fault> fault) {
  SubmitResult result{SubmitStatus::Created, {}};
  {
    std::lock_guard lock(mu_);
    const auto it = id_by_key_.find(key);
    if (it != id_by_key_.end()) {
      result.job = must_find(it->second);
      result.status =
          result.job.payload == payload ? SubmitStatus::Existing : SubmitStatus::Conflict;
    } else {
      const std::string id = "job-" + std::to_string(wal_.last_seq() + 1);
      if (fault && options_.faults) options_.faults->arm(*fault, id);
      log_and_apply("CREATED", id,
                    json{{"at", clock_.now_ms()}, {"key", key}, {"payload", json::parse(payload)}}
                        .dump());
      result.job = must_find(id);
    }
  }
  // A duplicate waits too: the first request's record may still be in memory,
  // and "already accepted" must not be said about a job a crash could erase.
  wal_.sync(result.job.last_seq);
  return result;
}

std::optional<Job> JobStore::start(const std::string& id) {
  Job copy;
  {
    std::lock_guard lock(mu_);
    const Job& j = must_find(id);
    const int64_t now = clock_.now_ms();
    if (j.state == JobState::Unknown)
      log_and_apply("RECONCILING", id, json{{"at", now}, {"lookup", j.lookups + 1}}.dump());
    else if (j.state == JobState::Pending || j.state == JobState::RetryWait)
      log_and_apply("RUNNING", id, json{{"at", now}, {"attempt", j.attempts + 1}}.dump());
    else
      return std::nullopt;
    copy = j;
  }
  wal_.sync(copy.last_seq);
  return copy;
}

Job JobStore::finish(const std::string& id, const PaymentResult& result) {
  using Kind = PaymentResult::Kind;
  Job copy;
  {
    std::lock_guard lock(mu_);
    const Job& j = must_find(id);
    const bool was_lookup = j.state == JobState::Reconciling;
    if (j.state != JobState::Running && !was_lookup)
      throw std::logic_error("cannot finish " + id + " while " + to_string(j.state));
    const int64_t now = clock_.now_ms();
    if (result.kind == Kind::Paid) {
      log_and_apply("DONE", id,
                    json{{"at", now}, {"payment_id", result.payment_id}, {"by_lookup", was_lookup}}
                        .dump());
    } else {
      // A failed try counts once. The lookups that follow it do not count, and
      // neither does a crash, which says nothing about the provider.
      const int failures = j.failures + (was_lookup ? 0 : 1);
      const bool unclear = result.kind == Kind::Unknown;
      json d{{"at", now},
             {"error", result.error},
             {"failures", failures},
             {"maybe_paid", j.maybe_paid || unclear}};
      // The chosen time is logged, so a restart keeps it instead of re-rolling.
      const auto wait = [&](int n) { d["next_run_ms"] = n > 0 ? now + backoff_.delay_ms(n) : now; };
      if (unclear) {
        // Never give up here: we would not know whether the money moved.
        wait(std::max(j.lookups, 1));
        log_and_apply("UNKNOWN", id, d.dump());
      } else if (result.kind == Kind::Rejected || failures >= settings_.max_failures) {
        log_and_apply("DEAD", id, d.dump());
      } else {
        wait(failures);
        log_and_apply("RETRY_WAIT", id, d.dump());
      }
    }
    copy = j;
  }
  wal_.sync(copy.last_seq);
  return copy;
}

JobStore::ActionResult JobStore::retry(const std::string& id, const std::string& by) {
  ActionResult r{ActionStatus::Ok, {}};
  {
    std::lock_guard lock(mu_);
    const auto it = jobs_.find(id);
    if (it == jobs_.end()) return {ActionStatus::NoSuchJob, {}};
    if (it->second.state != JobState::Dead)
      r.status = ActionStatus::NotAllowed;
    else
      log_and_apply("REQUEUED", id, json{{"at", clock_.now_ms()}, {"by", by}}.dump());
    r.job = it->second;
  }
  wal_.sync(r.job.last_seq);
  return r;
}

JobStore::ActionResult JobStore::cancel(const std::string& id, const std::string& by) {
  ActionResult r{ActionStatus::Ok, {}};
  {
    std::lock_guard lock(mu_);
    const auto it = jobs_.find(id);
    if (it == jobs_.end()) return {ActionStatus::NoSuchJob, {}};
    const Job& j = it->second;
    if ((j.state != JobState::Pending && j.state != JobState::RetryWait) || j.maybe_paid)
      r.status = ActionStatus::NotAllowed;
    else
      log_and_apply("CANCELLED", id, json{{"at", clock_.now_ms()}, {"by", by}}.dump());
    r.job = it->second;
  }
  wal_.sync(r.job.last_seq);
  return r;
}

JobStore::Settings JobStore::settings() const {
  std::lock_guard lock(mu_);
  return settings_;
}

void JobStore::set_paused(bool paused, const std::string& by) {
  uint64_t seq = 0;
  {
    std::lock_guard lock(mu_);
    if (settings_.paused == paused) return;
    seq = log_and_apply(paused ? "PAUSED" : "RESUMED", kEngineId,
                        json{{"at", clock_.now_ms()}, {"by", by}}.dump());
  }
  wal_.sync(seq);
}

void JobStore::change_settings(const Settings& s, const std::string& by) {
  uint64_t seq = 0;
  {
    std::lock_guard lock(mu_);
    json d = settings_to_json(s);
    d["at"] = clock_.now_ms();
    d["by"] = by;
    seq = log_and_apply("SETTINGS", kEngineId, d.dump());
  }
  wal_.sync(seq);
}

uint64_t JobStore::snapshot_seq() const {
  std::lock_guard lock(mu_);
  return snapshot_seq_;
}

std::optional<Job> JobStore::get(const std::string& id) {
  Job copy;
  {
    std::lock_guard lock(mu_);
    const auto it = jobs_.find(id);
    if (it == jobs_.end()) return std::nullopt;
    copy = it->second;
  }
  wal_.sync(copy.last_seq);
  return copy;
}

std::vector<Record> JobStore::events(uint64_t after_seq, size_t limit) const {
  const uint64_t durable = wal_.durable_seq();
  if (after_seq >= durable) return {};
  {
    std::lock_guard lock(mu_);
    if (!recent_.empty() && recent_.front().seq <= after_seq + 1) {
      // recent_ has no gaps, so the position follows from the sequence number.
      const size_t from = after_seq + 1 - recent_.front().seq;
      const size_t to = std::min<size_t>(from + limit, durable + 1 - recent_.front().seq);
      return {recent_.begin() + static_cast<long>(from), recent_.begin() + static_cast<long>(to)};
    }
  }
  return wal_.read(after_seq, limit);
}

std::vector<std::pair<int64_t, std::string>> JobStore::runnable() const {
  std::lock_guard lock(mu_);
  std::vector<std::pair<int64_t, std::string>> out;
  for (const auto& [id, j] : jobs_)
    if (j.state == JobState::Pending || j.state == JobState::RetryWait ||
        j.state == JobState::Unknown)
      out.emplace_back(j.next_run_ms, id);
  std::sort(out.begin(), out.end());
  return out;
}

std::array<uint64_t, kJobStateCount> JobStore::counts() {
  std::array<uint64_t, kJobStateCount> copy;
  uint64_t seq = 0;
  {
    std::lock_guard lock(mu_);
    copy = counts_;
    seq = wal_.last_seq();
  }
  wal_.sync(seq);  // a crash could still take back what is not on disk
  return copy;
}

bool JobStore::snapshot_due() const {
  std::lock_guard lock(mu_);
  return options_.snapshot_every > 0 && wal_.last_seq() - snapshot_seq_ >= options_.snapshot_every;
}

// Snapshot file: "<crc32 hex>\n<json>". The log rotates at the same moment, so
// recovery is: load the snapshot, then replay only the segments after it.
void JobStore::snapshot() {
  std::lock_guard one_at_a_time(snapshot_mu_);
  uint64_t seq = 0;
  std::vector<Job> jobs;
  json settings;
  {
    std::lock_guard lock(mu_);
    seq = wal_.last_seq();
    if (seq == snapshot_seq_) return;
    wal_.rotate();  // makes everything up to seq durable first
    jobs.reserve(jobs_.size());
    for (const auto& [id, j] : jobs_) jobs.push_back(j);
    settings = settings_to_json(settings_);
    settings["paused"] = settings_.paused;
  }
  json list = json::array();
  for (const Job& j : jobs) list.push_back(job_to_json(j));
  const std::string body =
      json{{"version", 2},
           {"log_id", log_id_},
           {"seq", seq},
           {"settings", std::move(settings)},
           {"jobs", std::move(list)}}
          .dump();
  char crc[10];
  std::snprintf(crc, sizeof crc, "%08x\n", crc32c(body));
  atomic_write_file(dir_, kSnapshotFile, crc + body);

  std::lock_guard lock(mu_);
  snapshot_seq_ = seq;
}

bool JobStore::load_snapshot() {
  const std::string path = dir_ + "/" + kSnapshotFile;
  if (!file_exists(path)) return false;
  try {
    const std::string text = read_file(path);
    char crc[10];
    std::snprintf(crc, sizeof crc, "%08x\n", crc32c(std::string_view(text).substr(9)));
    if (text.compare(0, 9, crc) != 0) throw std::runtime_error("checksum does not match");
    const json o = json::parse(text.substr(9));
    if (o.at("version") != 2) throw std::runtime_error("unknown version");
    if (o.at("log_id") != log_id_) throw std::runtime_error("it belongs to another log");
    for (const json& item : o.at("jobs")) {
      Job j = job_from_json(item);
      ++counts_[static_cast<int>(j.state)];
      id_by_key_.emplace(j.key, j.id);
      jobs_.emplace(j.id, std::move(j));
    }
    read_settings(o.at("settings"), settings_);
    settings_.paused = o.at("settings").at("paused");
    backoff_.set_limits(settings_.backoff_base_ms, settings_.backoff_cap_ms);
    snapshot_seq_ = o.at("seq");
    return true;
  } catch (const std::exception& e) {
    std::fprintf(stderr, "ignoring snapshot (%s); replaying the whole log\n", e.what());
    return false;
  }
}

}  // namespace oo
