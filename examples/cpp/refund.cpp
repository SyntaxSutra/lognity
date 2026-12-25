// Sends one refund twice, as if somebody clicked twice, and waits for the result.
//
//   Windows:       g++ -std=c++11 refund.cpp -o refund -lwininet
//   Linux, macOS:  g++ -std=c++11 refund.cpp -o refund -lcurl
//
// Then set LOGNITY_KEY to a key from Connect and run it.
#include <cstdlib>
#include <iostream>

#include "lognity.hpp"  // web/public/sdk/lognity.hpp, or download it from Connect

int main(int argc, char** argv) {
  const char* key = std::getenv("LOGNITY_KEY");
  const char* url = std::getenv("LOGNITY_URL");
  if (!key) {
    std::cerr << "Set LOGNITY_KEY first. You get a key on Connect in Lognity.\n";
    return 1;
  }
  const std::string order = argc > 1 ? argv[1] : "ORD-1042";

  try {
    const lognity::Client client(url ? url : "http://localhost:8080", key);

    lognity::NewJob refund;
    refund.type = "refund";
    refund.order_id = order;
    refund.amount_minor = 49900;  // 499.00

    // The key comes from the order, so every try names the same refund.
    const lognity::Job first = client.create("refund-" + order, refund);
    const lognity::Job second = client.create("refund-" + order, refund);
    std::cout << "first click:  " << first.id << "\n"
              << "second click: " << second.id << (first.id == second.id ? "  (the same refund)\n" : "  (a second refund!)\n");

    const lognity::Job end = client.wait(first.id);
    std::cout << "status:       " << end.status << "\n";
    return first.id == second.id && end.status == "done" ? 0 : 1;
  } catch (const lognity::Error& e) {
    std::cerr << "Lognity said no (" << e.code << "): " << e.what() << "\n" << e.next << "\n";
  } catch (const std::exception& e) {
    std::cerr << e.what() << "\n";
  }
  return 1;
}
