Libraries copied into the repository, both MIT licensed.

- `nlohmann/json.hpp`: nlohmann/json v3.12.0, unchanged.
- `httplib/`: cpp-httplib v0.28.0, split into a header and one source file the
  way its own `split.py` does it. As a single header, every file that included
  it recompiled the whole library, which made builds several times slower.
