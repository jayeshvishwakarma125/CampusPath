#pragma once
#include <string>
#include <vector>

namespace cp {

struct Node {
    std::string id;
    double x = 0, z = 0;
    int rc = -1;
    int sc = -1;
};

struct Edge {
    std::string id;
    int from = -1, to = -1;
    double length_m = 0;
    double walk_time_s = 0;
    std::string road_type, road_name;
    bool is_steps = false, snappable = true, default_blocked = false;
    int rank = 0;
};

struct AdjCell {
    int edge;
    int neighbor;
    AdjCell* next;
};

class Graph {
    std::vector<AdjCell*> head_, tail_;
    std::size_t cells_ = 0;

public:
    std::vector<Node> nodes;
    std::vector<Edge> edges;

    Graph() = default;
    Graph(const Graph&) = delete;
    Graph& operator=(const Graph&) = delete;
    ~Graph();

    int add_node(const Node& n);
    int add_edge(const Edge& e);
    const AdjCell* adjacency(int node) const { return head_[node]; }
    int degree(int node) const;
    std::size_t node_count() const { return nodes.size(); }
    std::size_t edge_count() const { return edges.size(); }
    std::size_t cell_count() const { return cells_; }
    int other(int edge, int node) const { return edges[edge].from == node ? edges[edge].to : edges[edge].from; }
};

}
