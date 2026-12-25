#pragma once
#include <sys/socket.h>

#include <string>

#include "httplib.h"
#include "nlohmann/json.hpp"

namespace oo {

inline void send_json(httplib::Response& res, int status, const nlohmann::json& body) {
  res.status = status;
  res.set_content(body.dump(-1, ' ', false, nlohmann::json::error_handler_t::replace),
                  "application/json");
}

inline void send_error(httplib::Response& res, int status, const std::string& message) {
  send_json(res, status, {{"error", message}});
}

// The key ends up in the log and in an HTTP header, so allow only plain
// printable characters.
inline bool valid_key(const std::string& key) {
  if (key.empty() || key.size() > 200) return false;
  for (unsigned char c : key)
    if (c <= 0x20 || c >= 0x7F) return false;
  return true;
}

inline void configure_server(httplib::Server& s, size_t threads) {
  s.new_task_queue = [threads] { return new httplib::ThreadPool(threads); };
  s.set_tcp_nodelay(true);
  s.set_payload_max_length(64 * 1024);
  s.set_keep_alive_max_count(1'000'000);
  // httplib's default is SO_REUSEPORT, which would let two engines share a port
  // without any error.
  s.set_socket_options([](socket_t sock) {
    int yes = 1;
    ::setsockopt(sock, SOL_SOCKET, SO_REUSEADDR, &yes, sizeof yes);
  });
}

}  // namespace oo
