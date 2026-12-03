// Graph algorithms. Every function takes an `usable` mask (1 = edge may be traversed) so request-local
// blocking never mutates the graph.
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

// Multi-source / multi-target shortest-path problem (both endpoints of a snapped edge).
struct PathProblem {
    std::vector<std::pair<int, double>> seeds;     // node, initial cost (partial edge to the node)
    std::vector<std::pair<int, double>> targets;   // node, extra cost from the node to the end point
    const std::vector<char>* usable = nullptr;     // per edge
    CostModel model = CostModel::Time;
};

struct PathResult {
    bool found = false;
    double cost = INF;             // best total including seed and target partial costs
    int start_node = -1, end_node = -1;
    std::vector<int> nodes;        // node indices along the path (start_node .. end_node)
    std::vector<int> edges;        // edge indices between consecutive nodes
    Stats stats;
};

// Dijkstra with the custom binary min-heap (lazy deletion). O((V + E) log V).
PathResult dijkstra(const Graph& g, const PathProblem& p, EventLog& log);

// A* with an admissible, consistent heuristic h(v) = |v - goal| / v_max (time) or |v - goal| (distance).
// goal_x/goal_z: end point; v_max: largest walking speed in the speed table.
PathResult astar(const Graph& g, const PathProblem& p, double goal_x, double goal_z, double v_max, EventLog& log);

// Path reconstruction from parent-edge arrays (uses the custom Stack). Fills result.nodes / result.edges.
void reconstruct_path(const Graph& g, const std::vector<int>& parent_edge, int end_node, PathResult& out);

// BFS from `start`: hop distance per node (-1 unreachable); stops expanding beyond max_hops (<0 = no limit).
struct BfsResult { std::vector<int> depth; int visited = 0; int max_depth = 0; Stats stats; };
BfsResult bfs(const Graph& g, int start, const std::vector<char>& usable, int max_hops, EventLog& log);

// Iterative DFS (custom Stack) from `start`: discovery order.
struct DfsResult { std::vector<int> order; Stats stats; };
DfsResult dfs(const Graph& g, int start, const std::vector<char>& usable, EventLog& log);

// Connected components over usable edges. Labels are ordered by size descending, ties by the smallest
// node id string (same rule as the preprocessing: label 0 = largest).
struct Components { std::vector<int> label; std::vector<int> sizes; };
Components connected_components(const Graph& g, const std::vector<char>& usable, EventLog& log);

}  // namespace cp
