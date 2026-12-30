// Prints a log segment as text: offset, size, checksum result, and the record.
// It only reads, so it is safe on a copy of a damaged log.
#include <iostream>

#include "file_util.h"
#include "wal.h"

int main(int argc, char** argv) {
  if (argc != 2) {
    std::cerr << "usage: wal_dump <data folder>/wal-<number>.log\n";
    return 2;
  }
  try {
    const std::string bytes = oo::read_file(argv[1]);
    const std::string_view all = bytes;
    oo::Record r;
    for (size_t pos = 0, size = 0; pos < all.size(); pos += size) {
      const auto result = oo::decode_record(all.substr(pos), r, size);
      if (result != oo::Decoded::Ok) {
        std::cout << "offset " << pos << ": "
                  << (result == oo::Decoded::Incomplete     ? "incomplete record"
                      : result == oo::Decoded::NewerVersion ? "record from a newer version"
                                                            : "damaged record")
                  << ", " << all.size() - pos << " bytes left\n";
        return 1;
      }
      std::cout << "offset " << pos << "  " << size << " bytes  crc ok  #" << r.seq << "  "
                << r.type << "  " << r.job_id << "  " << r.data << "\n";
    }
  } catch (const std::exception& e) {
    std::cerr << e.what() << "\n";
    return 2;
  }
}
