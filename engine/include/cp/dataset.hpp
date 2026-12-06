#pragma once
#include <array>
#include <string>
#include <utility>
#include <vector>

#include "cp/graph.hpp"
#include "cp/hash_table.hpp"
#include "cp/snap.hpp"
#include "cp/trie.hpp"

namespace cp {

struct Speeds {
    double default_mps = 0, steps_mps = 0, corridor_mps = 0, access_mps = 0, max_mps = 0;
    double for_type(const std::string& t) const {
        return t == "steps" ? steps_mps : t == "corridor" ? corridor_mps : default_mps;
    }
};

struct Location {
    std::string id, name, name_norm, kind, category, status;
    double ax = 0, az = 0;
    bool has_snap = false;
    int snap_edge = -1;
    double snap_t = 0, snap_px = 0, snap_pz = 0, snap_distance = 0;
    double query_x = 0, query_z = 0;
    std::vector<std::string> aliases;
};

class Dataset {
public:
    Graph graph;
    Speeds speeds;
    std::vector<Location> locations;
    std::vector<std::array<double, 4>> noentry;
    std::vector<std::pair<std::string, std::string>> synonyms;
    HashTable<int> node_index, edge_index, location_index;
    HashTable<std::vector<int>> exact_keys;
    Trie name_trie;
    Trie word_trie;
    SnapIndex snap_index;

    Dataset() = default;
    Dataset(const Dataset&) = delete;
    Dataset& operator=(const Dataset&) = delete;

    void load(const std::string& processed_dir);
    void finalize();
    std::string component_label(int rc) const { return "rc" + std::to_string(rc); }
};

}
