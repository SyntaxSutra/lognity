#pragma once
#include <memory>
#include <mutex>
#include <string>
#include <vector>

#include "job.h"

namespace httplib {
class Client;
}

namespace oo {

// Talks to the provider and sorts every outcome into a PaymentResult. Thread safe.
class ProviderClient {
 public:
  ProviderClient(std::string host, int port, int timeout_ms);
  ~ProviderClient();
  PaymentResult pay(const Job& job) const;
  // Asks whether this job's key was paid. Never moves money.
  PaymentResult lookup(const Job& job) const;
  PaymentResult call(const Job& job) const {
    return job.state == JobState::Reconciling ? lookup(job) : pay(job);
  }

 private:
  using Connection = std::unique_ptr<httplib::Client>;
  Connection take() const;
  void give_back(Connection c) const;

  const std::string host_;
  const int port_;
  const int timeout_ms_;
  mutable std::mutex mu_;
  mutable std::vector<Connection> idle_;
};

}  // namespace oo
