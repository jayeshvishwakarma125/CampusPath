#pragma once
#include <limits>
#include <vector>

#include "cp/events.hpp"
#include "cp/graph.hpp"

namespace cp {

enum class CostModel { Time, Distance };

inline double edge_cost(const Edge& e, CostModel m) { return m == CostModel::Time ? e.walk_time_s : e.length_m; }

constexpr double INF = std::numeric_limits<double>::infinity();

struct Stats {
    long nodes_expanded = 0, edges_examined = 0, heap_pushes = 0;
};

struct PathProblem {
    std::vector<std::pair<int, double>> seeds;
    std::vector<std::pair<int, double>> targets;
    const std::vector<char>* usable = nullptr;
    CostModel model = CostModel::Time;
};

struct PathResult {
    bool found = false;
    double cost = INF;
    int start_node = -1, end_node = -1;
    std::vector<int> nodes;
    std::vector<int> edges;
    Stats stats;
};

PathResult dijkstra(const Graph& g, const PathProblem& p, EventLog& log);

PathResult astar(const Graph& g, const PathProblem& p, double goal_x, double goal_z, double v_max, EventLog& log);

void reconstruct_path(const Graph& g, const std::vector<int>& parent_edge, int end_node, PathResult& out);

struct BfsResult { std::vector<int> depth; int visited = 0; int max_depth = 0; Stats stats; };
BfsResult bfs(const Graph& g, int start, const std::vector<char>& usable, int max_hops, EventLog& log);

struct DfsResult { std::vector<int> order; Stats stats; };
DfsResult dfs(const Graph& g, int start, const std::vector<char>& usable, EventLog& log);

struct Components { std::vector<int> label; std::vector<int> sizes; };
Components connected_components(const Graph& g, const std::vector<char>& usable, EventLog& log);

}
