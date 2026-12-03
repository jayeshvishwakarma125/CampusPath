// campuspath_engine
//   --data DIR      processed data directory (default: data/processed)
//   --serve         JSON Lines server on stdin/stdout (one request per line, flushed response per line)
//   --bench N       N seeded random rc0 node pairs: Dijkstra vs A* (time model), averaged over 3 repeats
#include <chrono>
#include <cmath>
#include <cstdio>
#include <iostream>
#include <random>
#include <string>
#include <vector>

#ifdef _WIN32
#include <fcntl.h>
#include <io.h>
#endif

#include "cp/algorithms.hpp"
#include "cp/dataset.hpp"
#include "cp/protocol.hpp"
#include "nlohmann/json.hpp"

using namespace cp;

static int run_bench(const Dataset& ds, int pairs) {
    std::vector<int> main_nodes;
    for (std::size_t i = 0; i < ds.graph.nodes.size(); ++i)
        if (ds.graph.nodes[i].rc == 0) main_nodes.push_back(static_cast<int>(i));
    std::mt19937 rng(20261203u);
    std::uniform_int_distribution<std::size_t> pick(0, main_nodes.size() - 1);
    std::vector<char> usable(ds.graph.edges.size(), 1);
    for (std::size_t i = 0; i < usable.size(); ++i) usable[i] = ds.graph.edges[i].default_blocked ? 0 : 1;
    const int repeats = 3;
    double t_dij = 0, t_ast = 0, exp_dij = 0, exp_ast = 0;
    int equal = 0;
    double max_rel_diff = 0;
    for (int k = 0; k < pairs; ++k) {
        const int a = main_nodes[pick(rng)], b = main_nodes[pick(rng)];
        PathProblem p;
        p.seeds = {{a, 0.0}};
        p.targets = {{b, 0.0}};
        p.usable = &usable;
        PathResult rd, ra;
        for (int r = 0; r < repeats; ++r) {
            EventLog quiet;
            auto t0 = std::chrono::steady_clock::now();
            rd = dijkstra(ds.graph, p, quiet);
            auto t1 = std::chrono::steady_clock::now();
            ra = astar(ds.graph, p, ds.graph.nodes[b].x, ds.graph.nodes[b].z, ds.speeds.max_mps, quiet);
            auto t2 = std::chrono::steady_clock::now();
            t_dij += std::chrono::duration<double, std::micro>(t1 - t0).count();
            t_ast += std::chrono::duration<double, std::micro>(t2 - t1).count();
        }
        exp_dij += rd.stats.nodes_expanded;
        exp_ast += ra.stats.nodes_expanded;
        const double rel = std::fabs(rd.cost - ra.cost) / std::max(1.0, rd.cost);
        max_rel_diff = std::max(max_rel_diff, rel);
        if (rel <= 1e-9) ++equal;
    }
    nlohmann::json out = {
        {"pairs", pairs}, {"repeats", repeats}, {"seed", 20261203}, {"cost_model", "time"},
        {"dijkstra", {{"avg_runtime_us", t_dij / (pairs * repeats)}, {"avg_nodes_expanded", exp_dij / pairs}}},
        {"astar", {{"avg_runtime_us", t_ast / (pairs * repeats)}, {"avg_nodes_expanded", exp_ast / pairs}}},
        {"equal_cost_pairs", equal}, {"max_relative_cost_difference", max_rel_diff}};
    std::cout << out.dump(2) << std::endl;
    return equal == pairs ? 0 : 1;
}

int main(int argc, char** argv) {
    std::string data_dir = "data/processed";
    bool serve = false;
    int bench = 0;
    for (int i = 1; i < argc; ++i) {
        const std::string a = argv[i];
        if (a == "--data" && i + 1 < argc) data_dir = argv[++i];
        else if (a == "--serve") serve = true;
        else if (a == "--bench" && i + 1 < argc) bench = std::stoi(argv[++i]);
        else { std::cerr << "usage: campuspath_engine [--data DIR] (--serve | --bench N)\n"; return 2; }
    }
    Dataset ds;
    try {
        ds.load(data_dir);
    } catch (const std::exception& e) {
        std::cerr << "campuspath_engine: failed to load data: " << e.what() << std::endl;
        return 1;
    }
    if (bench > 0) return run_bench(ds, bench);
    if (!serve) { std::cerr << "nothing to do (use --serve or --bench N)\n"; return 2; }
#ifdef _WIN32
    _setmode(_fileno(stdout), _O_BINARY);
    _setmode(_fileno(stdin), _O_BINARY);
#endif
    std::ios::sync_with_stdio(false);
    std::string line;
    while (std::getline(std::cin, line)) {
        if (!line.empty() && line.back() == '\r') line.pop_back();
        if (line.empty()) continue;
        std::cout << handle_line(ds, line) << '\n';
        std::cout.flush();
    }
    return 0;
}
