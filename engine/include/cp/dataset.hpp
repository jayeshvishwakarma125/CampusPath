// In-memory campus dataset: graph, locations, speed table, no-entry lines, id lookups, snap and search indices.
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
    double query_x = 0, query_z = 0;          // point the primary snap was taken from (anchor or entrance)
    std::vector<std::string> aliases;         // display texts
};

class Dataset {
public:
    Graph graph;
    Speeds speeds;
    std::vector<Location> locations;
    std::vector<std::array<double, 4>> noentry;
    std::vector<std::pair<std::string, std::string>> synonyms;   // normalised query -> replacement
    HashTable<int> node_index, edge_index, location_index;
    HashTable<std::vector<int>> exact_keys;   // normalised name or alias -> location indices
    Trie name_trie;                           // full normalised names and aliases
    Trie word_trie;                           // every word-start suffix of names and aliases
    SnapIndex snap_index;

    Dataset() = default;
    Dataset(const Dataset&) = delete;
    Dataset& operator=(const Dataset&) = delete;

    // Loads data/processed files; throws std::runtime_error with a clear message on any inconsistency.
    void load(const std::string& processed_dir);
    // Builds lookups and indices after graph/locations are filled (also used by tests with synthetic data).
    void finalize();
    std::string component_label(int rc) const { return "rc" + std::to_string(rc); }
};

}  // namespace cp
