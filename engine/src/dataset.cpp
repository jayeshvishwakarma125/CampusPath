#include "cp/dataset.hpp"

#include <algorithm>
#include <cmath>
#include <fstream>
#include <map>
#include <stdexcept>

#include "cp/text.hpp"
#include "nlohmann/json.hpp"

namespace cp {

using json = nlohmann::json;

namespace {
json read_json(const std::string& path) {
    std::ifstream f(path, std::ios::binary);
    if (!f) throw std::runtime_error("cannot open " + path);
    return json::parse(f);
}
int comp_index(const std::string& id) { return std::stoi(id.substr(2)); }   // "rc12" -> 12
}  // namespace

void Dataset::load(const std::string& dir) {
    const json nodes = read_json(dir + "/nodes.json");
    const json edges = read_json(dir + "/edges.json");
    const json locs = read_json(dir + "/locations.json");
    const json blocked = read_json(dir + "/default_blocked_edges.json");
    const json stats = read_json(dir + "/graph_statistics.json");

    const json& sp = stats.at("speeds_mps");
    speeds.default_mps = sp.at("default").get<double>();
    speeds.steps_mps = sp.at("steps").get<double>();
    speeds.corridor_mps = sp.at("corridor").get<double>();
    speeds.access_mps = stats.at("access_walk_speed_mps").get<double>();
    speeds.max_mps = stats.at("max_walk_speed_mps").get<double>();
    const double table_max = std::max({speeds.default_mps, speeds.steps_mps, speeds.corridor_mps});
    if (std::fabs(table_max - speeds.max_mps) > 1e-12)
        throw std::runtime_error("max_walk_speed_mps does not equal the maximum of the speed table");

    for (const json& n : nodes.at("nodes")) {
        Node nd;
        nd.id = n.at("id").get<std::string>();
        nd.x = n.at("x").get<double>();
        nd.z = n.at("z").get<double>();
        nd.rc = comp_index(n.at("routable_component_id").get<std::string>());
        nd.sc = comp_index(n.at("structural_component_id").get<std::string>());
        graph.add_node(nd);
        node_index.put(nd.id, static_cast<int>(graph.nodes.size()) - 1);
    }
    double observed_max = 0;
    for (const json& e : edges.at("edges")) {
        Edge ed;
        ed.id = e.at("id").get<std::string>();
        const int* a = node_index.find(e.at("from").get<std::string>());
        const int* b = node_index.find(e.at("to").get<std::string>());
        if (!a || !b) throw std::runtime_error("edge " + ed.id + " references an unknown node");
        ed.from = *a;
        ed.to = *b;
        ed.road_type = e.at("road_type").get<std::string>();
        ed.road_name = e.at("road_name").is_null() ? "" : e.at("road_name").get<std::string>();
        ed.is_steps = e.at("is_steps").get<bool>();
        ed.snappable = e.at("snappable").get<bool>();
        ed.default_blocked = e.at("default_blocked").get<bool>();
        // exact geometry (the file stores 3-decimal values; the reference computes from coordinates)
        const Node& A = graph.nodes[ed.from];
        const Node& B = graph.nodes[ed.to];
        ed.length_m = std::hypot(B.x - A.x, B.z - A.z);
        ed.walk_time_s = ed.length_m / speeds.for_type(ed.road_type);
        const double file_len = e.at("length_m").get<double>(), file_time = e.at("walk_time_s").get<double>();
        if (std::fabs(file_len - ed.length_m) > 1e-3 || std::fabs(file_time - ed.walk_time_s) > 2e-3)
            throw std::runtime_error("edge " + ed.id + " length/time disagree with coordinates and speed table");
        if (file_time > 0) observed_max = std::max(observed_max, file_len / file_time);
        edge_index.put(ed.id, graph.add_edge(ed));
    }
    // cross-check the table's maximum against the speeds actually used in edges.json
    if (std::fabs(observed_max - speeds.max_mps) > 1e-2 * speeds.max_mps)
        throw std::runtime_error("max(length_m / walk_time_s) over edges (" + std::to_string(observed_max) +
                                 ") does not match max_walk_speed_mps (" + std::to_string(speeds.max_mps) + ")");
    for (const json& r : blocked.at("rules")) {
        if (r.at("type").get<std::string>() != "noentry") continue;
        const auto p = r.at("polyline").get<std::vector<double>>();
        if (p.size() != 4) throw std::runtime_error("no-entry rule is not a single segment");
        noentry.push_back({p[0], p[1], p[2], p[3]});
    }
    for (const auto& kv : locs.at("search_synonyms").items())
        synonyms.emplace_back(normalize(kv.key()), normalize(kv.value().get<std::string>()));
    for (const json& l : locs.at("locations")) {
        Location L;
        L.id = l.at("id").get<std::string>();
        L.name = l.at("name").get<std::string>();
        L.name_norm = l.at("name_normalized").get<std::string>();
        L.kind = l.at("kind").get<std::string>();
        L.category = l.at("category").get<std::string>();
        L.ax = l.at("anchor").at(0).get<double>();
        L.az = l.at("anchor").at(1).get<double>();
        const json& s = l.at("snap");
        L.status = s.at("status").get<std::string>();
        if (!s.at("edge_id").is_null()) {
            const int* e = edge_index.find(s.at("edge_id").get<std::string>());
            if (!e) throw std::runtime_error("location " + L.id + " snaps to an unknown edge");
            L.has_snap = true;
            L.snap_t = s.at("t").get<double>();
            L.snap_px = s.at("point").at(0).get<double>();
            L.snap_pz = s.at("point").at(1).get<double>();
            L.snap_distance = s.at("distance_m").get<double>();
            L.snap_edge = *e;
            L.query_x = L.ax;
            L.query_z = L.az;
            if (s.at("method").get<std::string>() == "entrance_nearest_edge") {
                const json& snaps = l.at("entrance_snaps");
                for (std::size_t i = 0; i < snaps.size(); ++i) {
                    // several entrances can clamp to the same (edge, t); the distance identifies the primary one
                    if (snaps[i].at("edge_id") == s.at("edge_id") && snaps[i].at("t") == s.at("t") &&
                        snaps[i].at("distance_m") == s.at("distance_m")) {
                        L.query_x = l.at("entrances").at(i).at("point").at(0).get<double>();
                        L.query_z = l.at("entrances").at(i).at("point").at(1).get<double>();
                        break;
                    }
                }
            }
        }
        for (const json& a : l.at("aliases")) L.aliases.push_back(a.at("text").get<std::string>());
        locations.push_back(L);
    }
    finalize();
}

void Dataset::finalize() {
    std::vector<std::pair<std::string, int>> order;
    for (std::size_t i = 0; i < graph.edges.size(); ++i) {
        order.emplace_back(graph.edges[i].id, static_cast<int>(i));
        if (!edge_index.contains(graph.edges[i].id)) edge_index.put(graph.edges[i].id, static_cast<int>(i));
    }
    std::sort(order.begin(), order.end());
    for (std::size_t r = 0; r < order.size(); ++r) graph.edges[order[r].second].rank = static_cast<int>(r);
    for (std::size_t i = 0; i < graph.nodes.size(); ++i)
        if (!node_index.contains(graph.nodes[i].id)) node_index.put(graph.nodes[i].id, static_cast<int>(i));

    for (std::size_t i = 0; i < locations.size(); ++i) {
        Location& L = locations[i];
        location_index.put(L.id, static_cast<int>(i));
        std::vector<std::string> keys{L.name_norm};
        for (const std::string& a : L.aliases) keys.push_back(normalize(a));
        for (const std::string& k : keys) {
            if (k.empty()) continue;
            std::vector<int>* v = exact_keys.find(k);
            if (!v) v = &exact_keys.put(k, {});
            if (std::find(v->begin(), v->end(), static_cast<int>(i)) == v->end()) v->push_back(static_cast<int>(i));
            name_trie.insert(k, static_cast<int>(i));
            for (std::size_t p = 0; p < k.size(); ++p)
                if (p == 0 || k[p - 1] == ' ') word_trie.insert(k.substr(p), static_cast<int>(i));
        }
    }
    snap_index.build(graph, noentry);
}

}  // namespace cp
