// Engine unit tests (assert-style, active in Release). Run via ctest, or:
//   engine_tests                     synthetic tests
//   engine_tests --real-data DIR     load data/processed and cross-check counts, components and snapping
#include <algorithm>
#include <cmath>
#include <fstream>
#include <iostream>
#include <random>
#include <string>
#include <vector>

#include "cp/algorithms.hpp"
#include "cp/dataset.hpp"
#include "cp/hash_table.hpp"
#include "cp/min_heap.hpp"
#include "cp/protocol.hpp"
#include "cp/queue.hpp"
#include "cp/router.hpp"
#include "cp/search.hpp"
#include "cp/stack.hpp"
#include "cp/text.hpp"
#include "cp/trie.hpp"
#include "nlohmann/json.hpp"

using namespace cp;

static int g_checks = 0, g_failures = 0;
#define CHECK(cond)                                                                              \
    do {                                                                                         \
        ++g_checks;                                                                              \
        if (!(cond)) { ++g_failures; std::cerr << "FAIL " << __FILE__ << ":" << __LINE__ << "  " #cond "\n"; } \
    } while (0)
#define CHECK_NEAR(a, b, tol) CHECK(std::fabs((a) - (b)) <= (tol))

// ------------------------------------------------------------------ data structures
static void test_queue_stack() {
    Queue<int> q;
    for (int i = 0; i < 5; ++i) q.push(i);
    CHECK(q.size() == 5 && q.front() == 0);
    for (int i = 0; i < 5; ++i) CHECK(q.pop() == i);
    CHECK(q.empty());
    bool threw = false;
    try { q.pop(); } catch (const std::out_of_range&) { threw = true; }
    CHECK(threw);
    Stack<int> s;
    for (int i = 0; i < 5; ++i) s.push(i);
    CHECK(s.top() == 4);
    for (int i = 4; i >= 0; --i) CHECK(s.pop() == i);
    CHECK(s.empty());
}

static void test_heap() {
    std::mt19937 rng(1);
    std::uniform_real_distribution<double> U(0, 1000);
    MinHeap h;
    std::vector<double> keys;
    for (int i = 0; i < 2000; ++i) { double k = U(rng); keys.push_back(k); h.insert(k, i); }
    CHECK(h.is_valid_heap());
    std::sort(keys.begin(), keys.end());
    bool sorted = true;
    for (double k : keys) if (h.extract_min().key != k) sorted = false;
    CHECK(sorted && h.empty());
    std::vector<std::pair<double, int>> items;
    for (int i = 0; i < 500; ++i) items.push_back({U(rng), i});
    h.heapify(items);
    CHECK(h.is_valid_heap() && h.size() == 500);
    MinHeap t;   // ties keep insertion order
    t.insert(1.0, 7); t.insert(1.0, 8); t.insert(0.5, 9);
    CHECK(t.extract_min().node == 9 && t.extract_min().node == 7 && t.extract_min().node == 8);
}

static void test_hash_trie_text() {
    HashTable<int> h(2);
    for (int i = 0; i < 1000; ++i) h.put("k" + std::to_string(i), i);
    CHECK(h.size() == 1000 && h.bucket_count() > 1000 * 4 / 3);
    CHECK(*h.find("k777") == 777 && !h.find("nope"));
    h.put("k777", 1);
    CHECK(*h.find("k777") == 1 && h.size() == 1000);
    CHECK(h.erase("k5") && !h.contains("k5") && h.size() == 999);
    Trie t;
    t.insert("lecture hall complex", 1); t.insert("lecture hall 7", 2); t.insert("library", 3); t.insert("lab", 4);
    auto v = t.with_prefix("lecture hall");
    std::sort(v.begin(), v.end());
    CHECK((v == std::vector<int>{1, 2}));
    CHECK(t.with_prefix("li").size() == 1 && t.with_prefix("x").empty() && t.with_prefix("").size() == 4);
    CHECK(t.contains_key("lab") && !t.contains_key("la"));
    CHECK(normalize("Dept. of Computer Science & Engg, IIT Kanpur") == "computer science engg");
    CHECK(normalize("The Hall of Residence 5") == "hall residence 5");
    CHECK(normalize("  ") == "");
}

// ------------------------------------------------------------------ graph algorithms
static void build_random(Graph& g, std::mt19937& rng, int n, int m, bool geometric) {
    std::uniform_real_distribution<double> P(0, 500), L(1, 100);
    const double speeds[] = {1.3, 0.55, 1.15};
    for (int i = 0; i < n; ++i) { Node nd; nd.id = "n" + std::to_string(i); nd.x = P(rng); nd.z = P(rng); g.add_node(nd); }
    std::uniform_int_distribution<int> pick(0, n - 1), sp(0, 2);
    for (int k = 0; k < m; ++k) {
        int a = pick(rng), b = pick(rng);
        if (a == b) continue;
        Edge e;
        e.id = "e" + std::to_string(k);
        e.from = a; e.to = b;
        e.length_m = geometric ? std::hypot(g.nodes[a].x - g.nodes[b].x, g.nodes[a].z - g.nodes[b].z) : L(rng);
        e.walk_time_s = e.length_m / speeds[sp(rng)];
        g.add_edge(e);
    }
}

static std::vector<double> bellman_ford(const Graph& g, int s, CostModel m) {
    std::vector<double> d(g.node_count(), INF);
    d[s] = 0;
    for (std::size_t it = 0; it < g.node_count(); ++it) {
        bool changed = false;
        for (const Edge& e : g.edges) {
            const double c = edge_cost(e, m);
            if (d[e.from] + c < d[e.to]) { d[e.to] = d[e.from] + c; changed = true; }
            if (d[e.to] + c < d[e.from]) { d[e.from] = d[e.to] + c; changed = true; }
        }
        if (!changed) break;
    }
    return d;
}

static void test_dijkstra_vs_bellman_ford_and_astar() {
    std::mt19937 rng(42);
    int compared = 0, astar_equal = 0, admissible_violations = 0, checked = 0;
    for (int trial = 0; trial < 200; ++trial) {
        Graph g;
        std::uniform_int_distribution<int> N(2, 40);
        const int n = N(rng);
        build_random(g, rng, n, n * 2, trial % 2 == 1);
        std::vector<char> usable(g.edge_count(), 1);
        std::uniform_int_distribution<int> pick(0, n - 1);
        const int s = pick(rng), t = pick(rng);
        for (CostModel m : {CostModel::Time, CostModel::Distance}) {
            const auto bf = bellman_ford(g, s, m);
            PathProblem p;
            p.seeds = {{s, 0.0}}; p.targets = {{t, 0.0}}; p.usable = &usable; p.model = m;
            EventLog log;
            const PathResult d = dijkstra(g, p, log);
            CHECK(d.found == std::isfinite(bf[t]));
            if (d.found) {
                CHECK_NEAR(d.cost, bf[t], 1e-9 * std::max(1.0, bf[t]));
                double sum = 0;
                for (int e : d.edges) sum += edge_cost(g.edges[e], m);
                CHECK_NEAR(sum, d.cost, 1e-9 * std::max(1.0, d.cost));
                CHECK(d.nodes.front() == s && d.nodes.back() == t);
            }
            ++compared;
            if (trial % 2 == 1) {   // geometric graphs: A* must be exact with an admissible heuristic
                const PathResult a = astar(g, p, g.nodes[t].x, g.nodes[t].z, 1.3, log);
                CHECK(a.found == d.found);
                if (a.found && std::fabs(a.cost - d.cost) <= 1e-9 * std::max(1.0, d.cost)) ++astar_equal;
                if (!a.found && !d.found) ++astar_equal;
                const auto to_t = bellman_ford(g, t, m);
                for (int v = 0; v < n; ++v) {
                    if (!std::isfinite(to_t[v])) continue;
                    const double dist = std::hypot(g.nodes[v].x - g.nodes[t].x, g.nodes[v].z - g.nodes[t].z);
                    const double h = m == CostModel::Time ? dist / 1.3 : dist;
                    ++checked;
                    if (h > to_t[v] + 1e-9) ++admissible_violations;
                }
            }
        }
    }
    CHECK(compared == 400);
    CHECK(astar_equal == 200);
    CHECK(admissible_violations == 0 && checked > 0);
    std::cout << "  dijkstra vs bellman-ford: " << compared << " cases; astar equal: " << astar_equal
              << "; heuristic checks: " << checked << " (violations " << admissible_violations << ")\n";
}

static void test_bfs_dfs_components() {
    Graph g;   // 0-1-2-3 chain, 4-5 pair, blocked edge 3-4 links the parts
    for (int i = 0; i < 6; ++i) { Node n; n.id = "n" + std::to_string(i); g.add_node(n); }
    auto add = [&](int a, int b) { Edge e; e.id = "e" + std::to_string(a) + std::to_string(b); e.from = a; e.to = b; e.length_m = 1; e.walk_time_s = 1; return g.add_edge(e); };
    add(0, 1); add(1, 2); add(2, 3); const int bridge = add(3, 4); add(4, 5);
    std::vector<char> all(g.edge_count(), 1), cut = all;
    cut[bridge] = 0;
    EventLog log;
    log.enabled = true;
    const BfsResult b = bfs(g, 0, all, -1, log);
    CHECK(b.depth[5] == 5 && b.visited == 6 && b.max_depth == 5);
    const BfsResult b2 = bfs(g, 0, all, 2, log);
    CHECK(b2.depth[2] == 2 && b2.depth[3] == -1 && b2.visited == 3);
    const DfsResult d = dfs(g, 0, cut, log);
    CHECK(d.order.size() == 4 && d.order.front() == 0);
    const Components c1 = connected_components(g, all, log);
    CHECK(c1.sizes.size() == 1 && c1.sizes[0] == 6);
    const Components c2 = connected_components(g, cut, log);
    CHECK(c2.sizes.size() == 2 && c2.sizes[0] == 4 && c2.sizes[1] == 2);
    CHECK(c2.label[0] == 0 && c2.label[5] == 1);
    EventLog capped;
    capped.enabled = true;
    capped.max_events = 3;
    bfs(g, 0, all, -1, capped);
    CHECK(capped.events.size() == 3 && capped.truncated);
}

// ------------------------------------------------------------------ router on a synthetic dataset
static void finalize_synthetic(Dataset& ds) {
    ds.speeds = Speeds{1.3, 0.55, 1.15, 1.3, 1.3};
    std::vector<char> m(ds.graph.edge_count());
    for (std::size_t i = 0; i < m.size(); ++i) m[i] = ds.graph.edges[i].default_blocked ? 0 : 1;
    EventLog quiet;
    const Components c = connected_components(ds.graph, m, quiet);
    for (std::size_t i = 0; i < ds.graph.node_count(); ++i) ds.graph.nodes[i].rc = c.label[i];
    ds.finalize();
}

static int node(Dataset& ds, const std::string& id, double x, double z) {
    Node n; n.id = id; n.x = x; n.z = z;
    return ds.graph.add_node(n);
}
static void edge(Dataset& ds, const std::string& id, int a, int b, const std::string& type, bool blocked = false) {
    Edge e; e.id = id; e.from = a; e.to = b; e.road_type = type; e.is_steps = type == "steps";
    e.snappable = type != "corridor"; e.default_blocked = blocked;
    e.length_m = std::hypot(ds.graph.nodes[b].x - ds.graph.nodes[a].x, ds.graph.nodes[b].z - ds.graph.nodes[a].z);
    e.walk_time_s = e.length_m / (type == "steps" ? 0.55 : type == "corridor" ? 1.15 : 1.3);
    ds.graph.add_edge(e);
}

static RouteRequest points(double fx, double fz, double tx, double tz) {
    RouteRequest rq;
    rq.from.x = fx; rq.from.z = fz; rq.to.x = tx; rq.to.z = tz;
    return rq;
}

static void test_router_same_edge_and_errors() {
    Dataset ds;
    // ring: long steps edge A-B (200 m) and a fast footway detour A-D-C-B (220 m); separate pair E-F; path G-H-I
    const int A = node(ds, "n_0_0", 0, 0), B = node(ds, "n_2000_0", 200, 0), C = node(ds, "n_2000_100", 200, 10),
              D = node(ds, "n_0_100", 0, 10), E = node(ds, "n_5000_5000", 500, 500), F = node(ds, "n_6000_5000", 600, 500),
              G = node(ds, "n_0_9000", 0, 900), H = node(ds, "n_1000_9000", 100, 900), I = node(ds, "n_2000_9000", 200, 900),
              J = node(ds, "n_3000_9000", 300, 900);
    edge(ds, "e_0_0", A, B, "steps"); edge(ds, "e_1_0", B, C, "footway"); edge(ds, "e_2_0", C, D, "footway");
    edge(ds, "e_3_0", D, A, "footway"); edge(ds, "e_4_0", E, F, "footway");
    edge(ds, "e_5_0", G, H, "footway"); edge(ds, "e_5_1", H, I, "footway"); edge(ds, "e_5_2", I, J, "footway");
    finalize_synthetic(ds);
    Router router(ds);
    RouteResult r;
    RouteError err;
    EventLog log;

    // direct same-edge travel, both directions
    for (int dir = 0; dir < 2; ++dir) {
        RouteRequest rq = dir == 0 ? points(20, -3, 40, -3) : points(40, -3, 20, -3);
        CHECK(router.route(rq, r, err, log));
        CHECK(r.same_edge_direct && r.nodes.empty() && r.segments.size() == 1);
        CHECK_NEAR(r.network_m, 20.0, 1e-9);
        CHECK_NEAR(r.network_s, 20.0 / 0.55, 1e-9);
        CHECK_NEAR(r.segments[0].t_start, dir == 0 ? 0.1 : 0.2, 1e-12);
        CHECK_NEAR(r.segments[0].t_end, dir == 0 ? 0.2 : 0.1, 1e-12);
        CHECK_NEAR(r.access_m, 6.0, 1e-9);
    }
    // the slow steps edge loses to the footway detour (leave via A, come back via B)
    for (int dir = 0; dir < 2; ++dir) {
        RouteRequest rq = dir == 0 ? points(5, -2, 195, -2) : points(195, -2, 5, -2);
        CHECK(router.route(rq, r, err, log));
        const double expected = 2 * 5 / 0.55 + 220 / 1.3;
        CHECK(!r.same_edge_direct);
        CHECK_NEAR(r.network_s, expected, 1e-9);
        CHECK(r.network_s < 190 / 0.55);
        CHECK(r.nodes.size() == 4);
        CHECK(r.segments.front().edge == 0 && r.segments.back().edge == 0);
        CHECK((dir == 0 ? r.nodes.front() == A : r.nodes.front() == B));
        bool steps_inside = false;
        for (std::size_t i = 1; i + 1 < r.segments.size(); ++i) if (r.segments[i].edge == 0) steps_inside = true;
        CHECK(!steps_inside);
        // distance model: the direct steps edge is shorter, so it wins there
        rq.model = CostModel::Distance;
        CHECK(router.route(rq, r, err, log));
        CHECK(r.same_edge_direct);
        CHECK_NEAR(r.network_m, 190.0, 1e-9);
    }
    // A* returns the same costs
    {
        RouteRequest rq = points(5, -2, 195, -2);
        rq.astar = true;
        CHECK(router.route(rq, r, err, log));
        CHECK_NEAR(r.network_s, 2 * 5 / 0.55 + 220 / 1.3, 1e-9);
    }
    // blocked same edge: points re-snap to other edges, route avoids the steps edge
    {
        RouteRequest rq = points(20, 3, 40, 3);
        rq.blocked_edge_ids = {"e_0_0"};
        CHECK(router.route(rq, r, err, log));
        bool uses = false;
        for (const Segment& s : r.segments) if (s.edge == 0) uses = true;
        CHECK(!uses);
        CHECK(r.from.edge != 0 && r.to.edge != 0);
    }
    // t = 0 and t = 1 (points exactly on nodes)
    {
        CHECK(router.route(points(0, 0, 200, 10), r, err, log));
        CHECK_NEAR(r.access_m, 0.0, 1e-12);
        CHECK_NEAR(r.network_s, 10 / 1.3 + 200 / 1.3, 1e-9);
        CHECK(r.from.t == 0.0 || r.from.t == 1.0);
    }
    // unreachable across routable components; never connected
    CHECK(!router.route(points(10, -1, 550, 501), r, err, log));
    CHECK(err.code == "UNREACHABLE");
    // blocking the only connection between the two snapped edges -> NO_ROUTE_AFTER_BLOCKING
    // (both snapped edges stay usable, so neither point re-snaps)
    {
        RouteRequest rq = points(10, 901, 290, 901);
        CHECK(router.route(rq, r, err, log));
        rq.blocked_edge_ids = {"e_5_1"};
        CHECK(!router.route(rq, r, err, log));
        CHECK(err.code == "NO_ROUTE_AFTER_BLOCKING");
        rq.blocked_edge_ids = {"e_404_0"};
        CHECK(!router.route(rq, r, err, log));
        CHECK(err.code == "UNKNOWN_EDGE");
    }
    // events are truncated at max_events and only name real nodes/edges
    {
        EventLog tl;
        tl.enabled = true;
        tl.max_events = 5;
        CHECK(router.route(points(5, -2, 195, -2), r, err, tl));
        CHECK(tl.events.size() == 5 && tl.truncated);
    }
}

// ------------------------------------------------------------------ real data
static int real_data(const std::string& dir) {
    Dataset ds;
    ds.load(dir);
    std::ifstream f(dir + "/graph_statistics.json");
    const nlohmann::json st = nlohmann::json::parse(f);
    CHECK(ds.graph.node_count() == st["counts"]["nodes"].get<std::size_t>());
    CHECK(ds.graph.edge_count() == st["counts"]["edges"].get<std::size_t>());
    CHECK(ds.locations.size() == st["counts"]["locations"].get<std::size_t>());
    std::vector<char> m(ds.graph.edge_count());
    for (std::size_t i = 0; i < m.size(); ++i) m[i] = ds.graph.edges[i].default_blocked ? 0 : 1;
    EventLog quiet;
    const Components c = connected_components(ds.graph, m, quiet);
    CHECK(c.sizes.size() == st["routable_components"]["count"].get<std::size_t>());
    CHECK(c.sizes[0] == st["routable_components"]["rows"][0]["node_count"].get<int>());
    bool labels_equal = true;
    for (std::size_t i = 0; i < ds.graph.node_count(); ++i) if (c.label[i] != ds.graph.nodes[i].rc) labels_equal = false;
    CHECK(labels_equal);
    std::vector<char> all(ds.graph.edge_count(), 1);
    const Components s = connected_components(ds.graph, all, quiet);
    CHECK(s.sizes.size() == st["structural_components"]["count"].get<std::size_t>());
    std::mt19937 rng(5);
    std::uniform_real_distribution<double> U(-1800, 1800);
    int mismatches = 0;
    for (int i = 0; i < 300; ++i) {
        const double x = U(rng), z = U(rng);
        const SnapHit a = ds.snap_index.snap(x, z, nullptr), b = ds.snap_index.snap_brute_force(x, z, nullptr);
        if (a.found != b.found || a.edge != b.edge || std::fabs(a.distance - b.distance) > 1e-12) ++mismatches;
    }
    CHECK(mismatches == 0);
    // every stored location snap agrees with the engine's own snap of its query point
    int snap_disagree = 0;
    for (const Location& L : ds.locations) {
        if (!L.has_snap) continue;
        const SnapHit h = ds.snap_index.snap(L.query_x, L.query_z, nullptr);
        if (!h.found || h.edge != L.snap_edge || std::fabs(h.distance - L.snap_distance) > 1e-3) ++snap_disagree;
    }
    CHECK(snap_disagree == 0);
    const auto hits = search_locations(ds, "lecture hall", 5);
    CHECK(!hits.empty());
    const std::string resp = handle_line(ds, R"({"id":1,"op":"route","params":{"from":{"location_id":"loc_place_0"},"to":{"location_id":"loc_place_1"},"algorithm":"dijkstra","cost_model":"time"}})");
    CHECK(resp.find("\"id\":1") != std::string::npos);
    std::cout << "  real data: nodes " << ds.graph.node_count() << ", edges " << ds.graph.edge_count() << ", locations "
              << ds.locations.size() << ", routable components " << c.sizes.size() << ", snap mismatches " << mismatches
              << ", location snap disagreements " << snap_disagree << "\n";
    return 0;
}

int main(int argc, char** argv) {
    try {
        if (argc == 3 && std::string(argv[1]) == "--real-data") {
            real_data(argv[2]);
        } else {
            test_queue_stack();
            test_heap();
            test_hash_trie_text();
            test_dijkstra_vs_bellman_ford_and_astar();
            test_bfs_dfs_components();
            test_router_same_edge_and_errors();
        }
    } catch (const std::exception& e) {
        std::cerr << "EXCEPTION: " << e.what() << "\n";
        return 2;
    }
    std::cout << g_checks << " checks, " << g_failures << " failures\n";
    return g_failures == 0 ? 0 : 1;
}
