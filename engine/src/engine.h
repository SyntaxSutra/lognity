#pragma once
#include <condition_variable>
#include <functional>
#include <memory>
#include <mutex>
#include <string>
#include <thread>

#include "clock.h"
#include "job_store.h"
#include "scheduler.h"
#include "thread_pool.h"

namespace oo {

// Connects the store, the retry heap and the workers.
class Engine {
 public:
  // Pays, or looks the payment up when the job is RECONCILING.
  using CallProvider = std::function<PaymentResult(const Job&)>;
  using Fatal = std::function<void(const std::string&)>;

  Engine(JobStore& store, const Clock& clock, CallProvider call, Fatal on_fatal,
         Faults* faults = nullptr);
  ~Engine() { stop(); }

  void start();
  void stop();  // lets running payments finish, then joins every thread

  JobStore::SubmitResult submit(const std::string& key, const std::string& payload,
                                std::optional<Fault> fault = std::nullopt);
  JobStore::ActionResult retry(const std::string& id, const std::string& by);

  // While paused, jobs are accepted but none starts. Running ones finish.
  void set_paused(bool paused, const std::string& by);
  void change_settings(const JobStore::Settings& s, const std::string& by);

  size_t running() const { return pool_ ? pool_->running() : 0; }
  size_t waiting() const;  // jobs in the heap or queued for a worker


  // For tests: runs every job that is due on the calling thread. Do not mix
  // with start().
  size_t run_due();

 private:
  void dispatch_loop();
  void snapshot_loop();
  void run_job(const std::string& id);
  void schedule(int64_t run_at_ms, const std::string& id);

  JobStore& store_;
  const Clock& clock_;
  const CallProvider call_;
  const Fatal on_fatal_;
  Faults* const faults_;

  mutable std::mutex mu_;
  std::condition_variable wake_dispatcher_;
  std::condition_variable wake_snapshotter_;
  Scheduler scheduler_;  // guarded by mu_
  bool stopping_ = false;

  std::unique_ptr<ThreadPool> pool_;
  std::thread dispatcher_;
  std::thread snapshotter_;
};

}  // namespace oo
