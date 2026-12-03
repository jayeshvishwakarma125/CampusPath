// Breadth-first search with the custom linked-list Queue. Counts hops (unweighted): used for reachability
// and hop-limited exploration, NOT for shortest walking distance. O(V + E).
#include "cp/algorithms.hpp"
#include "cp/queue.hpp"

namespace cp {

BfsResult bfs(const Graph& g, int start, const std::vector<char>& usable, int max_hops, EventLog& log) {
    BfsResult r;
    r.depth.assign(g.node_count(), -1);
    Queue<int> q;
    r.depth[start] = 0;
    q.push(start);
    log.level(0);
    log.push(start, 0);
    int current_level = 0;
    while (!q.empty()) {
        const int u = q.pop();
        log.pop(u, r.depth[u]);
        if (r.depth[u] > current_level) { current_level = r.depth[u]; log.level(current_level); }
        ++r.visited;
        ++r.stats.nodes_expanded;
        if (r.depth[u] > r.max_depth) r.max_depth = r.depth[u];
        if (max_hops >= 0 && r.depth[u] >= max_hops) continue;
        for (const AdjCell* c = g.adjacency(u); c; c = c->next) {
            if (!usable[c->edge]) continue;
            ++r.stats.edges_examined;
            log.examine(c->edge, u, c->neighbor);
            if (r.depth[c->neighbor] >= 0) continue;
            r.depth[c->neighbor] = r.depth[u] + 1;
            q.push(c->neighbor);
            ++r.stats.heap_pushes;
            log.push(c->neighbor, r.depth[c->neighbor]);
        }
    }
    return r;
}

}  // namespace cp
