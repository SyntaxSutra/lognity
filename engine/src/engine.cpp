#include "engine.h"

#include <algorithm>
#include <chrono>

namespace oo {

namespace {
constexpr size_t kMaxWorkers = 1024;
constexpr size_t kMinThreads = 64;
}  // namespace

Engine::Engine(JobStore& store, const Clock& clock, CallProvider call, Fatal on_fatal,
               Faults* faults)
    : store_(store),
      clock_(clock),
      call_(std::move(call)),
      on_fatal_(std::move(on_fatal)),
      faults_(faults) {
  for (auto& [at, id] : store_.runnable()) scheduler_.push(at, id);
}

void Engine::start() {
  // Extra threads sleep. They are there so that the worker limit can be raised.
  const size_t limit = std::min<size_t>(static_cast<size_t>(store_.settings().workers), kMaxWorkers);
  pool_ = std::make_unique<ThreadPool>(std::max(limit, kMinThreads), limit);
  dispatcher_ = std::thread([this] { dispatch_loop(); });
  snapshotter_ = std::thread([this] { snapshot_loop(); });
}

void Engine::stop() {
  {
    std::lock_guard lock(mu_);
    stopping_ = true;
  }
  wake_dispatcher_.notify_all();
  wake_snapshotter_.notify_all();
  if (dispatcher_.joinable()) dispatcher_.join();
  if (pool_) pool_->shutdown();
  if (snapshotter_.joinable()) snapshotter_.join();
}

void Engine::schedule(int64_t run_at_ms, const std::string& id) {
  {
    std::lock_guard lock(mu_);
    scheduler_.push(run_at_ms, id);
  }
  wake_dispatcher_.notify_one();
}

JobStore::SubmitResult Engine::submit(const std::string& key, const std::string& payload,
                                      std::optional<Fault> fault) {
  auto result = store_.submit(key, payload, fault);
  if (result.status == JobStore::SubmitStatus::Created)
    schedule(result.job.next_run_ms, result.job.id);
  return result;
}

JobStore::ActionResult Engine::retry(const std::string& id, const std::string& by) {
  auto result = store_.retry(id, by);
  if (result.status == JobStore::ActionStatus::Ok) schedule(result.job.next_run_ms, id);
  return result;
}

void Engine::set_paused(bool paused, const std::string& by) {
  store_.set_paused(paused, by);
  wake_dispatcher_.notify_one();
}

void Engine::change_settings(const JobStore::Settings& s, const std::string& by) {
  store_.change_settings(s, by);
  if (pool_) pool_->set_limit(static_cast<size_t>(s.workers));
}

size_t Engine::waiting() const {
  const size_t queued = pool_ ? pool_->queued() : 0;
  std::lock_guard lock(mu_);
  return scheduler_.size() + queued;
}

void Engine::run_job(const std::string& id) {
  try {
    if (store_.settings().paused) {  // paused after this job left the heap
      schedule(clock_.now_ms(), id);
      return;
    }
    const auto job = store_.start(id);  // 1. "about to call" is on disk
    if (!job) return;                   //    cancelled while it waited
    if (faults_ && faults_->hit(Fault::AfterRunningSync, id)) crash_now("before the payment call");
    const PaymentResult result = call_(*job);  // 2. only now may money move
    if (faults_ && faults_->hit(Fault::AfterPayment, id)) crash_now("after the payment call");
    const Job after = store_.finish(id, result);  // 3. the outcome is on disk
    if (after.state == JobState::RetryWait || after.state == JobState::Unknown)
      schedule(after.next_run_ms, id);
    if (store_.snapshot_due()) wake_snapshotter_.notify_one();
  } catch (const std::exception& e) {
    on_fatal_(e.what());
  }
}

size_t Engine::run_due() {
  size_t ran = 0;
  for (;;) {
    std::optional<std::string> id;
    {
      std::lock_guard lock(mu_);
      if (!store_.settings().paused) id = scheduler_.pop_due(clock_.now_ms());
    }
    if (!id) return ran;
    run_job(*id);
    ++ran;
  }
}

void Engine::dispatch_loop() {
  std::unique_lock lock(mu_);
  while (!stopping_) {
    const int64_t now = clock_.now_ms();
    if (store_.settings().paused) {
      wake_dispatcher_.wait_for(lock, std::chrono::seconds(1));
      continue;
    }
    if (auto id = scheduler_.pop_due(now)) {
      pool_->submit([this, id = *id] { run_job(id); });
      continue;
    }
    // Sleep until the next job is due or something is pushed. The one second
    // cap means a change of the system clock cannot leave us asleep for long.
    int64_t wait_ms = 1000;
    if (const auto next = scheduler_.next_time())
      wait_ms = std::clamp<int64_t>(*next - now, 1, 1000);
    wake_dispatcher_.wait_for(lock, std::chrono::milliseconds(wait_ms));
  }
}

void Engine::snapshot_loop() {
  std::unique_lock lock(mu_);
  while (!stopping_) {
    if (store_.snapshot_due()) {
      lock.unlock();
      try {
        store_.snapshot();
      } catch (const std::exception& e) {
        on_fatal_(e.what());
      }
      lock.lock();
      continue;
    }
    wake_snapshotter_.wait_for(lock, std::chrono::seconds(1));
  }
}

}  // namespace oo
