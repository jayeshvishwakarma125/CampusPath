#include "cp/graph.hpp"

#include <stdexcept>

namespace cp {

Graph::~Graph() {
    for (AdjCell* c : head_) {
        while (c) { AdjCell* n = c->next; delete c; c = n; }
    }
}

int Graph::add_node(const Node& n) {
    nodes.push_back(n);
    head_.push_back(nullptr);
    tail_.push_back(nullptr);
    return static_cast<int>(nodes.size()) - 1;
}

int Graph::add_edge(const Edge& e) {
    const int n = static_cast<int>(nodes.size());
    if (e.from < 0 || e.to < 0 || e.from >= n || e.to >= n) throw std::out_of_range("edge endpoint out of range");
    edges.push_back(e);
    const int idx = static_cast<int>(edges.size()) - 1;
    auto link = [&](int at, int neighbour) {
        AdjCell* c = new AdjCell{idx, neighbour, nullptr};
        if (tail_[at]) tail_[at]->next = c; else head_[at] = c;
        tail_[at] = c;
        ++cells_;
    };
    link(e.from, e.to);
    link(e.to, e.from);
    return idx;
}

int Graph::degree(int node) const {
    int d = 0;
    for (const AdjCell* c = head_[node]; c; c = c->next) ++d;
    return d;
}

}  // namespace cp
