// Iterative depth-first search with the custom linked-list Stack (no recursion, safe on large graphs).
// Neighbours are pushed in reverse adjacency order so they are visited in adjacency order. O(V + E).
#include <vector>

#include "cp/algorithms.hpp"
#include "cp/stack.hpp"

namespace cp {

DfsResult dfs(const Graph& g, int start, const std::vector<char>& usable, EventLog& log) {
    DfsResult r;
    std::vector<char> seen(g.node_count(), 0);
    Stack<int> st;
    st.push(start);
    log.push(start, 0);
    while (!st.empty()) {
        const int u = st.pop();
        log.pop(u, static_cast<double>(r.order.size()));
        if (seen[u]) continue;
        seen[u] = 1;
        log.settle(u, static_cast<double>(r.order.size()));
        r.order.push_back(u);
        ++r.stats.nodes_expanded;
        std::vector<const AdjCell*> cells;
        for (const AdjCell* c = g.adjacency(u); c; c = c->next) cells.push_back(c);
        for (auto it = cells.rbegin(); it != cells.rend(); ++it) {
            const AdjCell* c = *it;
            if (!usable[c->edge]) continue;
            ++r.stats.edges_examined;
            log.examine(c->edge, u, c->neighbor);
            if (!seen[c->neighbor]) {
                st.push(c->neighbor);
                ++r.stats.heap_pushes;
                log.push(c->neighbor, static_cast<double>(r.order.size()));
            }
        }
    }
    return r;
}

}  // namespace cp
