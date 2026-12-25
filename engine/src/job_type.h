#pragma once
#include <string>

#include "nlohmann/json.hpp"

namespace oo {

// What a job does. The engine treats all of them the same: write it down, do it
// once, ask before doing it again. Only the rule about the amount differs.
//
// A job without a type is a refund, as in every log written before types existed.
inline std::string job_type(const nlohmann::json& payload) {
  if (!payload.contains("type")) return "refund";
  return payload["type"].is_string() ? payload["type"].get<std::string>() : "";
}

// Says what is wrong with a new job, or "" if it is fine. Used where requests
// come in, never while replaying a log: an accepted job stays accepted.
inline std::string job_problem(const nlohmann::json& payload) {
  const std::string type = job_type(payload);
  const bool moves_money = type == "refund" || type == "payment";
  if (!moves_money && type != "order" && type != "message")
    return "type must be refund, payment, order or message";
  if (!payload.contains("amount_cents"))
    return moves_money ? "a " + type + " needs amount_cents" : "";
  const auto& amount = payload["amount_cents"];
  if (!amount.is_number_integer() || amount <= 0)
    return "amount_cents must be a whole number above zero";
  return "";
}

}  // namespace oo
