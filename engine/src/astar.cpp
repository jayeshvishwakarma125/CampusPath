// A* search. Heap key f(v) = g(v) + h(v), where h(v) = |v - goal| / v_max for the time model and |v - goal|
// for the distance model. v_max is the LARGEST speed in the speed table, so every edge costs at least
// length / v_max >= |h(u) - h(v)|: the heuristic is admissible and consistent, and the target partial cost
// (straight piece of the end edge) is at least h(endpoint). Same multi-source/multi-target model and the
// same termination rule as Dijkstra (stop when the smallest f cannot beat the best route found).
#include <cmath>

#include "cp/algorithms.hpp"
#include "cp/min_heap.hpp"

namespace cp {

PathResult astar(const Graph& g, const PathProblem& p, double goal_x, double goal_z, double v_max, EventLog& log) {
    const std::size_t n = g.node_count();
    std::vector<double> dist(n, INF), extra(n, INF), h(n, 0.0);
    std::vector<int> parent_edge(n, -1);
    std::vector<char> settled(n, 0);
    const std::vector<char>& usable = *p.usable;
    for (std::size_t i = 0; i < n; ++i) {
        const double d = std::hypot(g.nodes[i].x - goal_x, g.nodes[i].z - goal_z);
        h[i] = p.model == CostModel::Time ? d / v_max : d;
    }
    PathResult r;
    MinHeap heap;
    for (const auto& t : p.targets) if (t.second < extra[t.first]) extra[t.first] = t.second;
    for (const auto& s : p.seeds) {
        if (s.second < dist[s.first]) {
            dist[s.first] = s.second;
            heap.insert(s.second + h[s.first], s.first);
            ++r.stats.heap_pushes;
            log.push(s.first, s.second);
        }
    }
    double best = INF;
    int best_node = -1;
    while (!heap.empty()) {
        const HeapEntry top = heap.extract_min();
        const int u = top.node;
        log.pop(u, top.key - h[u]);   // the entry's g value
        if (settled[u] || top.key > dist[u] + h[u]) continue;   // stale entry
        if (top.key >= best) break;
        settled[u] = 1;
        ++r.stats.nodes_expanded;
        log.settle(u, dist[u]);
        if (extra[u] < INF && dist[u] + extra[u] < best) {
            best = dist[u] + extra[u];
            best_node = u;
            log.reach(u);
        }
        for (const AdjCell* c = g.adjacency(u); c; c = c->next) {
            if (!usable[c->edge]) continue;
            ++r.stats.edges_examined;
            log.examine(c->edge, u, c->neighbor);
            if (settled[c->neighbor]) continue;
            const double nd = dist[u] + edge_cost(g.edges[c->edge], p.model);
            if (nd < dist[c->neighbor]) {
                dist[c->neighbor] = nd;
                parent_edge[c->neighbor] = c->edge;
                log.relax(c->edge, c->neighbor, nd, u);
                heap.insert(nd + h[c->neighbor], c->neighbor);
                ++r.stats.heap_pushes;
                log.push(c->neighbor, nd);
            }
        }
    }
    if (best_node >= 0) {
        r.found = true;
        r.cost = best;
        reconstruct_path(g, parent_edge, best_node, r);
        log.path_event(r.nodes);
    }
    return r;
}

}  // namespace cp
