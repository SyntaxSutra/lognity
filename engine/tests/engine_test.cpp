// State machine, retries and restarts. A fake clock means nothing sleeps.
#include "engine.h"

#include <gtest/gtest.h>

#include <atomic>
#include <deque>
#include <set>

#include "nlohmann/json.hpp"
#include "temp_dir.h"

using namespace oo;
using Kind = PaymentResult::Kind;

namespace {
struct FakeClock : Clock {
  std::atomic<int64_t> now{1'000'000};
  int64_t now_ms() const override { return now; }
};

const PaymentResult kPaid{Kind::Paid, "pay-1", ""};
const PaymentResult kFailed{Kind::Failed, "", "busy"};
const PaymentResult kUnknown{Kind::Unknown, "", "timeout"};
const PaymentResult kNotFound{Kind::NotFound, "", "no payment"};

// One engine "process". Destroy it and make another on the same folder to restart.
struct Process {
  std::deque<PaymentResult> replies;
  std::vector<std::string> keys_seen;
  int lookups = 0;
  JobStore store;
  Engine engine;

  Process(const std::string& dir, FakeClock& clock, std::deque<PaymentResult> r = {},
          JobStore::Options o = {})
      : replies(std::move(r)),
        store(dir, clock, o),
        engine(
            store, clock,
            [this](const Job& j) {
              EXPECT_GE(store.durable_seq(), j.last_seq) << "called the provider before the log";
              keys_seen.push_back(j.key);
              lookups += j.state == JobState::Reconciling;
              if (replies.empty()) return kPaid;
              const PaymentResult p = replies.front();
              replies.pop_front();
              return p;
            },
            [](const std::string& why) { FAIL() << why; }) {}
};

std::string add(Process& p, const std::string& key = "k1", const std::string& data = "{\"a\":1}") {
  return p.engine.submit(key, data).job.id;
}

std::vector<std::string> types(JobStore& s) {
  std::vector<std::string> out;
  for (const auto& r : s.events(0, 1000)) out.push_back(r.type);
  return out;
}
using Types = std::vector<std::string>;
}  // namespace

TEST(Engine, SuccessOnTheFirstTry) {
  TempDir d;
  FakeClock clock;
  Process p(d.path, clock);
  const auto id = add(p);
  EXPECT_EQ(p.store.get(id)->state, JobState::Pending);
  EXPECT_EQ(p.engine.run_due(), 1u);
  const Job j = *p.store.get(id);
  EXPECT_EQ(j.state, JobState::Done);
  EXPECT_EQ(j.payment_id, "pay-1");
  EXPECT_EQ(j.attempts, 1);
  EXPECT_EQ(types(p.store), (Types{"CREATED", "RUNNING", "DONE"}));
}

TEST(Engine, TwoFailuresThenSuccess) {
  TempDir d;
  FakeClock clock;
  Process p(d.path, clock, {kFailed, kFailed, kPaid});
  const auto id = add(p);
  for (int i = 0; i < 2; ++i) {
    EXPECT_EQ(p.engine.run_due(), 1u);
    EXPECT_EQ(p.store.get(id)->state, JobState::RetryWait);
    EXPECT_EQ(p.engine.run_due(), 0u) << "must wait for the backoff";
    clock.now = p.store.get(id)->next_run_ms;
  }
  EXPECT_EQ(p.engine.run_due(), 1u);
  EXPECT_EQ(p.store.get(id)->state, JobState::Done);
  EXPECT_EQ(p.store.get(id)->attempts, 3);
  EXPECT_EQ(std::set<std::string>(p.keys_seen.begin(), p.keys_seen.end()).size(), 1u);
}

TEST(Engine, TenFailuresEndInDead) {
  TempDir d;
  FakeClock clock;
  Process p(d.path, clock, std::deque<PaymentResult>(10, kFailed));
  const auto id = add(p);
  for (int i = 0; i < 10; ++i) {
    EXPECT_EQ(p.engine.run_due(), 1u);
    clock.now += 60'000;
  }
  const Job j = *p.store.get(id);
  EXPECT_EQ(j.state, JobState::Dead);
  EXPECT_EQ(j.failures, 10);
  EXPECT_FALSE(j.maybe_paid);
  EXPECT_EQ(p.engine.run_due(), 0u);
}

// The waits are 0.5 s, doubled up to 30 s, and each is cut by up to half at random.
TEST(Engine, SurvivesAnOutageOfAMinute) {
  TempDir d;
  FakeClock clock;
  Process p(d.path, clock, std::deque<PaymentResult>(1000, kFailed));
  const auto id = add(p);
  const int64_t start = clock.now;
  for (; clock.now < start + 60'000; clock.now += 100) p.engine.run_due();
  EXPECT_EQ(p.store.get(id)->state, JobState::RetryWait) << "it gave up too early";
  p.replies.clear();  // the provider is back
  clock.now += 30'000;
  p.engine.run_due();
  EXPECT_EQ(p.store.get(id)->state, JobState::Done);
}

TEST(Engine, UnclearAnswerIsLookedUpAndFoundPaid) {
  TempDir d;
  FakeClock clock;
  Process p(d.path, clock, {kUnknown, kPaid});
  const auto id = add(p);
  p.engine.run_due();
  EXPECT_EQ(p.store.get(id)->state, JobState::Unknown);
  clock.now += 60'000;
  p.engine.run_due();
  const Job j = *p.store.get(id);
  EXPECT_EQ(j.state, JobState::Done);
  EXPECT_EQ(j.attempts, 1) << "it must ask, not pay again";
  EXPECT_EQ(p.lookups, 1);
  EXPECT_EQ(types(p.store), (Types{"CREATED", "RUNNING", "UNKNOWN", "RECONCILING", "DONE"}));
}

TEST(Engine, LookupThatFindsNothingLeadsToARetryWithTheSameKey) {
  TempDir d;
  FakeClock clock;
  Process p(d.path, clock, {kUnknown, kNotFound, kPaid});
  const auto id = add(p);
  for (int i = 0; i < 3; ++i) {
    p.engine.run_due();
    clock.now += 60'000;
  }
  const Job j = *p.store.get(id);
  EXPECT_EQ(j.state, JobState::Done);
  EXPECT_EQ(j.attempts, 2);
  EXPECT_EQ(j.failures, 1);
  EXPECT_EQ(std::set<std::string>(p.keys_seen.begin(), p.keys_seen.end()).size(), 1u);
}

TEST(Engine, StaysUnknownForAsLongAsTheProviderCannotSay) {
  TempDir d;
  FakeClock clock;
  Process p(d.path, clock, std::deque<PaymentResult>(50, kUnknown));
  const auto id = add(p);
  for (int i = 0; i < 50; ++i) {
    p.engine.run_due();
    clock.now += 60'000;
  }
  const Job j = *p.store.get(id);
  EXPECT_EQ(j.state, JobState::Unknown) << "giving up would hide a possible payment";
  EXPECT_EQ(j.attempts, 1);
  EXPECT_EQ(p.lookups, 49);
}

TEST(Engine, ManualRetryKeepsTheKeyAndAsksFirstIfMoneyMayHaveMoved) {
  TempDir d;
  FakeClock clock;
  JobStore::Options o;
  o.max_failures = 1;
  Process p(d.path, clock, {kFailed, kUnknown, kNotFound, kPaid}, o);
  const auto clean = add(p, "clean");
  p.engine.run_due();
  const auto unclear = add(p, "unclear");
  p.engine.run_due();
  clock.now += 60'000;
  p.engine.run_due();
  ASSERT_EQ(p.store.get(clean)->state, JobState::Dead);
  ASSERT_EQ(p.store.get(unclear)->state, JobState::Dead);

  EXPECT_EQ(p.engine.retry(clean, "ann").job.state, JobState::Pending);
  EXPECT_EQ(p.engine.retry(unclear, "ann").job.state, JobState::Unknown);
  EXPECT_EQ(p.engine.retry(clean, "ann").status, JobStore::ActionStatus::NotAllowed);
  EXPECT_EQ(p.engine.retry("job-999", "ann").status, JobStore::ActionStatus::NoSuchJob);
  p.engine.run_due();
  EXPECT_EQ(p.store.get(clean)->state, JobState::Done);
  EXPECT_EQ(p.store.get(clean)->key, "clean");
  EXPECT_EQ(p.store.get(unclear)->attempts, 1) << "paid was found without a new try";
}

TEST(Engine, CancelOnlyWhileNoMoneyCanHaveMoved) {
  TempDir d;
  FakeClock clock;
  Process p(d.path, clock, {kFailed, kUnknown, kNotFound});
  const auto waiting = add(p, "a");
  EXPECT_EQ(p.store.cancel(waiting, "ann").status, JobStore::ActionStatus::Ok);
  EXPECT_EQ(p.engine.run_due(), 1u) << "the heap entry is dropped";
  EXPECT_TRUE(p.keys_seen.empty());
  EXPECT_EQ(p.store.get(waiting)->state, JobState::Cancelled);

  const auto failed = add(p, "b");
  p.engine.run_due();
  EXPECT_EQ(p.store.cancel(failed, "ann").status, JobStore::ActionStatus::Ok);

  const auto unclear = add(p, "c");
  p.engine.run_due();
  EXPECT_EQ(p.store.cancel(unclear, "ann").status, JobStore::ActionStatus::NotAllowed);
  clock.now += 60'000;
  p.engine.run_due();
  EXPECT_EQ(p.store.get(unclear)->state, JobState::RetryWait);
  EXPECT_EQ(p.store.cancel(unclear, "ann").status, JobStore::ActionStatus::NotAllowed);
}

TEST(Engine, PauseAndSettingsSurviveARestartAndASnapshot) {
  TempDir d;
  FakeClock clock;
  JobStore::Settings s;
  s.max_failures = 2;
  s.workers = 3;
  for (const bool snapshot : {false, true}) {
    {
      Process p(d.path, clock);
      p.engine.set_paused(true, "ann");
      p.engine.change_settings(s, "ann");
      if (snapshot) p.store.snapshot();
    }
    Process p(d.path, clock);
    EXPECT_TRUE(p.store.settings().paused);
    EXPECT_EQ(p.store.settings().max_failures, 2);
    EXPECT_EQ(p.store.settings().workers, 3);
    const auto id = add(p, snapshot ? "x" : "y");
    EXPECT_EQ(p.engine.run_due(), 0u);
    EXPECT_EQ(p.store.get(id)->state, JobState::Pending);
    p.engine.set_paused(false, "ann");
    EXPECT_EQ(p.engine.run_due(), 1u);
  }
}

TEST(Engine, RejectionIsNotRetried) {
  TempDir d;
  FakeClock clock;
  Process p(d.path, clock, {{Kind::Rejected, "", "bad amount"}});
  const auto id = add(p);
  p.engine.run_due();
  EXPECT_EQ(p.store.get(id)->state, JobState::Dead);
}

TEST(Engine, RestartWhileWaitingToRetryKeepsCountAndTime) {
  TempDir d;
  FakeClock clock;
  std::string id;
  int64_t retry_at = 0;
  {
    Process p(d.path, clock, {kFailed});
    id = add(p);
    p.engine.run_due();
    retry_at = p.store.get(id)->next_run_ms;
  }
  Process p(d.path, clock);
  const Job j = *p.store.get(id);
  EXPECT_EQ(j.state, JobState::RetryWait);
  EXPECT_EQ(j.attempts, 1);
  EXPECT_EQ(j.failures, 1);
  EXPECT_EQ(j.next_run_ms, retry_at);
  clock.now = retry_at - 1;
  EXPECT_EQ(p.engine.run_due(), 0u);
  clock.now = retry_at;
  EXPECT_EQ(p.engine.run_due(), 1u);
  EXPECT_EQ(p.store.get(id)->state, JobState::Done);
}

TEST(Engine, CrashWhileRunningAsksTheProviderFirst) {
  TempDir d;
  FakeClock clock;
  std::string id;
  {
    Process p(d.path, clock);
    id = add(p, "refund-7");
    p.store.start(id);  // and the process dies before finish()
  }
  Process p(d.path, clock);
  EXPECT_EQ(p.store.recovery().interrupted_jobs, 1u);
  Job j = *p.store.get(id);
  EXPECT_EQ(j.state, JobState::Unknown);
  EXPECT_EQ(j.attempts, 1);
  EXPECT_EQ(j.failures, 0) << "a crash is not the provider's failure";
  EXPECT_TRUE(j.maybe_paid);
  p.engine.run_due();
  j = *p.store.get(id);
  EXPECT_EQ(j.state, JobState::Done);
  EXPECT_EQ(j.attempts, 1);
  EXPECT_EQ(p.lookups, 1);
  EXPECT_EQ(p.keys_seen, (Types{"refund-7"}));
}

TEST(Engine, WaitsBeforeAskingAboutAnInterruptedJobAndKeepsThatTimeAfterAnotherCrash) {
  TempDir d;
  FakeClock clock;
  JobStore::Options o;
  o.settle_ms = 100;
  std::string id;
  {
    Process p(d.path, clock, {}, o);
    id = add(p);
    p.store.start(id);
  }
  const int64_t due = clock.now + 100;
  {
    Process p(d.path, clock, {}, o);
    EXPECT_EQ(p.engine.run_due(), 0u) << "too early: the last call may still be on its way";
  }
  clock.now += 60;
  Process p(d.path, clock, {}, o);  // a second crash must not start the wait again
  EXPECT_EQ(p.store.get(id)->next_run_ms, due);
  clock.now = due;
  EXPECT_EQ(p.engine.run_due(), 1u);
  EXPECT_EQ(p.lookups, 1);
}

TEST(Engine, SameKeySameDataReturnsTheOldJobEvenAfterARestart) {
  TempDir d;
  FakeClock clock;
  std::string id;
  {
    Process p(d.path, clock);
    id = add(p);
    const auto again = p.engine.submit("k1", "{\"a\":1}");
    EXPECT_EQ(again.status, JobStore::SubmitStatus::Existing);
    EXPECT_EQ(again.job.id, id);
  }
  Process p(d.path, clock);
  EXPECT_EQ(add(p), id);
  EXPECT_EQ(p.engine.submit("k1", "{\"a\":2}").status, JobStore::SubmitStatus::Conflict);
  EXPECT_EQ(types(p.store).size(), 1u);
}

TEST(Engine, SnapshotRestoresTheSameStateAndKeepsHistory) {
  TempDir d;
  FakeClock clock;
  std::string done, waiting, later;
  {
    Process p(d.path, clock, {kPaid, kFailed});
    done = add(p, "a");
    p.engine.run_due();
    waiting = add(p, "b");
    p.engine.run_due();
    p.store.snapshot();
    later = add(p, "c");
  }
  Process p(d.path, clock);
  EXPECT_EQ(p.store.recovery().snapshot_seq, 6u);
  EXPECT_EQ(p.store.recovery().replayed_records, 1u);
  EXPECT_EQ(p.store.get(done)->state, JobState::Done);
  EXPECT_EQ(p.store.get(done)->payment_id, "pay-1");
  EXPECT_EQ(p.store.get(waiting)->state, JobState::RetryWait);
  EXPECT_EQ(p.store.get(later)->state, JobState::Pending);
  EXPECT_EQ(p.engine.submit("a", "{\"a\":1}").status, JobStore::SubmitStatus::Existing);
  EXPECT_EQ(p.store.events(0, 1000).size(), 7u);
  EXPECT_EQ(p.store.events(5, 1).at(0).seq, 6u);
}

TEST(Engine, DamagedSnapshotFallsBackToTheFullLog) {
  TempDir d;
  FakeClock clock;
  std::string id;
  {
    Process p(d.path, clock);
    id = add(p);
    p.engine.run_due();
    p.store.snapshot();
  }
  std::string s = slurp(d.path + "/snapshot.json");
  s[s.size() / 2] ^= 1;
  spit(d.path + "/snapshot.json", s);
  Process p(d.path, clock);
  EXPECT_EQ(p.store.recovery().snapshot_seq, 0u);
  EXPECT_EQ(p.store.get(id)->state, JobState::Done);
}

// Cut the log at every byte. Whatever survives must be a state the engine
// really passed through, and the job must still finish.
TEST(Engine, EveryPossibleCutPointRecovers) {
  TempDir d;
  FakeClock clock;
  {
    Process p(d.path, clock, {kFailed, kPaid});
    add(p);
    p.engine.run_due();
    clock.now += 60'000;
    p.engine.run_due();
  }
  const std::string log = slurp(d.path + "/wal-00000000000000000001.log");
  for (size_t len = 0; len <= log.size(); ++len) {
    TempDir copy;
    spit(copy.path + "/wal-00000000000000000001.log", log.substr(0, len));
    Process p(copy.path, clock);
    const auto id = add(p);
    clock.now += 60'000;
    p.engine.run_due();
    ASSERT_EQ(p.store.get(id)->state, JobState::Done) << "cut at " << len;
  }
}

TEST(Engine, ManyWorkersFinishEveryJobOnceAndSnapshotMeanwhile) {
  TempDir d;
  SystemClock clock;
  JobStore::Options o;
  o.backoff_base_ms = 2;
  o.max_failures = 1000;
  o.snapshot_every = 100;
  o.workers = 8;
  constexpr int kJobs = 400;
  std::mutex mu;
  std::map<std::string, int> paid;
  {
    JobStore store(d.path, clock, o);
    std::atomic<int> calls{0};
    Engine engine(
        store, clock,
        [&](const Job& j) {
          if (++calls % 5 == 0) return kFailed;
          std::lock_guard lock(mu);
          ++paid[j.key];
          return kPaid;
        },
        [](const std::string& why) { ADD_FAILURE() << why; });
    engine.start();
    std::vector<std::thread> clients;
    for (int t = 0; t < 4; ++t)
      clients.emplace_back([&, t] {
        for (int i = t; i < kJobs; i += 4) {
          engine.submit("k" + std::to_string(i), "{}");
          store.events(0, 10);
        }
      });
    for (auto& c : clients) c.join();
    for (int i = 0; i < 2000 && store.counts()[(int)JobState::Done] < kJobs; ++i)
      std::this_thread::sleep_for(std::chrono::milliseconds(10));
    engine.stop();
    EXPECT_EQ(store.counts()[(int)JobState::Done], (uint64_t)kJobs);
  }
  EXPECT_EQ(paid.size(), (size_t)kJobs);
  for (const auto& [key, n] : paid) EXPECT_EQ(n, 1) << key;
  JobStore again(d.path, clock, o);
  EXPECT_EQ(again.counts()[(int)JobState::Done], (uint64_t)kJobs);
  EXPECT_GT(again.recovery().snapshot_seq, 0u);
}

// A crash could still take back what is not on disk, so the totals must not show it.
TEST(Engine, TotalsCountOnlyWhatIsOnDisk) {
  TempDir d;
  FakeClock clock;
  JobStore store(d.path, clock, {});
  std::atomic<bool> stop{false};
  std::vector<std::thread> clients;
  for (int t = 0; t < 4; ++t)
    clients.emplace_back([&, t] {
      for (int i = 0; !stop; ++i) store.submit(std::to_string(t) + "-" + std::to_string(i), "{}");
    });
  uint64_t shown_too_early = 0;
  for (int i = 0; i < 2000; ++i) {
    const uint64_t shown = store.counts()[(int)JobState::Pending];
    shown_too_early += shown > store.durable_seq();  // one record for each job
  }
  stop = true;
  for (auto& c : clients) c.join();
  EXPECT_EQ(shown_too_early, 0u);
}

TEST(Scheduler, PopsInTimeOrderAndOnlyWhenDue) {
  Scheduler s;
  s.push(30, "c");
  s.push(10, "a");
  s.push(10, "b");
  EXPECT_FALSE(s.pop_due(9));
  EXPECT_EQ(s.next_time(), 10);
  EXPECT_EQ(s.pop_due(10), "a");
  EXPECT_EQ(s.pop_due(10), "b");
  EXPECT_FALSE(s.pop_due(29));
  EXPECT_EQ(s.pop_due(30), "c");
}

TEST(Backoff, DoublesWithJitterUpToTheCap) {
  Backoff b(100, 1000, 7);
  const int64_t full[] = {100, 200, 400, 800, 1000, 1000};
  for (int f = 1; f <= 6; ++f)
    for (int i = 0; i < 200; ++i) {
      const auto d = b.delay_ms(f);
      EXPECT_GE(d, full[f - 1] / 2);
      EXPECT_LE(d, full[f - 1]);
    }
}

TEST(ThreadPool, LimitCanChangeWhileRunning) {
  ThreadPool pool(8, 2);
  std::atomic<int> now{0}, most{0}, done{0};
  const auto task = [&] {
    const int n = ++now;
    for (int m = most; n > m && !most.compare_exchange_weak(m, n);) {
    }
    std::this_thread::sleep_for(std::chrono::milliseconds(5));
    --now;
    ++done;
  };
  const auto run = [&](int tasks) {
    most = done = 0;
    for (int i = 0; i < tasks; ++i) pool.submit(task);
    while (done < tasks) std::this_thread::sleep_for(std::chrono::milliseconds(1));
  };
  run(20);
  EXPECT_EQ(most, 2);
  pool.set_limit(6);
  run(40);
  EXPECT_GT(most, 2);
  EXPECT_LE(most, 6);
}

TEST(ThreadPool, ShutdownFinishesRunningTasksAndRefusesNewOnes) {
  std::atomic<bool> started{false}, finished{false};
  ThreadPool pool(1);
  pool.submit([&] {
    started = true;
    std::this_thread::sleep_for(std::chrono::milliseconds(30));
    finished = true;
  });
  while (!started) std::this_thread::yield();
  pool.shutdown();
  EXPECT_TRUE(finished);
  EXPECT_FALSE(pool.submit([] {}));
}
