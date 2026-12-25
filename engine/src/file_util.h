#pragma once
#include <string>
#include <string_view>

namespace oo {

// Thin wrappers over POSIX calls. All throw std::system_error on failure.
void write_all(int fd, std::string_view bytes);  // handles short writes and EINTR
void fsync_fd(int fd);
void fsync_dir(const std::string& dir);
void make_dirs(const std::string& dir);
std::string read_file(const std::string& path);
bool file_exists(const std::string& path);

// Replaces `path` so that a crash leaves either the old file or the new file,
// never a mixture: write temp -> fsync temp -> rename -> fsync folder.
void atomic_write_file(const std::string& dir, const std::string& name, std::string_view bytes);

// Holds an exclusive flock on dir/LOCK, so two processes cannot share one log.
// The kernel drops the lock when the process dies, including on kill -9.
class DirLock {
 public:
  explicit DirLock(const std::string& dir);
  ~DirLock();
  DirLock(const DirLock&) = delete;
  DirLock& operator=(const DirLock&) = delete;

 private:
  int fd_ = -1;
};

}  // namespace oo
