# Oldest CMake we support. FetchContent_MakeAvailable needs 3.14.
cmake_minimum_required(VERSION 3.16)
project(lognity CXX)

# Real C++17, without falling back to an older standard or using GNU extras.
set(CMAKE_CXX_STANDARD 17)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(CMAKE_CXX_EXTENSIONS OFF)

# Optimised with debug info unless the caller picks something else.
if(NOT CMAKE_BUILD_TYPE)
  set(CMAKE_BUILD_TYPE RelWithDebInfo)
endif()

# cmake -DSANITIZE=address (memory errors) or -DSANITIZE=thread (data races).
# Both the compiler and the linker need the flag, for every target.
set(SANITIZE "" CACHE STRING "address or thread")
if(SANITIZE)
  add_compile_options(-fsanitize=${SANITIZE} -fno-omit-frame-pointer -O1)
  add_link_options(-fsanitize=${SANITIZE})
endif()

# Finds the system's thread library; std::thread needs it.
find_package(Threads REQUIRED)

# Libraries copied into the repo. httplib is compiled once here. SYSTEM hides warnings from code
# that is not ours.
add_library(third_party STATIC engine/third_party/httplib/httplib.cc)
target_include_directories(third_party SYSTEM PUBLIC engine/third_party engine/third_party/httplib)
target_link_libraries(third_party PUBLIC Threads::Threads)
# MSG_NOSIGNAL: writing to a connection that the other side closed is an error, not the end of
# the program.
target_compile_definitions(third_party PUBLIC CPPHTTPLIB_LISTEN_BACKLOG=1024
  CPPHTTPLIB_SEND_FLAGS=MSG_NOSIGNAL)

# Everything except main(), so that tests can link the same code.
add_library(lognity_core STATIC
  engine/src/file_util.cpp
  engine/src/faults.cpp
  engine/src/metrics.cpp
  engine/src/wal.cpp
  engine/src/scheduler.cpp
  engine/src/thread_pool.cpp
  engine/src/job_store.cpp
  engine/src/engine.cpp
  engine/src/provider_client.cpp
  engine/src/http_server.cpp)
target_include_directories(lognity_core PUBLIC engine/src)
target_link_libraries(lognity_core PUBLIC third_party Threads::Threads)
target_compile_options(lognity_core PUBLIC -Wall -Wextra)

add_library(provider_core STATIC provider/provider.cpp)
target_include_directories(provider_core PUBLIC provider)
target_link_libraries(provider_core PUBLIC lognity_core)

add_executable(lognity-engine engine/src/main.cpp)
target_link_libraries(lognity-engine PRIVATE lognity_core)
add_executable(lognity-provider provider/main.cpp)
target_link_libraries(lognity-provider PRIVATE provider_core)

# Off in the Docker build, which only needs the two servers.
option(BUILD_TESTING "Build tests and tools" ON)
if(BUILD_TESTING)
  # The engine with one protection missing. Never shipped; the crash test must catch it.
  add_executable(lognity-engine-unsafe engine/src/main.cpp)
  target_compile_definitions(lognity-engine-unsafe PRIVATE LOGNITY_TEST_NEVER_ASK)
  target_link_libraries(lognity-engine-unsafe PRIVATE lognity_core)

  add_executable(crash_test engine/tools/crash_test.cpp)
  target_link_libraries(crash_test PRIVATE lognity_core)
  add_executable(fault_test engine/tools/fault_test.cpp)
  target_link_libraries(fault_test PRIVATE lognity_core)
  add_executable(wal_dump engine/tools/wal_dump.cpp)
  target_link_libraries(wal_dump PRIVATE lognity_core)
  add_executable(load_test engine/tools/load_test.cpp)
  target_link_libraries(load_test PRIVATE lognity_core)
  # Runs the engine's own code with a simulated disk, clock and thread order. The linker sends
  # these calls to the simulation, so nothing in the engine has to know about it.
  add_executable(sim_test engine/tools/sim_test.cpp)
  target_link_libraries(sim_test PRIVATE lognity_core)
  foreach(name open close write fsync rename truncate pthread_mutex_lock
          _ZNSt18condition_variable4waitERSt11unique_lockISt5mutexE)
    target_link_options(sim_test PRIVATE "LINKER:--wrap=${name}")
  endforeach()

  # Use an installed GoogleTest if there is one, otherwise download it.
  find_package(GTest QUIET)
  if(NOT GTest_FOUND)
    include(FetchContent)
    FetchContent_Declare(googletest
      URL https://github.com/google/googletest/archive/refs/tags/v1.17.0.tar.gz)
    FetchContent_MakeAvailable(googletest)
  endif()

  # Lets `ctest` list and run each TEST() on its own.
  enable_testing()
  include(GoogleTest)
  add_executable(engine_tests
    engine/tests/wal_test.cpp
    engine/tests/engine_test.cpp
    engine/tests/integration_test.cpp)
  target_link_libraries(engine_tests PRIVATE lognity_core provider_core GTest::gtest_main)
  gtest_discover_tests(engine_tests DISCOVERY_TIMEOUT 60)

  # One crash at each exact fault point, with the real programs.
  add_test(NAME fault_points COMMAND fault_test
    --engine $<TARGET_FILE:lognity-engine> --provider $<TARGET_FILE:lognity-provider>)

  # Short crash runs against the real programs. The second one turns
  # idempotency off and passes only if the checker catches the double payments.
  # Sanitized programs start slowly, so they get fewer kills and longer lives.
  if(SANITIZE)
    set(CRASH_ARGS --kills 80 --cells 2 --min-life-ms 50 --max-life-ms 800)
  else()
    set(CRASH_ARGS --kills 200 --cells 2)
  endif()
  add_test(NAME crash_smoke COMMAND crash_test ${CRASH_ARGS}
    --engine $<TARGET_FILE:lognity-engine> --provider $<TARGET_FILE:lognity-provider>)
  add_test(NAME crash_smoke_detects_double_payment COMMAND crash_test ${CRASH_ARGS}
    --no-idempotency --expect-duplicates
    --engine $<TARGET_FILE:lognity-engine> --provider $<TARGET_FILE:lognity-provider>)

  # Now the provider ignores repeated keys, so asking first is the only protection.
  # It must be enough by itself, and the same test must fail in an engine that
  # does not ask.
  set(ASK_ARGS ${CRASH_ARGS} --lookup-only --settle-ms 150
    --provider $<TARGET_FILE:lognity-provider>)
  add_test(NAME crash_smoke_asking_first_is_enough COMMAND crash_test ${ASK_ARGS}
    --engine $<TARGET_FILE:lognity-engine>)
  add_test(NAME crash_smoke_detects_engine_that_never_asks COMMAND crash_test ${ASK_ARGS}
    --expect-duplicates --engine $<TARGET_FILE:lognity-engine-unsafe>)
  set_tests_properties(crash_smoke crash_smoke_detects_double_payment
    crash_smoke_asking_first_is_enough crash_smoke_detects_engine_that_never_asks
    PROPERTIES RUN_SERIAL TRUE)

  # The same questions in a simulated world, where a power cut loses and damages data. Every
  # seed runs twice and must do exactly the same. Then one protection at a time is switched
  # off, and the test must notice.
  if(SANITIZE)
    set(SIM_SEEDS 30)
  else()
    set(SIM_SEEDS 500)
  endif()
  add_test(NAME sim COMMAND sim_test --seeds ${SIM_SEEDS} --twice)
  set_tests_properties(sim PROPERTIES RUN_SERIAL TRUE)
  foreach(sabotage no-fsync no-folder-sync never-ask)
    add_test(NAME sim_detects_${sabotage}
      COMMAND sim_test --seeds 40 --sabotage ${sabotage} --expect-failure)
  endforeach()
endif()
