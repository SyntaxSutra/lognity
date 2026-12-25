#pragma once
#include <condition_variable>
#include <deque>
#include <functional>
#include <mutex>
#include <thread>
#include <vector>

namespace oo {

// Fixed set of threads that run queued tasks. Tasks must not throw. `limit` is
// how many may run at once and can change at any time; spare threads just sleep.
class ThreadPool {
 public:
  ThreadPool(size_t threads, size_t limit);
  explicit ThreadPool(size_t threads) : ThreadPool(threads, threads) {}
  ~ThreadPool() { shutdown(); }
  ThreadPool(const ThreadPool&) = delete;
  ThreadPool& operator=(const ThreadPool&) = delete;

  bool submit(std::function<void()> task);  // false after shutdown began

  // Finishes tasks that already started, drops the ones that have not, and
  // joins. Dropping is safe here: an unstarted job is still PENDING in the log.
  void shutdown();

  void set_limit(size_t limit);
  size_t running() const;
  size_t queued() const;

 private:
  void work();

  mutable std::mutex mu_;
  std::condition_variable cv_;
  std::deque<std::function<void()>> tasks_;
  size_t limit_;
  size_t running_ = 0;
  bool stopping_ = false;
  std::vector<std::thread> threads_;
};

}  // namespace oo
