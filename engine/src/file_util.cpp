#include "file_util.h"

#include <fcntl.h>
#include <sys/file.h>
#include <sys/stat.h>
#include <unistd.h>

#include <cerrno>
#include <filesystem>
#include <stdexcept>
#include <system_error>

namespace oo {
namespace {
[[noreturn]] void fail(const std::string& what) {
  throw std::system_error(errno, std::generic_category(), what);
}

struct Fd {
  int fd;
  ~Fd() {
    if (fd >= 0) ::close(fd);
  }
};
}  // namespace

void write_all(int fd, std::string_view bytes) {
  while (!bytes.empty()) {
    const ssize_t n = ::write(fd, bytes.data(), bytes.size());
    if (n < 0) {
      if (errno == EINTR) continue;
      fail("write");
    }
    bytes.remove_prefix(static_cast<size_t>(n));
  }
}

void fsync_fd(int fd) {
  // Do not retry a failed fsync. Linux may drop the dirty pages after reporting
  // the error once, so a second call can "succeed" without the data on disk.
  if (::fsync(fd) != 0) fail("fsync");
}

void fsync_dir(const std::string& dir) {
  Fd d{::open(dir.c_str(), O_RDONLY | O_DIRECTORY | O_CLOEXEC)};
  if (d.fd < 0) fail("open directory " + dir);
  fsync_fd(d.fd);
}

void make_dirs(const std::string& dir) { std::filesystem::create_directories(dir); }

bool file_exists(const std::string& path) { return std::filesystem::exists(path); }

std::string read_file(const std::string& path) {
  Fd f{::open(path.c_str(), O_RDONLY | O_CLOEXEC)};
  if (f.fd < 0) fail("open " + path);
  struct stat st {};
  if (::fstat(f.fd, &st) != 0) fail("fstat " + path);
  std::string out;
  out.reserve(static_cast<size_t>(st.st_size));
  char buf[1 << 16];
  for (;;) {
    const ssize_t n = ::read(f.fd, buf, sizeof buf);
    if (n < 0) {
      if (errno == EINTR) continue;
      fail("read " + path);
    }
    if (n == 0) return out;
    out.append(buf, static_cast<size_t>(n));
  }
}

void atomic_write_file(const std::string& dir, const std::string& name, std::string_view bytes) {
  const std::string tmp = dir + "/" + name + ".tmp";
  {
    Fd f{::open(tmp.c_str(), O_WRONLY | O_CREAT | O_TRUNC | O_CLOEXEC, 0644)};
    if (f.fd < 0) fail("open " + tmp);
    write_all(f.fd, bytes);
    fsync_fd(f.fd);  // contents must be on disk before the name points at them
  }
  if (::rename(tmp.c_str(), (dir + "/" + name).c_str()) != 0) fail("rename " + tmp);
  fsync_dir(dir);  // the rename itself lives in the folder
}

DirLock::DirLock(const std::string& dir) {
  const std::string path = dir + "/LOCK";
  fd_ = ::open(path.c_str(), O_RDWR | O_CREAT | O_CLOEXEC, 0644);
  if (fd_ < 0) fail("open " + path);
  if (::flock(fd_, LOCK_EX | LOCK_NB) != 0) {
    ::close(fd_);
    throw std::runtime_error("another process is already using " + dir);
  }
}

DirLock::~DirLock() {
  if (fd_ >= 0) ::close(fd_);
}

}  // namespace oo
