// Undirected weighted graph with linked-list adjacency.
// Each node owns a singly linked list of AdjCell; every undirected edge appears in both endpoint lists.
// Memory: O(V + E). Adding an edge: O(1) (tail append keeps insertion order deterministic).
// Iterating a node's neighbours: O(degree). Copying is disabled; the destructor frees all cells.
#pragma once
#include <string>
#include <vector>

namespace cp {

struct Node {
    std::string id;
    double x = 0, z = 0;
    int rc = -1;   // routable component index (k of "rc<k>") from the processed data
    int sc = -1;   // structural component index
};

struct Edge {
    std::string id;
    int from = -1, to = -1;
    double length_m = 0;     // exact Euclidean length between node positions
    double walk_time_s = 0;  // length_m / speed(road_type)
    std::string road_type, road_name;
    bool is_steps = false, snappable = true, default_blocked = false;
    int rank = 0;            // position of id in lexicographic order (deterministic tie-breaks)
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
    int add_edge(const Edge& e);   // links into both endpoint lists
    const AdjCell* adjacency(int node) const { return head_[node]; }
    int degree(int node) const;
    std::size_t node_count() const { return nodes.size(); }
    std::size_t edge_count() const { return edges.size(); }
    std::size_t cell_count() const { return cells_; }
    int other(int edge, int node) const { return edges[edge].from == node ? edges[edge].to : edges[edge].from; }
};

}  // namespace cp
