// Path reconstruction: follow parent edges from the end node back to a seed (parent -1), pushing onto the
// custom Stack, then pop to obtain start -> end order. O(path length).
#include "cp/algorithms.hpp"
#include "cp/stack.hpp"

namespace cp {

void reconstruct_path(const Graph& g, const std::vector<int>& parent_edge, int end_node, PathResult& out) {
    Stack<int> node_stack, edge_stack;
    int v = end_node;
    node_stack.push(v);
    while (parent_edge[v] >= 0) {
        const int e = parent_edge[v];
        edge_stack.push(e);
        v = g.other(e, v);
        node_stack.push(v);
    }
    out.nodes.clear();
    out.edges.clear();
    while (!node_stack.empty()) out.nodes.push_back(node_stack.pop());
    while (!edge_stack.empty()) out.edges.push_back(edge_stack.pop());
    out.start_node = out.nodes.front();
    out.end_node = out.nodes.back();
}

}  // namespace cp
