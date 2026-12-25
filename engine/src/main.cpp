#include <pthread.h>
#include <signal.h>
#include <unistd.h>

#include <chrono>
#include <cstdio>
#include <random>
#include <thread>

#include "engine.h"
#include "env.h"
#include "http_server.h"
#include "locale_warmup.h"
#include "provider_client.h"

using namespace oo;

int main() {
  warm_up_locale();
  // Block these before any thread exists, so that only sigwait() below sees them.
  sigset_t signals;
  sigemptyset(&signals);
  sigaddset(&signals, SIGINT);
  sigaddset(&signals, SIGTERM);
  pthread_sigmask(SIG_BLOCK, &signals, nullptr);

  // After a failed write, memory is ahead of the disk. The only state we can
  // trust is the log, so exit at once and let recovery rebuild from it.
  const auto fatal = [](const std::string& why) {
    std::fprintf(stderr, "fatal: %s\n", why.c_str());
    ::_exit(1);
  };

  try {
    SystemClock clock;
    Faults faults;
    Histogram provider_calls;
    JobStore::Options so;
    so.max_failures = static_cast<int>(env_int("LOGNITY_MAX_FAILURES", 10, 1, 1'000'000));
    so.backoff_base_ms = env_int("LOGNITY_BACKOFF_BASE_MS", 500, 1, 3'600'000);
    so.backoff_cap_ms = env_int("LOGNITY_BACKOFF_CAP_MS", 30'000, 1, 86'400'000);
    so.snapshot_every = static_cast<uint64_t>(env_int("LOGNITY_SNAPSHOT_EVERY", 10'000, 0, 1LL << 40));
    so.workers = static_cast<int>(env_int("LOGNITY_WORKERS", 16, 1, 1024));
    so.group_commit = env_int("LOGNITY_GROUP_COMMIT", 1, 0, 1) == 1;
    so.settle_ms = env_int("LOGNITY_SETTLE_MS", 0, 0, 600'000);
    so.jitter_seed = std::random_device{}();
    so.faults = &faults;
    JobStore store(env_str("LOGNITY_DATA_DIR", "./data/engine"), clock, so);
    const auto& r = store.recovery();
    std::printf("recovered: snapshot=%llu replayed=%llu interrupted=%llu truncated_bytes=%llu in %.1f ms\n",
                (unsigned long long)r.snapshot_seq, (unsigned long long)r.replayed_records,
                (unsigned long long)r.interrupted_jobs, (unsigned long long)r.truncated_bytes,
                r.took_ms);

    const ProviderClient provider(
        env_str("PROVIDER_HOST", "127.0.0.1"),
        static_cast<int>(env_int("PROVIDER_PORT", 7002, 1, 65535)),
        static_cast<int>(env_int("PROVIDER_TIMEOUT_MS", 2000, 1, 600'000)));
    const auto timed_call = [&](const Job& j) {
#ifdef LOGNITY_TEST_NEVER_ASK
      // Only in the program lognity-engine-unsafe, which the crash test must catch:
      // it claims "not paid" after a crash instead of asking the provider.
      if (j.state == JobState::Reconciling)
        return PaymentResult{PaymentResult::Kind::NotFound, "", "did not ask"};
#endif
      const auto t0 = std::chrono::steady_clock::now();
      auto result = provider.call(j);
      provider_calls.observe_ms(
          std::chrono::duration<double, std::milli>(std::chrono::steady_clock::now() - t0).count());
      return result;
    };
    Engine engine(store, clock, timed_call, fatal, &faults);

    EngineHttp::Options ho;
    ho.demo_mode = env_int("LOGNITY_DEMO", 0, 0, 1) == 1;
    ho.threads = static_cast<size_t>(env_int("LOGNITY_HTTP_THREADS", 64, 1, 4096));
    ho.min_free_bytes =
        static_cast<uint64_t>(env_int("LOGNITY_MIN_FREE_MB", 100, 0, 1 << 30)) << 20;
    EngineHttp http(engine, store, clock, ho, fatal, &provider_calls);
    const std::string host = env_str("LOGNITY_HOST", "127.0.0.1");
    const int port = http.bind(host, static_cast<int>(env_int("LOGNITY_PORT", 7001, 1, 65535)));
    if (port < 0) throw std::runtime_error("cannot listen on " + host);

    engine.start();
    std::thread server([&] { http.serve(); });
    std::printf("engine listening on %s:%d demo=%d\n", host.c_str(), port, ho.demo_mode);
    std::fflush(stdout);

    int sig = 0;
    sigwait(&signals, &sig);
    std::printf("shutting down\n");
    http.stop();  // no new jobs
    server.join();
    engine.stop();  // running payments finish and are logged
    return 0;
  } catch (const std::exception& e) {
    std::fprintf(stderr, "fatal: %s\n", e.what());
    return 1;
  }
}
