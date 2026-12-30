Libraries copied into the repository, both MIT licensed.

- `nlohmann/json.hpp`: nlohmann/json v3.12.0, unchanged.
- `httplib/`: cpp-httplib v0.73.0 (commit ed77289), split into a header and one source file the
  way its own `split.py` does it. As a single header, every file that included
  it recompiled the whole library, which made builds several times slower.

Dependabot does not watch these. Look at the
[security notes of cpp-httplib](https://github.com/yhirose/cpp-httplib/security/advisories) now and
then. To update it, take `httplib.h` of a release, split it, and run all tests. Read in the new
source what `ClientImpl::send` does: a client that sends a request again by itself, or that says
`Error::Connection` after it has sent something, would make payments unsafe.
