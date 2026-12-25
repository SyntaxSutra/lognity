#pragma once
#include <locale>

namespace oo {

// libstdc++ fills a shared character table the first time a std::regex is
// built, without a lock (GCC bug 77704). cpp-httplib builds one per reply, on
// many threads. Filling the table first, on one thread, leaves only reads.
inline void warm_up_locale() {
  const auto& chars = std::use_facet<std::ctype<char>>(std::locale());
  for (int c = 0; c < 256; ++c) chars.narrow(static_cast<char>(c), '\0');
}

}  // namespace oo
