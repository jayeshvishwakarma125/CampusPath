#include "cp/protocol.hpp"

#include <chrono>
#include <cmath>
#include <stdexcept>

#include "cp/algorithms.hpp"
#include "cp/router.hpp"
#include "cp/search.hpp"
#include "nlohmann/json.hpp"

namespace cp {

using json = nlohmann::json;

namespace {

struct BadRequest : std::runtime_error { using std::runtime_error::runtime_error; };

double r3(double v) { return std::round(v * 1000.0) / 1000.0 + 0.0; }
double r6(double v) { return std::round(v * 1e6) / 1e6 + 0.0; }

const json& require(const json& o, const char* key) {
    if (!o.is_object() || !o.contains(key)) throw BadRequest(std::string("missing field '") + key + "'");
    return o.at(key);
}

EndpointSpec parse_endpoint(const json& j, const char* name) {
    if (!j.is_object()) throw BadRequest(std::string("'") + name + "' must be an object");
    EndpointSpec ep;
    const bool has_loc = j.contains("location_id"), has_pt = j.contains("point");
    if (has_loc == has_pt) throw BadRequest(std::string("'") + name + "' needs exactly one of location_id or point");
    if (has_loc) {
        if (!j.at("location_id").is_string()) throw BadRequest("location_id must be a string");
        ep.is_location = true;
        ep.location_id = j.at("location_id").get<std::string>();
    } else {
        const json& p = j.at("point");
        if (!p.is_array() || p.size() != 2 || !p[0].is_number() || !p[1].is_number())
            throw BadRequest("point must be [x, z]");
        ep.x = p[0].get<double>();
        ep.z = p[1].get<double>();
    }
    return ep;
}

struct TraceOpts { bool enabled = false; std::size_t max_events = 50000; };

RouteRequest parse_route(const json& p, TraceOpts& tr, bool endpoints_required = true) {
    RouteRequest rq;
    if (endpoints_required || p.contains("from")) rq.from = parse_endpoint(require(p, "from"), "from");
    if (endpoints_required || p.contains("to")) rq.to = parse_endpoint(require(p, "to"), "to");
    if (p.contains("algorithm")) {
        const std::string a = p.at("algorithm").get<std::string>();
        rq.astar = a == "astar";
    }
    if (p.contains("cost_model")) {
        const std::string c = p.at("cost_model").get<std::string>();
        if (c != "time" && c != "distance") throw BadRequest("cost_model must be time or distance");
        rq.model = c == "time" ? CostModel::Time : CostModel::Distance;
    }
    if (p.contains("use_default_blocked")) rq.use_default_blocked = p.at("use_default_blocked").get<bool>();
    if (p.contains("blocked_edge_ids")) rq.blocked_edge_ids = p.at("blocked_edge_ids").get<std::vector<std::string>>();
    const json opts = p.contains("options") ? p.at("options") : json::object();
    if (opts.contains("avoid_steps")) rq.avoid_steps = opts.at("avoid_steps").get<bool>();
    if (opts.contains("max_snap_distance_m") && !opts.at("max_snap_distance_m").is_null()) {
        rq.has_max_snap = true;
        rq.max_snap_m = opts.at("max_snap_distance_m").get<double>();
    }
    if (opts.contains("trace")) {
        const json& t = opts.at("trace");
        if (t.contains("enabled")) tr.enabled = t.at("enabled").get<bool>();
        if (t.contains("max_events")) tr.max_events = t.at("max_events").get<std::size_t>();
    }
    return rq;
}

json events_json(const Dataset& ds, const EventLog& log) {
    const Graph& g = ds.graph;
    json out = json::array();
    for (const Event& e : log.events) {
        switch (e.code) {
            case Ev::Push: out.push_back({"push", g.nodes[e.a].id, r3(e.value)}); break;
            case Ev::Pop: out.push_back({"pop", g.nodes[e.a].id, r3(e.value)}); break;
            case Ev::Settle: out.push_back({"settle", g.nodes[e.a].id, r3(e.value)}); break;
            case Ev::Examine: out.push_back({"examine", g.edges[e.a].id, g.nodes[e.b].id, g.nodes[e.c].id}); break;
            case Ev::Relax: out.push_back({"relax", g.edges[e.a].id, g.nodes[e.b].id, r3(e.value), g.nodes[e.c].id}); break;
            case Ev::Reach: out.push_back({"reach", g.nodes[e.a].id}); break;
            case Ev::Level: out.push_back({"level", static_cast<int>(e.value)}); break;
            case Ev::Comp: out.push_back({"comp", ds.component_label(e.a), g.nodes[e.b].id}); break;
            case Ev::Path: {
                json p = json::array();
                for (int n : e.path) p.push_back(g.nodes[n].id);
                out.push_back({"path", p});
                break;
            }
        }
    }
    return out;
}

json endpoint_json(const Dataset& ds, const Snapped& s) {
    return {{"location_id", s.location >= 0 ? json(ds.locations[s.location].id) : json(nullptr)},
            {"query_point", {r3(s.qx), r3(s.qz)}},
            {"edge_id", ds.graph.edges[s.edge].id},
            {"t", r6(s.t)},
            {"snap_point", {r3(s.px), r3(s.pz)}},
            {"access_distance_m", r3(s.distance)}};
}

json route_json(const Dataset& ds, const RouteResult& r, CostModel model) {
    const Graph& g = ds.graph;
    json nodes = json::array(), edges = json::array(), segs = json::array(), geom = json::array();
    geom.push_back({r3(r.from.px), r3(r.from.pz)});
    for (int n : r.nodes) {
        nodes.push_back(g.nodes[n].id);
        geom.push_back({r3(g.nodes[n].x), r3(g.nodes[n].z)});
    }
    geom.push_back({r3(r.to.px), r3(r.to.pz)});
    for (const Segment& s : r.segments) {
        edges.push_back(g.edges[s.edge].id);
        segs.push_back({{"edge_id", g.edges[s.edge].id}, {"t_start", r6(s.t_start)}, {"t_end", r6(s.t_end)},
                        {"length_m", r3(s.length_m)}, {"walk_time_s", r3(s.time_s)}});
    }
    return {{"from", endpoint_json(ds, r.from)}, {"to", endpoint_json(ds, r.to)},
            {"node_ids", nodes}, {"edge_ids", edges}, {"segments", segs}, {"geometry", geom},
            {"network_distance_m", r3(r.network_m)}, {"access_distance_m", r3(r.access_m)},
            {"total_distance_m", r3(r.network_m + r.access_m)},
            {"network_time_s", r3(r.network_s)}, {"access_time_s", r3(r.access_s)},
            {"total_time_s", r3(r.network_s + r.access_s)},
            {"cost_value", r3(model == CostModel::Time ? r.network_s : r.network_m)},
            {"cost_model", model == CostModel::Time ? "time" : "distance"},
            {"time_basis", "reference_walk_speeds_unmeasured"}};
}

long elapsed_us(std::chrono::steady_clock::time_point t0) {
    return static_cast<long>(std::chrono::duration_cast<std::chrono::microseconds>(
        std::chrono::steady_clock::now() - t0).count());
}

json op_route(const Dataset& ds, const json& params) {
    TraceOpts tr;
    const RouteRequest rq = parse_route(params, tr);
    if (params.contains("algorithm")) {
        const std::string a = params.at("algorithm").get<std::string>();
        if (a != "dijkstra" && a != "astar") throw BadRequest("algorithm must be dijkstra or astar");
    }
    EventLog log;
    log.enabled = tr.enabled;
    log.max_events = tr.max_events;
    Router router(ds);
    RouteResult r;
    RouteError err;
    const auto t0 = std::chrono::steady_clock::now();
    const bool ok = router.route(rq, r, err, log);
    const long us = elapsed_us(t0);
    if (!ok) return {{"__error", {{"code", err.code}, {"message", err.message}}}};
    return {{"request_echo", params}, {"route", route_json(ds, r, rq.model)},
            {"stats", {{"algorithm", rq.astar ? "astar" : "dijkstra"}, {"nodes_expanded", r.stats.nodes_expanded},
                       {"edges_examined", r.stats.edges_examined}, {"heap_pushes", r.stats.heap_pushes},
                       {"runtime_us", us}, {"events_truncated", log.truncated}}},
            {"events", tr.enabled ? events_json(ds, log) : json(nullptr)}};
}

json op_search(const Dataset& ds, const json& params) {
    const std::string q = params.contains("q") ? params.at("q").get<std::string>() : "";
    int limit = params.contains("limit") ? params.at("limit").get<int>() : 10;
    limit = std::max(0, std::min(limit, 50));
    json results = json::array();
    for (const SearchHit& h : search_locations(ds, q, limit)) {
        const Location& L = ds.locations[h.location];
        results.push_back({{"location_id", L.id}, {"name", L.name}, {"category", L.category}, {"kind", L.kind},
                           {"match", h.match}});
    }
    return {{"query", q}, {"results", results}};
}

json op_trace(const Dataset& ds, const json& params) {
    const std::string algo = require(params, "algorithm").get<std::string>();
    TraceOpts tr;
    tr.enabled = true;
    const bool needs_to = algo == "dijkstra" || algo == "astar";
    const bool needs_from = algo != "components";
    if (algo != "dijkstra" && algo != "astar" && algo != "bfs" && algo != "dfs" && algo != "components")
        throw BadRequest("algorithm must be dijkstra, astar, bfs, dfs or components");
    RouteRequest rq;
    if (needs_from) rq.from = parse_endpoint(require(params, "from"), "from");
    if (needs_to) rq.to = parse_endpoint(require(params, "to"), "to");
    if (params.contains("cost_model")) rq.model = params.at("cost_model").get<std::string>() == "distance" ? CostModel::Distance : CostModel::Time;
    if (params.contains("use_default_blocked")) rq.use_default_blocked = params.at("use_default_blocked").get<bool>();
    if (params.contains("blocked_edge_ids")) rq.blocked_edge_ids = params.at("blocked_edge_ids").get<std::vector<std::string>>();
    if (params.contains("max_events")) tr.max_events = params.at("max_events").get<std::size_t>();
    rq.astar = algo == "astar";
    EventLog log;
    log.enabled = true;
    log.max_events = tr.max_events;
    Router router(ds);
    RouteError err;
    json result;
    Stats stats;
    const auto t0 = std::chrono::steady_clock::now();
    if (needs_to) {
        RouteResult r;
        if (!router.route(rq, r, err, log)) return {{"__error", {{"code", err.code}, {"message", err.message}}}};
        stats = r.stats;
        result = {{"route", route_json(ds, r, rq.model)}};
    } else {
        std::vector<char> mask;
        if (!router.usable_mask(rq, mask, err)) return {{"__error", {{"code", err.code}, {"message", err.message}}}};
        if (algo == "components") {
            const Components c = connected_components(ds.graph, mask, log);
            json sizes = json::array();
            for (std::size_t i = 0; i < c.sizes.size() && i < 50; ++i) sizes.push_back(c.sizes[i]);
            stats.nodes_expanded = static_cast<long>(ds.graph.node_count());
            result = {{"component_count", c.sizes.size()}, {"largest_sizes", sizes}};
        } else {
            Snapped s;
            if (!router.snap_endpoint(rq.from, rq, mask, s, err))
                return {{"__error", {{"code", err.code}, {"message", err.message}}}};
            const int start = router.nearest_endpoint(s);
            if (algo == "bfs") {
                const int hops = params.contains("max_hops") && !params.at("max_hops").is_null() ? params.at("max_hops").get<int>() : -1;
                const BfsResult b = bfs(ds.graph, start, mask, hops, log);
                stats = b.stats;
                result = {{"start_node", ds.graph.nodes[start].id}, {"visited", b.visited}, {"max_depth", b.max_depth},
                          {"max_hops", hops >= 0 ? json(hops) : json(nullptr)}};
            } else {
                const DfsResult d = dfs(ds.graph, start, mask, log);
                stats = d.stats;
                result = {{"start_node", ds.graph.nodes[start].id}, {"visited", d.order.size()}};
            }
        }
    }
    return {{"algorithm", algo}, {"events", events_json(ds, log)}, {"events_truncated", log.truncated},
            {"stats", {{"nodes_expanded", stats.nodes_expanded}, {"edges_examined", stats.edges_examined},
                       {"heap_pushes", stats.heap_pushes}, {"runtime_us", elapsed_us(t0)}}},
            {"result", result}};
}

}  // namespace

std::string handle_line(const Dataset& ds, const std::string& line) {
    json id = nullptr;
    try {
        json req;
        try {
            req = json::parse(line);
        } catch (const json::parse_error&) {
            return json({{"id", nullptr}, {"ok", false}, {"error", {{"code", "INVALID_JSON"}, {"message", "Request line is not valid JSON."}}}}).dump();
        }
        if (req.is_object() && req.contains("id")) id = req.at("id");
        const std::string op = require(req, "op").get<std::string>();
        const json params = req.contains("params") ? req.at("params") : json::object();
        json data;
        if (op == "health") data = {{"status", "ok"}, {"nodes", ds.graph.node_count()}, {"edges", ds.graph.edge_count()},
                                    {"locations", ds.locations.size()}, {"max_walk_speed_mps", ds.speeds.max_mps}};
        else if (op == "route") data = op_route(ds, params);
        else if (op == "search") data = op_search(ds, params);
        else if (op == "trace") data = op_trace(ds, params);
        else throw BadRequest("unknown op '" + op + "'");
        if (data.is_object() && data.contains("__error"))
            return json({{"id", id}, {"ok", false}, {"error", data.at("__error")}}).dump();
        return json({{"id", id}, {"ok", true}, {"data", data}}).dump();
    } catch (const BadRequest& e) {
        return json({{"id", id}, {"ok", false}, {"error", {{"code", "INVALID_REQUEST"}, {"message", e.what()}}}}).dump();
    } catch (const json::exception& e) {
        return json({{"id", id}, {"ok", false}, {"error", {{"code", "INVALID_REQUEST"}, {"message", std::string("bad field type: ") + e.what()}}}}).dump();
    } catch (const std::exception& e) {
        return json({{"id", id}, {"ok", false}, {"error", {{"code", "INTERNAL"}, {"message", e.what()}}}}).dump();
    }
}

}  // namespace cp
