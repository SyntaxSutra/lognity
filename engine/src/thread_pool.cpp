#include "thread_pool.h"

namespace oo {

ThreadPool::ThreadPool(size_t threads, size_t limit) : limit_(limit) {
  threads_.reserve(threads);
  for (size_t i = 0; i < threads; ++i) threads_.emplace_back([this] { work(); });
}

bool ThreadPool::submit(std::function<void()> task) {
  {
    std::lock_guard lock(mu_);
    if (stopping_) return false;
    tasks_.push_back(std::move(task));
  }
  cv_.notify_one();
  return true;
}

void ThreadPool::shutdown() {
  {
    std::lock_guard lock(mu_);
    if (stopping_) return;
    stopping_ = true;
    tasks_.clear();
  }
  cv_.notify_all();
  for (std::thread& t : threads_) t.join();
}

void ThreadPool::set_limit(size_t limit) {
  {
    std::lock_guard lock(mu_);
    limit_ = limit;
  }
  cv_.notify_all();
}

size_t ThreadPool::running() const {
  std::lock_guard lock(mu_);
  return running_;
}
size_t ThreadPool::queued() const {
  std::lock_guard lock(mu_);
  return tasks_.size();
}

void ThreadPool::work() {
  for (;;) {
    std::function<void()> task;
    {
      std::unique_lock lock(mu_);
      // The predicate handles both spurious wakeups and a notify sent before
      // this thread started waiting.
      cv_.wait(lock, [this] { return stopping_ || (!tasks_.empty() && running_ < limit_); });
      if (stopping_) return;  // shutdown() already dropped the queue
      task = std::move(tasks_.front());
      tasks_.pop_front();
      ++running_;
    }
    task();  // never run a task while holding the lock
    {
      std::lock_guard lock(mu_);
      --running_;
    }
    cv_.notify_one();  // a queued task may have been waiting for this slot
  }
}

}  // namespace oo
