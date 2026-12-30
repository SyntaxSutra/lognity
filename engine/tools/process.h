#pragma once
#include <arpa/inet.h>
#include <fcntl.h>
#include <signal.h>
#include <sys/prctl.h>
#include <sys/socket.h>
#include <sys/un.h>
#include <sys/wait.h>
#include <unistd.h>

#include <chrono>
#include <cstdio>
#include <random>
#include <stdexcept>
#include <string>
#include <thread>
#include <vector>

#include "httplib.h"
#include "nlohmann/json.hpp"

namespace oo {

using Env = std::vector<std::pair<std::string, std::string>>;

// Starts a program with extra environment variables. Output goes to log_path.
inline pid_t spawn(const std::string& program, const Env& extra, const std::string& log_path) {
  // Build everything before fork(): the child of a threaded process may only
  // call async-signal-safe functions.
  std::vector<std::string> storage;
  for (char** e = environ; *e; ++e) storage.emplace_back(*e);
  for (const auto& [k, v] : extra) storage.push_back(k + "=" + v);
  std::vector<char*> envp;
  for (auto& s : storage) envp.push_back(s.data());
  envp.push_back(nullptr);
  char* argv[] = {const_cast<char*>(program.c_str()), nullptr};

  const pid_t pid = ::fork();
  if (pid < 0) throw std::runtime_error("fork failed");
  if (pid == 0) {
    ::prctl(PR_SET_PDEATHSIG, SIGKILL);  // do not outlive the test
    const int fd = ::open(log_path.c_str(), O_WRONLY | O_CREAT | O_APPEND, 0644);
    if (fd >= 0) {
      ::dup2(fd, 1);
      ::dup2(fd, 2);
    }
    ::execve(argv[0], argv, envp.data());
    ::_exit(127);
  }
  return pid;
}

// A port that nothing uses and that no other test picks while this program runs.
// Below 32768, because Linux hands out higher ones to outgoing connections.
inline int reserve_port() {
  std::random_device random;
  for (int attempt = 0; attempt < 1000; ++attempt) {
    const int port = 10'000 + static_cast<int>(random() % 22'000);
    // The claim is a socket name in memory. It disappears with this process.
    sockaddr_un claim{};
    claim.sun_family = AF_UNIX;
    const int length = std::snprintf(claim.sun_path + 1, sizeof claim.sun_path - 1, "lognity-port-%d", port);
    const int holder = ::socket(AF_UNIX, SOCK_STREAM | SOCK_CLOEXEC, 0);
    const bool claimed = holder >= 0 && ::bind(holder, reinterpret_cast<sockaddr*>(&claim),
                                               static_cast<socklen_t>(offsetof(sockaddr_un, sun_path) + 1 + length)) == 0;
    sockaddr_in address{};
    address.sin_family = AF_INET;
    address.sin_addr.s_addr = htonl(INADDR_LOOPBACK);
    address.sin_port = htons(static_cast<uint16_t>(port));
    const int probe = ::socket(AF_INET, SOCK_STREAM | SOCK_CLOEXEC, 0);
    const bool unused =
        claimed && ::bind(probe, reinterpret_cast<sockaddr*>(&address), sizeof address) == 0;
    ::close(probe);
    if (unused) return port;  // `holder` stays open on purpose
    ::close(holder);
  }
  throw std::runtime_error("no free port");
}

// Sends a signal and waits. Returns the raw wait status.
inline int stop_process(pid_t pid, int sig) {
  ::kill(pid, sig);
  int status = 0;
  while (::waitpid(pid, &status, 0) < 0 && errno == EINTR) {
  }
  return status;
}

inline bool wait_healthy(int port, int timeout_ms) {
  const auto end = std::chrono::steady_clock::now() + std::chrono::milliseconds(timeout_ms);
  while (std::chrono::steady_clock::now() < end) {
    httplib::Client c("127.0.0.1", port);
    if (const auto r = c.Get("/healthz"); r && r->status == 200) return true;
    std::this_thread::sleep_for(std::chrono::milliseconds(5));
  }
  return false;
}

inline nlohmann::json get_json(int port, const std::string& path) {
  httplib::Client c("127.0.0.1", port);
  c.set_read_timeout(30);
  const auto r = c.Get(path);
  if (!r || r->status != 200) throw std::runtime_error("GET " + path + " failed");
  return nlohmann::json::parse(r->body);
}

// Calls f(event) for every event after `after` and returns the last number seen.
template <class F>
uint64_t for_each_event(int port, uint64_t after, F f) {
  for (;;) {
    const auto page = get_json(port, "/events?limit=5000&after=" + std::to_string(after));
    if (page["events"].empty()) return after;
    for (const auto& e : page["events"]) {
      f(e);
      after = e["seq"];
    }
  }
}

inline uint64_t unfinished(int port) {
  const auto jobs = get_json(port, "/stats")["jobs"];
  uint64_t n = 0;
  for (const char* state : {"PENDING", "RUNNING", "UNKNOWN", "RECONCILING", "RETRY_WAIT"})
    n += jobs[state].get<uint64_t>();
  return n;
}

}  // namespace oo
