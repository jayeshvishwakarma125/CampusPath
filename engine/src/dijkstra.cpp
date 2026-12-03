// Dijkstra's algorithm on the linked-list graph with the custom binary min-heap.
// Multi-source (both endpoints of the start edge, with partial costs) and multi-target (both endpoints of
// the end edge, with partial costs). Terminates when the smallest key in the heap cannot improve the best
// complete route found so far. Complexity O((V + E) log V) with lazy deletion.
#include "cp/algorithms.hpp"
#include "cp/min_heap.hpp"

namespace cp {

PathResult dijkstra(const Graph& g, const PathProblem& p, EventLog& log) {
    const std::size_t n = g.node_count();
    std::vector<double> dist(n, INF), extra(n, INF);
    std::vector<int> parent_edge(n, -1);
    std::vector<char> settled(n, 0);
    const std::vector<char>& usable = *p.usable;
    PathResult r;
    MinHeap heap;
    for (const auto& t : p.targets) if (t.second < extra[t.first]) extra[t.first] = t.second;
    for (const auto& s : p.seeds) {
        if (s.second < dist[s.first]) {
            dist[s.first] = s.second;
            heap.insert(s.second, s.first);
            ++r.stats.heap_pushes;
            log.push(s.first, s.second);
        }
    }
    double best = INF;
    int best_node = -1;
    while (!heap.empty()) {
        const HeapEntry top = heap.extract_min();
        const int u = top.node;
        log.pop(u, top.key);
        if (settled[u] || top.key > dist[u]) continue;        // stale entry (lazy deletion)
        if (top.key >= best) break;                           // nothing left can beat the best route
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
                heap.insert(nd, c->neighbor);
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
