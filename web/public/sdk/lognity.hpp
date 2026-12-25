// Lognity for C++11 or newer. One file. Use it on your server only: an API key
// must never be inside a program that you give to other people.
//
//   Windows:       g++ -std=c++11 refund.cpp -o refund -lwininet   (nothing to install)
//   Linux, macOS:  g++ -std=c++11 refund.cpp -o refund -lcurl      (needs libcurl's headers)
#pragma once
#include <algorithm>
#include <cctype>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <ctime>
#include <stdexcept>
#include <string>
#ifdef _WIN32
#ifndef NOMINMAX
#define NOMINMAX
#endif
#include <windows.h>
#include <wininet.h>
#ifdef _MSC_VER
#pragma comment(lib, "wininet")
#endif
#else
#include <curl/curl.h>
#include <unistd.h>
#endif

namespace lognity {

// Lognity said no. `code` is fixed, such as "key_reused". `next` says what to do.
struct Error : std::runtime_error {
  int http;  // 0: no answer
  std::string code, next;
  Error(int http_, const std::string& code_, const std::string& text, const std::string& next_)
      : std::runtime_error(text), http(http_), code(code_), next(next_) {}
};

struct NewJob {
  std::string type;      // refund, payment, order or message
  std::string order_id;  // your own number for the order
  long long amount_minor = 0;  // in paise, cents ...: 49900 is 499.00. 0: this job has no amount
  std::string currency = "INR";
  std::string note;  // a few words, or the text of a message
  std::string payment_reference;  // the original payment at your payment company, if it needs one
  long long amount_cents = 0;  // the older name of amount_minor. Set only one of them
};

struct Job {
  std::string id;
  std::string status;  // waiting, processing, done, needs_attention, cancelled
  std::string json;    // the whole answer
  bool finished() const { return status != "waiting" && status != "processing"; }
};

namespace detail {

// Reads a text field of an answer. Quotes inside other fields are written as \",
// so text that a customer typed can never look like a field.
inline std::string field(const std::string& json, const std::string& name) {
  const std::string start = "\"" + name + "\":\"";
  std::string out;
  const size_t at = json.find(start);
  if (at == std::string::npos) return out;
  for (size_t i = at + start.size(); i < json.size() && json[i] != '"'; ++i) {
    if (json[i] == '\\' && i + 1 < json.size()) ++i;
    out += json[i];
  }
  return out;
}

inline std::string quote(const std::string& text) {
  std::string out = "\"";
  for (const char c : text) {
    if (c == '"' || c == '\\') {
      out += '\\';
      out += c;
    } else if (static_cast<unsigned char>(c) < 0x20) {
      char code[8];
      std::snprintf(code, sizeof code, "\\u%04x", static_cast<unsigned>(c));
      out += code;
    } else {
      out += c;
    }
  }
  return out + "\"";
}

// Letters, digits, - and _ only: these go into the address and the headers.
inline void check(const std::string& text, const char* what) {
  if (text.empty()) throw std::invalid_argument(std::string(what) + " is missing");
  for (const char c : text)
    if (!std::isalnum(static_cast<unsigned char>(c)) && c != '-' && c != '_')
      throw std::invalid_argument(std::string(what) + " may have only letters, digits, - and _");
}

inline void pause(int ms) {
#ifdef _WIN32
  Sleep(static_cast<DWORD>(ms));
#else
  usleep(static_cast<useconds_t>(ms) * 1000);
#endif
}

struct Reply {
  int http;  // 0: no answer
  std::string body;
};

#ifdef _WIN32
// Windows has an HTTPS client built in.
struct Handle {
  HINTERNET h;
  explicit Handle(HINTERNET h_) : h(h_) {}
  ~Handle() { if (h) InternetCloseHandle(h); }
  Handle(const Handle&) = delete;
  Handle& operator=(const Handle&) = delete;
};

inline Reply request(const std::string& method, const std::string& url, const std::string& headers,
                     const std::string& body) {
  char host[256] = "", path[2048] = "";
  URL_COMPONENTSA parts;
  std::memset(&parts, 0, sizeof parts);
  parts.dwStructSize = sizeof parts;
  parts.lpszHostName = host;
  parts.dwHostNameLength = sizeof host;
  parts.lpszUrlPath = path;
  parts.dwUrlPathLength = sizeof path;
  if (!InternetCrackUrlA(url.c_str(), 0, 0, &parts)) throw std::invalid_argument("the address of Lognity is wrong");

  const Handle session(InternetOpenA("lognity-cpp", INTERNET_OPEN_TYPE_PRECONFIG, nullptr, nullptr, 0));
  if (!session.h) return Reply{0, ""};
  DWORD limit = 10000;
  InternetSetOptionA(session.h, INTERNET_OPTION_CONNECT_TIMEOUT, &limit, sizeof limit);
  InternetSetOptionA(session.h, INTERNET_OPTION_RECEIVE_TIMEOUT, &limit, sizeof limit);
  const Handle server(InternetConnectA(session.h, host, parts.nPort, nullptr, nullptr, INTERNET_SERVICE_HTTP, 0, 0));
  if (!server.h) return Reply{0, ""};
  DWORD flags = INTERNET_FLAG_RELOAD | INTERNET_FLAG_NO_CACHE_WRITE | INTERNET_FLAG_NO_COOKIES |
                INTERNET_FLAG_NO_AUTO_REDIRECT | INTERNET_FLAG_NO_UI;
  if (parts.nScheme == INTERNET_SCHEME_HTTPS) flags |= INTERNET_FLAG_SECURE;
  const Handle call(HttpOpenRequestA(server.h, method.c_str(), path, nullptr, nullptr, nullptr, flags, 0));
  if (!call.h || !HttpSendRequestA(call.h, headers.c_str(), static_cast<DWORD>(headers.size()),
                                   const_cast<char*>(body.data()), static_cast<DWORD>(body.size())))
    return Reply{0, ""};

  DWORD status = 0, size = sizeof status;
  if (!HttpQueryInfoA(call.h, HTTP_QUERY_STATUS_CODE | HTTP_QUERY_FLAG_NUMBER, &status, &size, nullptr)) return Reply{0, ""};
  Reply reply{static_cast<int>(status), ""};
  char block[4096];
  for (DWORD n = 0;;) {
    if (!InternetReadFile(call.h, block, sizeof block, &n)) return Reply{0, ""};  // cut off half-way
    if (n == 0) return reply;
    reply.body.append(block, n);
  }
}
#else
inline size_t collect(char* data, size_t size, size_t count, void* to) {
  static_cast<std::string*>(to)->append(data, size * count);
  return size * count;
}

inline Reply request(const std::string& method, const std::string& url, const std::string& headers,
                     const std::string& body) {
  static const CURLcode ready = curl_global_init(CURL_GLOBAL_DEFAULT);
  CURL* const curl = ready == CURLE_OK ? curl_easy_init() : nullptr;
  if (!curl) return Reply{0, ""};
  curl_slist* list = nullptr;
  for (size_t from = 0, end; (end = headers.find("\r\n", from)) != std::string::npos; from = end + 2)
    list = curl_slist_append(list, headers.substr(from, end - from).c_str());
  Reply reply{0, ""};
  curl_easy_setopt(curl, CURLOPT_URL, url.c_str());
  curl_easy_setopt(curl, CURLOPT_HTTPHEADER, list);
  curl_easy_setopt(curl, CURLOPT_TIMEOUT, 10L);
  curl_easy_setopt(curl, CURLOPT_NOSIGNAL, 1L);
  curl_easy_setopt(curl, CURLOPT_WRITEFUNCTION, collect);
  curl_easy_setopt(curl, CURLOPT_WRITEDATA, &reply.body);
  if (method == "POST") {
    curl_easy_setopt(curl, CURLOPT_POSTFIELDSIZE, static_cast<long>(body.size()));
    curl_easy_setopt(curl, CURLOPT_POSTFIELDS, body.c_str());
  }
  long status = 0;
  if (curl_easy_perform(curl) == CURLE_OK) curl_easy_getinfo(curl, CURLINFO_RESPONSE_CODE, &status);
  reply.http = static_cast<int>(status);
  curl_slist_free_all(list);
  curl_easy_cleanup(curl);
  return reply;
}
#endif

}  // namespace detail

class Client {
 public:
  Client(const std::string& base_url, const std::string& api_key) : base_(base_url), key_(api_key) {
    detail::check(api_key, "the API key");
    while (!base_.empty() && base_.back() == '/') base_.pop_back();
  }

  // Creates one job. `key` names it: use something from your own database, so
  // that a restart of your program asks with the same key. It is always safe to
  // call this again with the same key and data: you get the same job back.
  Job create(const std::string& key, const NewJob& job) const {
    detail::check(key, "the job's key");
    std::string body = "{\"type\":" + detail::quote(job.type) + ",\"order_id\":" + detail::quote(job.order_id);
    const long long amount = job.amount_minor != 0 ? job.amount_minor : job.amount_cents;
    if (amount != 0)
      body += ",\"amount_minor\":" + std::to_string(amount) + ",\"currency\":" + detail::quote(job.currency);
    if (!job.payment_reference.empty()) body += ",\"payment_reference\":" + detail::quote(job.payment_reference);
    if (!job.note.empty()) body += ",\"note\":" + detail::quote(job.note);
    return call("POST", "/jobs", body + "}", key);
  }
  Job get(const std::string& id) const { return on(id, "GET", ""); }
  Job cancel(const std::string& id) const { return on(id, "POST", "/cancel"); }
  Job retry(const std::string& id) const { return on(id, "POST", "/retry"); }  // only after needs_attention

  // Asks again until the job is finished or the time is up.
  Job wait(const std::string& id, int seconds = 30) const {
    const std::time_t end = std::time(nullptr) + seconds;
    Job job = get(id);
    while (!job.finished() && std::time(nullptr) < end) {
      detail::pause(500);
      job = get(id);
    }
    return job;
  }

 private:
  Job on(const std::string& id, const std::string& method, const std::string& action) const {
    detail::check(id, "the job's ID");
    return call(method, "/jobs/" + id + action, "", "");
  }
  // When no clear answer comes, it sends the same request again. The key makes that safe.
  Job call(const std::string& method, const std::string& path, const std::string& body, const std::string& key) const {
    std::string headers = "Authorization: Bearer " + key_ + "\r\n";
    if (!body.empty()) headers += "Content-Type: application/json\r\n";
    if (!key.empty()) headers += "Idempotency-Key: " + key + "\r\n";
    for (int attempt = 1;; ++attempt) {
      const detail::Reply r = detail::request(method, base_ + "/v1" + path, headers, body);
      if (r.http >= 200 && r.http < 300) return Job{detail::field(r.body, "id"), detail::field(r.body, "status"), r.body};
      const bool again = r.http == 0 || r.http == 429 || r.http == 502 || r.http == 503 || r.http == 504;
      if (!again || attempt == 6) {
        if (r.http == 0) throw Error(0, "no_answer", "Lognity did not answer", "Check the address and that Lognity is running.");
        throw Error(r.http, detail::field(r.body, "code"), detail::field(r.body, "error"), detail::field(r.body, "next"));
      }
      detail::pause(std::min(8000, 250 << attempt));
    }
  }
  std::string base_, key_;
};

}  // namespace lognity
