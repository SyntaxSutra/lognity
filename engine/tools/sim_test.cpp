// Runs the real engine code in a small simulated world, and crashes it there again and again.
// Everything that happens by chance comes from one seed, so a failure can be repeated exactly:
//
//   sim_test --seeds 1000          tries seeds 1 to 1000
//   sim_test --seed 42 --trace     repeats one of them and prints every step
//
// crash_test kills real processes, but nobody can repeat its timing, and SIGKILL never loses
// what the kernel already has. Here the disk forgets, too. What is simulated:
//
//   threads  They are real, but only one runs at a time. The seed picks which, at every disk
//            write, every lock and every call. The linker swaps those functions (see --wrap in
//            CMakeLists.txt), so the engine itself needs no change.
//   disk     Knows which bytes were fsynced. A power cut keeps those, and of the rest any part,
//            damaged or not. A killed process loses nothing, but the next power cut still may.
//   time     Moves only when somebody waits.
//   provider Fails, answers late, loses replies, and may pay after the engine has died.
//
// Each life of the engine is a child process, so a crash is simply the end of that process.
#include <fcntl.h>
#include <pthread.h>
#include <semaphore.h>
#include <sys/stat.h>
#include <sys/wait.h>
#include <unistd.h>

#include <algorithm>
#include <condition_variable>
#include <cstdarg>
#include <filesystem>
#include <fstream>
#include <functional>
#include <iostream>
#include <map>
#include <memory>
#include <random>
#include <set>
#include <thread>

#include "engine.h"
#include "locale_warmup.h"
#include "nlohmann/json.hpp"

using namespace oo;
using json = nlohmann::json;
using Kind = PaymentResult::Kind;

extern "C" {
int __real_open(const char*, int, ...);
int __real_close(int);
ssize_t __real_write(int, const void*, size_t);
int __real_fsync(int);
int __real_rename(const char*, const char*);
int __real_truncate(const char*, off_t);
int __real_pthread_mutex_lock(pthread_mutex_t*);
}

namespace {

constexpr int kCrashed = 100, kFinished = 0, kWrong = 101;
constexpr int64_t kTimeoutMs = 200;  // how long the engine waits for the provider
constexpr uint64_t kStepLimit = 400'000;

struct Config {
  uint64_t seed = 1, seeds = 1;
  int jobs = static_cast<int>(std::max(1u, std::thread::hardware_concurrency()));
  bool trace = false;
  bool twice = false;    // run every seed two times and compare
  std::string sabotage;  // switches one protection off; the test must notice
  bool expect_failure = false;
};
Config config;

// ---------------------------------------------------------------------------------------------
// Everything that outlives the engine process.

struct Payment {
  std::string id, payload;
};
struct Request {  // on its way to the provider
  int64_t lands_at;
  std::string key, payload;
};
struct File {
  std::string synced;     // what the disk surely has
  bool cut = false;       // shortened since then
};
struct DirChange {
  std::string name, from;  // `from` is set for a rename
};

struct World {
  std::mt19937_64 rng;
  int64_t now = 1'000'000;
  uint64_t steps = 0, hash = 1469598103934665603ull;
  bool idempotent = true;
  int lives = 0;

  std::map<std::string, std::string> asked;     // key -> payload of every job ever sent
  std::map<std::string, std::string> accepted;  // key -> job ID the client was given
  std::vector<uint64_t> seen;                   // checksum of each event a reader was shown
  std::map<std::string, std::vector<Payment>> ledger;
  std::vector<Request> flying;
  uint64_t payments = 0;

  std::map<std::string, File> files;        // by name, as the running system sees them
  std::map<std::string, std::string> dir;   // surely on disk: name -> the name of its file above
  std::vector<DirChange> dir_changes;       // made since the folder was synced

  std::map<std::string, uint64_t> stats;
  std::string problem;
};
World w;
std::string data_dir, state_file;

uint64_t pick(uint64_t n) { return n ? w.rng() % n : 0; }  // 0 to n-1
bool chance(int percent) { return pick(100) < static_cast<uint64_t>(percent); }

uint64_t mix(uint64_t h, std::string_view text) {
  for (const unsigned char c : text) h = (h ^ c) * 1099511628211ull;
  return h;
}
void note(const std::string& what) {
  const std::string line = std::to_string(w.now) + " " + what;
  w.hash = mix(w.hash, line);
  if (config.trace) std::cout << line << "\n";
}

json bytes(const std::string& s) { return json::binary({s.begin(), s.end()}); }
std::string text(const json& j) {
  const auto& b = j.get_binary();
  return {b.begin(), b.end()};
}

void save_world() {
  std::ostringstream rng;
  rng << w.rng;
  json ledger = json::object(), files = json::object(), flying = json::array(), changes = json::array();
  for (const auto& [key, list] : w.ledger)
    for (const Payment& p : list) ledger[key].push_back({p.id, p.payload});
  for (const auto& [name, f] : w.files) files[name] = {bytes(f.synced), f.cut};
  for (const Request& r : w.flying) flying.push_back({r.lands_at, r.key, r.payload});
  for (const DirChange& c : w.dir_changes) changes.push_back({c.name, c.from});
  const json o{{"rng", rng.str()},       {"now", w.now},       {"steps", w.steps},
               {"hash", w.hash},         {"asked", w.asked},   {"accepted", w.accepted},
               {"seen", w.seen},         {"ledger", ledger},   {"flying", flying},
               {"payments", w.payments}, {"files", files},     {"dir", w.dir},
               {"changes", changes},     {"stats", w.stats},   {"problem", w.problem},
               {"idempotent", w.idempotent}, {"lives", w.lives}};
  const std::vector<uint8_t> out = json::to_cbor(o);
  std::ofstream(state_file, std::ios::binary | std::ios::trunc)
      .write(reinterpret_cast<const char*>(out.data()), static_cast<std::streamsize>(out.size()));
}
void load_world() {
  std::ifstream in(state_file, std::ios::binary);
  const json o = json::from_cbor(in);
  w = World{};
  std::istringstream(o.at("rng").get<std::string>()) >> w.rng;
  w.now = o.at("now");
  w.steps = o.at("steps");
  w.hash = o.at("hash");
  w.idempotent = o.at("idempotent");
  w.lives = o.at("lives");
  w.asked = o.at("asked").get<decltype(w.asked)>();
  w.accepted = o.at("accepted").get<decltype(w.accepted)>();
  w.seen = o.at("seen").get<decltype(w.seen)>();
  for (const auto& [key, list] : o.at("ledger").items())
    for (const json& p : list) w.ledger[key].push_back({p[0], p[1]});
  for (const json& r : o.at("flying")) w.flying.push_back({r[0], r[1], r[2]});
  w.payments = o.at("payments");
  for (const auto& [name, f] : o.at("files").items()) w.files[name] = {text(f[0]), f[1]};
  w.dir = o.at("dir").get<decltype(w.dir)>();
  for (const json& c : o.at("changes")) w.dir_changes.push_back({c[0], c[1]});
  w.stats = o.at("stats").get<decltype(w.stats)>();
  w.problem = o.at("problem");
}

[[noreturn]] void end_life(int code) {
  save_world();
  std::cout.flush();
  ::_exit(code);
}
[[noreturn]] void wrong(const std::string& what) {
  w.problem = what;
  note("WRONG: " + what);
  end_life(kWrong);
}
void check(bool ok, const std::string& what) {
  if (!ok) wrong(what);
}

// ---------------------------------------------------------------------------------------------
// Threads that take turns.

struct Task {
  std::string name;
  sem_t turn;
  int64_t wakes_at = 0;
  bool done = false;
};
std::vector<std::unique_ptr<Task>> tasks;
thread_local Task* me = nullptr;  // null outside of the simulation
uint64_t crash_in = 0;            // steps until the crash; 0 = none
uint64_t life_steps = 0;

void power_cut();
void deliver();

void die() {
  if (chance(60)) {
    note("POWER CUT");
    ++w.stats["power cuts"];
    power_cut();
  } else {
    note("KILLED");
    ++w.stats["kills"];
  }
  end_life(kCrashed);
}

// Called wherever a real thread could be interrupted. Hands over to one that the seed picks.
void step(const char* what, int64_t wait_ms = 0) {
  if (!me) return;
  ++w.steps;
  if (++life_steps > kStepLimit) wrong("the engine makes no progress");
  if (crash_in && --crash_in == 0) {
    note(me->name + " was at: " + what);
    die();
  }
  me->wakes_at = w.now + wait_ms;
  for (;;) {
    deliver();
    std::vector<Task*> ready;
    int64_t next = INT64_MAX;
    for (const auto& t : tasks) {
      if (t->done) continue;
      if (t->wakes_at <= w.now) ready.push_back(t.get());
      next = std::min(next, t->wakes_at);
    }
    if (ready.empty()) {
      for (const Request& r : w.flying) next = std::min(next, r.lands_at);
      if (next == INT64_MAX) return;  // this was the last one
      w.now = std::max(w.now, next);
      continue;
    }
    Task* const to = ready[pick(ready.size())];
    if (to == me) return;
    Task* const self = me;
    ::sem_post(&to->turn);
    if (self->done) return;
    while (::sem_wait(&self->turn) != 0) {
    }
    return;
  }
}

void run_tasks(const std::vector<std::pair<std::string, std::function<void()>>>& work) {
  std::vector<std::thread> threads;
  for (const auto& [name, f] : work) {
    tasks.push_back(std::make_unique<Task>());
    tasks.back()->name = name;
    tasks.back()->wakes_at = w.now;
    ::sem_init(&tasks.back()->turn, 0, 0);
  }
  for (size_t i = 0; i < work.size(); ++i)
    threads.emplace_back([task = tasks[i].get(), &f = work[i].second] {
      while (::sem_wait(&task->turn) != 0) {
      }
      me = task;
      try {
        f();
      } catch (const std::exception& e) {
        wrong(task->name + " failed: " + e.what());
      }
      task->done = true;
      task->wakes_at = INT64_MAX;
      step("the end of a task");
    });
  ::sem_post(&tasks[pick(tasks.size())]->turn);
  for (auto& t : threads) t.join();
  tasks.clear();
}

// ---------------------------------------------------------------------------------------------
// The disk. The files are real ones, and `w` remembers how much of them is safe.

std::map<int, std::string> open_files;  // descriptor -> name

std::string name_of(const std::string& path) {
  if (path == data_dir) return ".";
  const std::string prefix = data_dir + "/";
  return path.rfind(prefix, 0) == 0 && path.substr(prefix.size()) != "LOCK" ? path.substr(prefix.size())
                                                                            : "";
}
std::string content(const std::string& name) {
  std::ifstream f(data_dir + "/" + name, std::ios::binary);
  return {std::istreambuf_iterator<char>(f), {}};
}

// What the disk holds of one file after the power is gone.
std::string survivor(const File& f, const std::string& now) {
  if (f.cut || now.size() <= f.synced.size()) return chance(50) ? now : f.synced;
  const size_t safe = f.synced.size(), loose = now.size() - safe;
  std::string kept = now;
  switch (pick(4)) {
    case 0:  // the end is missing
      kept.resize(safe + pick(loose + 1));
      break;
    case 1: {  // the end is missing, and what is left of it is damaged
      kept.resize(safe + pick(loose + 1));
      for (uint64_t n = kept.size() > safe ? 1 + pick(4) : 0; n > 0; --n)
        kept[safe + pick(kept.size() - safe)] = static_cast<char>(pick(256));
      ++w.stats["damaged log ends"];
      break;
    }
    case 2: {  // the length was saved before the bytes, so the end reads as zeros
      const size_t from = safe + pick(loose + 1);
      std::fill(kept.begin() + static_cast<long>(from), kept.end(), '\0');
      ++w.stats["damaged log ends"];
      break;
    }
    default:  // everything made it
      break;
  }
  return kept;
}

void power_cut() {
  // The names of files are saved in the order they were made, up to some moment.
  std::map<std::string, std::string> dir = w.dir;
  const size_t keep = pick(w.dir_changes.size() + 1);
  std::map<std::string, std::string> after;
  std::map<std::string, File> files;
  std::map<std::string, std::string> renamed;  // a name in w.dir -> where its file is today
  for (const DirChange& c : w.dir_changes)
    if (!c.from.empty()) renamed[c.from] = c.name;
  const std::map<std::string, std::string> replaced = w.dir;
  for (size_t i = 0; i < keep; ++i) {
    const DirChange& c = w.dir_changes[i];
    if (!c.from.empty()) dir.erase(c.from);
    dir[c.name] = c.name;
  }
  for (const auto& [name, file] : dir) {
    // A renamed file is found under its new name now. The old content of a name that was
    // replaced is kept beside it, see __wrap_rename.
    std::string source = file;
    if (w.files.count(source) == 0 && renamed.count(source)) source = renamed[source];
    const auto it = w.files.find(source);
    if (it == w.files.end()) continue;
    after[name] = survivor(it->second, content(source));
    files[name] = {after[name], false};
  }
  for (const auto& e : std::filesystem::directory_iterator(data_dir))
    if (e.path().filename() != "LOCK") std::filesystem::remove(e.path());
  w.dir.clear();
  for (const auto& [name, bytes] : after) {
    std::ofstream(data_dir + "/" + name, std::ios::binary) << bytes;
    w.dir[name] = name;
  }
  w.files = files;
  w.dir_changes.clear();
}

}  // namespace

extern "C" {
int __wrap_open(const char* path, int flags, ...) {
  va_list args;
  va_start(args, flags);
  const int mode = (flags & O_CREAT) ? va_arg(args, int) : 0;
  va_end(args);
  const std::string name = me ? name_of(path) : "";
  if (!name.empty() && name != "." && (flags & O_CREAT)) {
    const bool is_new = w.files.count(name) == 0;
    if (is_new) w.dir_changes.push_back({name, ""});
    if (is_new || (flags & O_TRUNC)) w.files[name].cut = !is_new;
  }
  const int fd = __real_open(path, flags, mode);
  if (fd >= 0 && !name.empty()) open_files[fd] = name;
  return fd;
}
int __wrap_close(int fd) {
  if (me) open_files.erase(fd);
  return __real_close(fd);
}
ssize_t __wrap_write(int fd, const void* data, size_t n) {
  const auto it = open_files.find(fd);
  if (!me || it == open_files.end()) return __real_write(fd, data, n);
  step("before a write");
  // A write may stop half-way: the engine has to go on with the rest.
  if (n > 1 && chance(5)) n = 1 + pick(n - 1);
  const ssize_t done = __real_write(fd, data, n);
  note(me->name + " wrote " + std::to_string(done) + " bytes to " + it->second);
  step("after a write");
  return done;
}
int __wrap_fsync(int fd) {
  const auto it = open_files.find(fd);
  if (!me || it == open_files.end()) return __real_fsync(fd);
  const std::string name = it->second;
  // What is there now is safe when fsync returns. Other threads may write more meanwhile.
  const std::string now = name == "." ? "" : content(name);
  const std::vector<DirChange> changes = w.dir_changes;
  step("inside fsync");
  if (name == ".") {
    if (config.sabotage != "no-folder-sync") {
      for (const DirChange& c : changes) {
        if (!c.from.empty()) w.dir.erase(c.from);
        w.dir[c.name] = c.name;
        w.files.erase(c.name + " (old)");
      }
      w.dir_changes.erase(w.dir_changes.begin(),
                          w.dir_changes.begin() + static_cast<long>(changes.size()));
    }
  } else if (config.sabotage != "no-fsync") {
    w.files[name] = {now, false};
  }
  note(me->name + " synced " + name);
  step("after fsync");
  return 0;
}
int __wrap_rename(const char* from, const char* to) {
  if (!me) return __real_rename(from, to);
  const std::string a = name_of(from), b = name_of(to);
  // Until the folder is synced, a power cut may bring the replaced file back.
  if (w.dir.count(b) && w.files.count(b + " (old)") == 0) {
    std::filesystem::copy_file(to, std::string(to) + " (old)",
                               std::filesystem::copy_options::overwrite_existing);
    w.files[b + " (old)"] = w.files[b];
    w.dir[b] = b + " (old)";
  }
  w.files[b] = w.files[a];
  w.files.erase(a);
  w.dir_changes.push_back({b, a});
  note(me->name + " renamed " + a + " to " + b);
  const int result = __real_rename(from, to);
  step("after a rename");
  return result;
}
int __wrap_truncate(const char* path, off_t length) {
  if (me) {
    w.files[name_of(path)].cut = true;
    note(me->name + " cut " + name_of(path) + " to " + std::to_string(length));
  }
  const int result = __real_truncate(path, length);
  step("after a cut");
  return result;
}
// Only one thread runs, so a lock that is taken belongs to somebody who waits for a turn.
int __wrap_pthread_mutex_lock(pthread_mutex_t* m) {
  if (!me) return __real_pthread_mutex_lock(m);
  if (chance(10)) step("before a lock");
  while (::pthread_mutex_trylock(m) != 0) step("waiting for a lock");
  return 0;
}
// std::condition_variable::wait. It may wake up for no reason, so waking up always is allowed.
void __wrap__ZNSt18condition_variable4waitERSt11unique_lockISt5mutexE(
    std::condition_variable*, std::unique_lock<std::mutex>& lock) {
  lock.unlock();
  step("waiting for another thread");
  lock.lock();
}
}

namespace {

// ---------------------------------------------------------------------------------------------
// The payment company.

void deliver() {
  for (size_t i = 0; i < w.flying.size();) {
    if (w.flying[i].lands_at > w.now) {
      ++i;
      continue;
    }
    const Request r = w.flying[i];
    w.flying.erase(w.flying.begin() + static_cast<long>(i));
    auto& paid = w.ledger[r.key];
    if (!paid.empty() && paid.front().payload != r.payload)
      wrong("one key was used for two different jobs: " + r.key);
    if (!paid.empty() && w.idempotent) {
      ++w.stats["repeated calls"];
      continue;
    }
    paid.push_back({"pay-" + std::to_string(++w.payments), r.payload});
    note("the provider paid " + r.key);
    if (paid.size() > 1) wrong("paid twice: " + r.key);
  }
}

// Some orders are refused for good, always the same ones.
bool refused_for_good(const std::string& key) { return mix(7, key) % 40 == 0; }

PaymentResult pay(const Job& job) {
  step("before the call");
  const int luck = static_cast<int>(pick(100));
  if (refused_for_good(job.key)) return {Kind::Rejected, "", "no such order"};
  if (luck < 15) {
    step("busy", static_cast<int64_t>(pick(20)));
    return {Kind::Failed, "", "busy"};
  }
  // From here on the request is on its way, whatever happens to the engine. Only a provider
  // that knows repeated keys may pay after the engine stopped waiting: see failure-model.md.
  const bool late = w.idempotent && luck < 25;
  const int64_t travels = late ? kTimeoutMs + static_cast<int64_t>(pick(2000))
                               : 1 + static_cast<int64_t>(pick(kTimeoutMs - 10));
  w.flying.push_back({w.now + travels, job.key, job.payload});
  if (late || luck < 35) {
    ++w.stats[late ? "late payments" : "lost replies"];
    step("no answer comes", kTimeoutMs);
    return {Kind::Unknown, "", "timeout"};
  }
  step("the call is on its way", travels);
  const auto it = w.ledger.find(job.key);
  check(it != w.ledger.end() && !it->second.empty(), "the simulated provider lost a payment");
  return {Kind::Paid, it->second.front().id, ""};
}

PaymentResult look_up(const Job& job) {
  step("asking the provider", 1 + static_cast<int64_t>(pick(20)));
  if (config.sabotage == "never-ask") return {Kind::NotFound, "", "did not ask"};
  if (chance(10)) return {Kind::Unknown, "", "no answer"};
  const auto it = w.ledger.find(job.key);
  if (it == w.ledger.end() || it->second.empty()) return {Kind::NotFound, "", "no payment"};
  ++w.stats["found by asking"];
  return {Kind::Paid, it->second.front().id, ""};
}

// ---------------------------------------------------------------------------------------------
// One life of the engine.

struct EngineClock : Clock {
  int64_t now_ms() const override { return w.now; }
};

void check_history(JobStore& store) {
  // Whatever anybody was told before the crash must still be true.
  for (const auto& [key, id] : w.accepted) {
    const auto job = store.get(id);
    check(job.has_value(), "an accepted job is gone: " + id);
    check(job->key == key && job->payload == w.asked.at(key), "an accepted job changed: " + id);
  }
  for (const auto& [key, paid] : w.ledger) {
    if (paid.empty()) continue;
    const auto job = store.submit(key, w.asked.at(key));
    check(job.status == JobStore::SubmitStatus::Existing, "paid for a job that is not in the log: " + key);
    check(job.job.attempts > 0, "paid before writing it down: " + key);
  }
}

void read_events(JobStore& store, uint64_t& from) {
  for (const Record& r : store.events(from, 40)) {
    check(r.seq == from + 1, "an event is missing before " + std::to_string(r.seq));
    from = r.seq;
    const uint64_t sum = mix(mix(mix(r.seq, r.type), r.job_id), r.data);
    if (r.seq <= w.seen.size())
      check(w.seen[r.seq - 1] == sum, "event " + std::to_string(r.seq) + " is not what it was");
    else
      w.seen.push_back(sum);
  }
}

void check_end(JobStore& store) {
  for (const auto& [key, id] : w.accepted) {
    const Job j = *store.get(id);
    const auto it = w.ledger.find(key);
    const size_t paid = it == w.ledger.end() ? 0 : it->second.size();
    const std::string what = id + " is " + to_string(j.state) + " and was paid " + std::to_string(paid) + " times";
    ++w.stats[std::string("jobs ") + to_string(j.state)];
    switch (j.state) {
      case JobState::Done:
        check(paid == 1 && it->second.front().id == j.payment_id, what);
        break;
      case JobState::Cancelled:
        check(paid == 0, what);
        break;
      case JobState::Dead:
        check(paid == 0 || j.maybe_paid, what);
        break;
      default:
        wrong(what + ", but should be finished");
    }
  }
}

void live(bool last) {
  JobStore::Options o;
  o.snapshot_every = std::array<uint64_t, 3>{0, 15, 60}[pick(3)];
  o.max_failures = chance(30) ? 2 : 10;
  o.backoff_base_ms = 20;
  o.backoff_cap_ms = 500;
  o.jitter_seed = w.rng();
  o.group_commit = !chance(10);
  // A provider that forgets keys needs time: the dead engine's last call may still arrive.
  o.settle_ms = w.idempotent ? 0 : kTimeoutMs;
  // Early crashes hit the recovery itself. Most come later.
  if (!last) crash_in = 1 + pick(chance(30) ? 40 : 900);

  EngineClock clock;
  std::unique_ptr<JobStore> store;
  std::unique_ptr<Engine> engine;
  run_tasks({{"start", [&] {
                store = std::make_unique<JobStore>(data_dir, clock, o);
                engine = std::make_unique<Engine>(
                    *store, clock,
                    [](const Job& j) { return j.state == JobState::Reconciling ? look_up(j) : pay(j); },
                    [](const std::string& why) { wrong("the engine gave up: " + why); });
                w.stats["repaired log ends"] += store->recovery().truncated_bytes > 0;
                w.stats["interrupted jobs"] += store->recovery().interrupted_jobs;
                check_history(*store);
              }}});

  int clients = last ? 0 : 1 + static_cast<int>(pick(4));
  std::vector<std::pair<std::string, std::function<void()>>> work;
  int busy = clients;
  const auto unfinished = [&] {
    if (busy > 0 || !w.flying.empty()) return true;
    if (!store->runnable().empty()) return true;
    const auto c = store->counts();
    return c[static_cast<int>(JobState::Running)] + c[static_cast<int>(JobState::Reconciling)] > 0;
  };
  for (int n = 0; n < clients; ++n)
    work.emplace_back("client " + std::to_string(n), [&] {
      for (uint64_t i = 3 + pick(12); i > 0; --i) {
        step("between two requests", static_cast<int64_t>(pick(30)));
        std::string key = "key-" + std::to_string(w.asked.size());
        if (!w.asked.empty() && chance(30)) {  // the same request again
          auto it = w.asked.begin();
          std::advance(it, pick(w.asked.size()));
          key = it->first;
        } else {
          w.asked[key] = json{{"type", "refund"}, {"amount_cents", 100 + pick(9000)}}.dump();
        }
        const bool known = w.accepted.count(key) > 0;  // before asking: another client may be faster
        const auto r = engine->submit(key, w.asked[key]);
        check(r.status != JobStore::SubmitStatus::Conflict, "the same request was called different");
        const auto it = w.accepted.find(key);
        check((it == w.accepted.end() || it->second == r.job.id) &&
                  (!known || r.status == JobStore::SubmitStatus::Existing),
              "an accepted job was accepted a second time: " + key);
        w.accepted[key] = r.job.id;
        note("accepted " + key + " as " + r.job.id);
      }
      --busy;
    });
  for (int n = 1 + static_cast<int>(pick(6)); n > 0; --n)
    work.emplace_back("worker " + std::to_string(n), [&] {
      while (unfinished()) {
        engine->run_due();
        step("nothing to do", 1 + static_cast<int64_t>(pick(10)));
      }
    });
  work.emplace_back("housekeeper", [&] {
    uint64_t from = 0;
    while (unfinished()) {
      if (store->snapshot_due()) {
        store->snapshot();
        ++w.stats["snapshots"];
        note("took a snapshot");
      }
      read_events(*store, from);
      if (!last && !w.accepted.empty() && chance(20)) {  // an operator presses something
        auto it = w.accepted.begin();
        std::advance(it, pick(w.accepted.size()));
        if (chance(50))
          store->cancel(it->second, "sim");
        else
          engine->retry(it->second, "sim");
      }
      step("looking around", 5 + static_cast<int64_t>(pick(40)));
    }
    while (from < store->durable_seq()) read_events(*store, from);
  });
  run_tasks(work);
  if (last) {
    crash_in = 0;
    check_end(*store);
  }
}

// ---------------------------------------------------------------------------------------------

struct Result {
  std::string problem;
  uint64_t hash = 0;
  std::map<std::string, uint64_t> stats;
};

Result run_seed(uint64_t seed, const std::string& base) {
  const std::string dir = base + "/" + std::to_string(::getpid()) + "-" + std::to_string(seed);
  data_dir = dir + "/data";
  state_file = dir + "/world";
  std::filesystem::remove_all(dir);
  std::filesystem::create_directories(data_dir);
  w = World{};
  w.rng.seed(seed);
  w.idempotent = config.sabotage == "never-ask" ? false : !chance(30);
  const int lives = 2 + static_cast<int>(pick(12));
  save_world();
  for (int life = 0; life <= lives; ++life) {
    std::cout.flush();
    const pid_t child = ::fork();
    if (child < 0) throw std::runtime_error("fork failed");
    if (child == 0) {
      load_world();
      ++w.lives;
      note("--- life " + std::to_string(life));
      try {
        live(life == lives);
      } catch (const std::exception& e) {
        wrong(e.what());
      }
      end_life(kFinished);
    }
    int status = 0;
    while (::waitpid(child, &status, 0) < 0 && errno == EINTR) {
    }
    load_world();
    const int code = WIFEXITED(status) ? WEXITSTATUS(status) : -1;
    if (code != kCrashed && code != kFinished && w.problem.empty())
      w.problem = "the process ended with status " + std::to_string(status);
    if (!w.problem.empty()) break;
  }
  Result r{w.problem, w.hash, w.stats};
  r.stats["jobs accepted"] = w.accepted.size();
  r.stats["payments"] = w.payments;
  r.stats["steps"] = w.steps;
  std::filesystem::remove_all(dir);
  return r;
}

int usage() {
  std::cerr << "usage: sim_test [--seeds N | --seed N [--trace]] [--jobs N] [--twice]\n"
               "                [--sabotage no-fsync|no-folder-sync|never-ask --expect-failure]\n";
  return 2;
}

}  // namespace

int main(int argc, char** argv) {
  warm_up_locale();
  for (int i = 1; i < argc; ++i) {
    const std::string a = argv[i];
    const auto next = [&]() -> std::string { return i + 1 < argc ? argv[++i] : "0"; };
    if (a == "--seed") config.seed = std::stoull(next());
    else if (a == "--seeds") config.seeds = std::stoull(next());
    else if (a == "--jobs") config.jobs = std::max(1, std::stoi(next()));
    else if (a == "--trace") config.trace = true;
    else if (a == "--twice") config.twice = true;
    else if (a == "--sabotage") config.sabotage = next();
    else if (a == "--expect-failure") config.expect_failure = true;
    else return usage();
  }
  // Memory is fast, and nothing here needs to survive.
  const std::string root = std::filesystem::exists("/dev/shm") ? "/dev/shm" : "/tmp";
  std::string base = root + "/lognity-sim-XXXXXX";
  if (!::mkdtemp(base.data())) return 2;

  // Seeds do not depend on each other, so each worker process takes every n-th one.
  const auto begin = std::chrono::steady_clock::now();
  const int workers = static_cast<int>(std::min<uint64_t>(static_cast<uint64_t>(config.jobs), config.seeds));
  std::vector<pid_t> children;
  for (int n = 0; n < workers; ++n) {
    const pid_t child = ::fork();
    if (child == 0) {
      json out{{"stats", json::object()}, {"failed", json::array()}, {"done", 0}};
      std::map<std::string, uint64_t> stats;
      for (uint64_t s = static_cast<uint64_t>(n); s < config.seeds; s += static_cast<uint64_t>(workers)) {
        const uint64_t seed = config.seed + s;
        Result r = run_seed(seed, base);
        if (config.twice && r.problem.empty() && run_seed(seed, base).hash != r.hash)
          r.problem = "the same seed did something else the second time";
        for (const auto& [name, count] : r.stats) stats[name] += count;
        out["done"] = out["done"].get<uint64_t>() + 1;
        if (!r.problem.empty()) out["failed"].push_back({seed, r.problem});
        if (config.trace) std::cout << "trace checksum " << std::hex << r.hash << std::dec << "\n";
        if (out["failed"].size() >= 5) break;
      }
      out["stats"] = stats;
      std::ofstream(base + "/result-" + std::to_string(n)) << out;
      std::cout.flush();
      ::_exit(0);
    }
    children.push_back(child);
  }
  for (const pid_t c : children) ::waitpid(c, nullptr, 0);

  std::map<std::string, uint64_t> stats;
  std::map<uint64_t, std::string> failed;
  uint64_t done = 0;
  for (int n = 0; n < workers; ++n) {
    std::ifstream in(base + "/result-" + std::to_string(n));
    const json o = json::parse(in, nullptr, false);
    if (!o.is_object()) {
      failed[0] = "a worker process died";
      continue;
    }
    done += o.at("done").get<uint64_t>();
    for (const auto& [name, count] : o.at("stats").items()) stats[name] += count.get<uint64_t>();
    for (const json& f : o.at("failed")) failed[f[0]] = f[1];
  }
  std::filesystem::remove_all(base);

  const double seconds =
      std::chrono::duration<double>(std::chrono::steady_clock::now() - begin).count();
  std::cout << done << " seeds in " << seconds << " s\n";
  for (const auto& [name, count] : stats) std::cout << "  " << name << ": " << count << "\n";
  for (const auto& [seed, problem] : failed)
    std::cout << "seed " << seed << ": " << problem << "\n    repeat it: sim_test --seed " << seed
              << (config.sabotage.empty() ? "" : " --sabotage " + config.sabotage) << " --trace\n";
  if (config.expect_failure) {
    std::cout << (failed.empty() ? "FAIL: the sabotage was not noticed\n" : "PASS: the sabotage was noticed\n");
    return failed.empty() ? 1 : 0;
  }
  std::cout << (failed.empty() ? "PASS\n" : "FAIL\n");
  return failed.empty() ? 0 : 1;
}
