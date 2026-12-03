cmake_minimum_required(VERSION 3.20)
project(campuspath_engine CXX)

set(CMAKE_CXX_STANDARD 17)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(CMAKE_CXX_EXTENSIONS OFF)
if(NOT CMAKE_BUILD_TYPE)
  set(CMAKE_BUILD_TYPE Release)
endif()

add_compile_options(-Wall -Wextra -Wpedantic)

add_library(cp_core STATIC
  src/graph.cpp src/trie.cpp src/text.cpp
  src/dijkstra.cpp src/astar.cpp src/path.cpp src/bfs.cpp src/dfs.cpp src/components.cpp
  src/snap.cpp src/dataset.cpp src/router.cpp src/search.cpp src/protocol.cpp)
target_include_directories(cp_core PUBLIC include third_party)

add_executable(campuspath_engine src/main.cpp)
target_link_libraries(campuspath_engine PRIVATE cp_core)
# static runtime: the executable runs without the MSYS2 bin directory on PATH
target_link_options(campuspath_engine PRIVATE -static)

enable_testing()
add_executable(engine_tests tests/engine_tests.cpp)
target_link_libraries(engine_tests PRIVATE cp_core)
target_link_options(engine_tests PRIVATE -static)
add_test(NAME engine_unit_tests COMMAND engine_tests)
add_test(NAME engine_real_data COMMAND engine_tests --real-data ${CMAKE_SOURCE_DIR}/../data/processed)
