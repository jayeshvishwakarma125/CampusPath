// Connected components by repeated iterative DFS (custom Stack). O(V + E).
// Labels are renumbered so that 0 is the largest component; ties go to the component whose smallest
// node id (as a string) is smaller, matching the preprocessing's sc/rc numbering.
#include <algorithm>
#include <string>

#include "cp/algorithms.hpp"
#include "cp/stack.hpp"

namespace cp {

Components connected_components(const Graph& g, const std::vector<char>& usable, EventLog& log) {
    const int n = static_cast<int>(g.node_count());
    std::vector<int> raw(n, -1);
    std::vector<int> sizes;
    std::vector<std::string> min_id;
    for (int s = 0; s < n; ++s) {
        if (raw[s] >= 0) continue;
        const int k = static_cast<int>(sizes.size());
        sizes.push_back(0);
        min_id.push_back(g.nodes[s].id);
        Stack<int> st;
        st.push(s);
        raw[s] = k;
        while (!st.empty()) {
            const int u = st.pop();
            ++sizes[k];
            if (g.nodes[u].id < min_id[k]) min_id[k] = g.nodes[u].id;
            for (const AdjCell* c = g.adjacency(u); c; c = c->next) {
                if (usable[c->edge] && raw[c->neighbor] < 0) {
                    raw[c->neighbor] = k;
                    st.push(c->neighbor);
                }
            }
        }
    }
    std::vector<int> order(sizes.size());
    for (std::size_t i = 0; i < order.size(); ++i) order[i] = static_cast<int>(i);
    std::sort(order.begin(), order.end(), [&](int a, int b) {
        return sizes[a] != sizes[b] ? sizes[a] > sizes[b] : min_id[a] < min_id[b];
    });
    std::vector<int> rename(sizes.size());
    Components out;
    out.sizes.resize(sizes.size());
    for (std::size_t r = 0; r < order.size(); ++r) {
        rename[order[r]] = static_cast<int>(r);
        out.sizes[r] = sizes[order[r]];
    }
    out.label.resize(n);
    for (int i = 0; i < n; ++i) {
        out.label[i] = rename[raw[i]];
        log.comp(out.label[i], i);
    }
    return out;
}

}  // namespace cp
