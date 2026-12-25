#include <pthread.h>
#include <signal.h>

#include <cstdio>
#include <random>
#include <thread>

#include "env.h"
#include "locale_warmup.h"
#include "provider.h"

using namespace oo;

int main() {
  warm_up_locale();
  sigset_t signals;
  sigemptyset(&signals);
  sigaddset(&signals, SIGINT);
  sigaddset(&signals, SIGTERM);
  pthread_sigmask(SIG_BLOCK, &signals, nullptr);

  try {
    Provider::Options o;
    o.idempotent = env_int("PROVIDER_IDEMPOTENCY", 1, 0, 1) == 1;
    o.lookup = env_int("PROVIDER_LOOKUP", 1, 0, 1) == 1;
    Provider::Behaviour b;
    b.fail_rate = env_int("PROVIDER_FAIL_PERCENT", 0, 0, 100) / 100.0;
    b.delay_rate = env_int("PROVIDER_DELAY_PERCENT", 0, 0, 100) / 100.0;
    b.drop_rate = env_int("PROVIDER_DROP_PERCENT", 0, 0, 100) / 100.0;
    o.delay_ms = static_cast<int>(env_int("PROVIDER_DELAY_MS", 3000, 0, 600'000));
    b.latency_ms = static_cast<int>(env_int("PROVIDER_LATENCY_MS", 0, 0, 600'000));
    o.allow_simulate = env_int("PROVIDER_ALLOW_SIMULATE", 1, 0, 1) == 1;
    o.threads = static_cast<size_t>(env_int("PROVIDER_HTTP_THREADS", 64, 1, 4096));
    o.seed = static_cast<uint64_t>(env_int("PROVIDER_SEED", std::random_device{}(), 0, 1LL << 62));
    Provider provider(env_str("PROVIDER_DATA_DIR", "./data/provider"), o, b);

    const std::string host = env_str("PROVIDER_BIND", "127.0.0.1");
    const int port = static_cast<int>(env_int("PROVIDER_PORT", 7002, 1, 65535));
    if (provider.bind(host, port) < 0) throw std::runtime_error("cannot listen on " + host);
    std::thread server([&] { provider.serve(); });
    std::printf("provider listening on %s:%d idempotency=%s lookup=%s\n", host.c_str(), port,
                o.idempotent ? "on" : "OFF", o.lookup ? "on" : "OFF");
    std::fflush(stdout);

    int sig = 0;
    sigwait(&signals, &sig);
    provider.stop();
    server.join();
    return 0;
  } catch (const std::exception& e) {
    std::fprintf(stderr, "fatal: %s\n", e.what());
    return 1;
  }
}
