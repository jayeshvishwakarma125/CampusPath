#include "cp/router.hpp"

#include <cmath>

namespace cp {

bool Router::usable_mask(const RouteRequest& rq, std::vector<char>& mask, RouteError& err, bool request_restrictions) const {
    const Graph& g = ds_.graph;
    mask.assign(g.edges.size(), 1);
    for (std::size_t i = 0; i < g.edges.size(); ++i) {
        if (rq.use_default_blocked && g.edges[i].default_blocked) mask[i] = 0;
        if (request_restrictions && rq.avoid_steps && g.edges[i].is_steps) mask[i] = 0;
    }
    for (const std::string& id : rq.blocked_edge_ids) {
        const int* e = ds_.edge_index.find(id);
        if (!e) { err = {"UNKNOWN_EDGE", "Unknown edge id in blocked_edge_ids: " + id}; return false; }
        if (request_restrictions) mask[*e] = 0;
    }
    return true;
}

bool Router::snap_endpoint(const EndpointSpec& ep, const RouteRequest& rq, const std::vector<char>& mask,
                           Snapped& out, RouteError& err) const {
    out = Snapped{};
    if (ep.is_location) {
        const int* li = ds_.location_index.find(ep.location_id);
        if (!li) { err = {"UNKNOWN_LOCATION", "No location with id " + ep.location_id + "."}; return false; }
        const Location& L = ds_.locations[*li];
        out.location = *li;
        if (!L.has_snap) {
            err = {"LOCATION_NOT_ROUTABLE", L.name + " has no usable snap (" + L.status + ")."};
            return false;
        }
        if (mask[L.snap_edge]) {
            out.qx = L.query_x; out.qz = L.query_z; out.edge = L.snap_edge; out.t = L.snap_t;
            out.px = L.snap_px; out.pz = L.snap_pz; out.distance = L.snap_distance;
            return true;
        }
        // stored snap edge is blocked for this request: re-snap from the anchor
        out.qx = L.ax; out.qz = L.az;
    } else {
        out.qx = ep.x; out.qz = ep.z;
    }
    const SnapHit h = ds_.snap_index.snap(out.qx, out.qz, &mask);
    if (!h.found) {
        if (ep.is_location) err = {"NO_ROUTE_AFTER_BLOCKING", "No usable walkway near the location after blocking."};
        else err = {"LOCATION_NOT_ROUTABLE", h.crossed_no_entry ? "The point can only reach the network across a no-entry line."
                                                                : "No walkable edge is available for the point."};
        return false;
    }
    out.edge = h.edge; out.t = h.t; out.px = h.px; out.pz = h.pz; out.distance = h.distance;
    if (rq.has_max_snap && out.distance > rq.max_snap_m) {
        err = {"SNAP_TOO_FAR", "Nearest walkway is " + std::to_string(out.distance) + " m away (limit " +
                                   std::to_string(rq.max_snap_m) + " m)."};
        return false;
    }
    return true;
}

int Router::nearest_endpoint(const Snapped& s) const {
    const Edge& e = ds_.graph.edges[s.edge];
    return s.t <= 0.5 ? e.from : e.to;
}

namespace {
double t_of(const Edge& e, int node) { return e.from == node ? 0.0 : 1.0; }
void add_segment(const Graph& g, int edge, double t0, double t1, RouteResult& out) {
    const double frac = std::fabs(t1 - t0);
    if (frac <= 0) return;
    const Edge& e = g.edges[edge];
    out.segments.push_back(Segment{edge, t0, t1, frac * e.length_m, frac * e.walk_time_s});
}
}  // namespace

bool Router::route(const RouteRequest& rq, RouteResult& out, RouteError& err, EventLog& log) const {
    const Graph& g = ds_.graph;
    out = RouteResult{};
    if (rq.from.is_location && rq.to.is_location && rq.from.location_id == rq.to.location_id) {
        err = {"SAME_LOCATION", "Start and destination are the same location."};
        return false;
    }
    std::vector<char> mask;
    if (!usable_mask(rq, mask, err)) return false;
    if (!snap_endpoint(rq.from, rq, mask, out.from, err)) return false;
    if (!snap_endpoint(rq.to, rq, mask, out.to, err)) return false;
    const Edge& es = g.edges[out.from.edge];
    const Edge& ee = g.edges[out.to.edge];
    if (rq.use_default_blocked && g.nodes[es.from].rc != g.nodes[ee.from].rc) {
        err = {"UNREACHABLE", "Start and destination are in different routable components (" +
                                  ds_.component_label(g.nodes[es.from].rc) + " and " + ds_.component_label(g.nodes[ee.from].rc) +
                                  "); they are not connected."};
        return false;
    }
    const double cs = edge_cost(es, rq.model), ce = edge_cost(ee, rq.model);
    PathProblem p;
    p.model = rq.model;
    p.seeds = {{es.from, out.from.t * cs}, {es.to, (1 - out.from.t) * cs}};
    p.targets = {{ee.from, out.to.t * ce}, {ee.to, (1 - out.to.t) * ce}};
    const bool same_edge = out.from.edge == out.to.edge;
    std::vector<char> search_mask = mask;
    if (same_edge) search_mask[out.from.edge] = 0;   // detours must leave the edge through its endpoints
    p.usable = &search_mask;
    PathResult pr = rq.astar ? astar(g, p, out.to.px, out.to.pz, ds_.speeds.max_mps, log) : dijkstra(g, p, log);
    out.stats = pr.stats;
    const double direct = same_edge ? std::fabs(out.from.t - out.to.t) * cs : INF;
    if (same_edge && direct <= pr.cost) {
        out.same_edge_direct = true;
        out.cost = direct;
        add_segment(g, out.from.edge, out.from.t, out.to.t, out);
    } else if (pr.found) {
        out.cost = pr.cost;
        out.nodes = pr.nodes;
        add_segment(g, out.from.edge, out.from.t, t_of(es, pr.start_node), out);
        for (std::size_t i = 0; i < pr.edges.size(); ++i) {
            const Edge& e = g.edges[pr.edges[i]];
            const double t0 = t_of(e, pr.nodes[i]);
            add_segment(g, pr.edges[i], t0, 1 - t0, out);
        }
        add_segment(g, out.to.edge, t_of(ee, pr.end_node), out.to.t, out);
    } else {
        // distinguish "blocked by this request" from "not connected at all"
        std::vector<char> base;
        RouteError ignore;
        usable_mask(rq, base, ignore, false);
        PathProblem q = p;
        q.usable = &base;
        EventLog quiet;
        const PathResult again = dijkstra(g, q, quiet);
        if (again.found) err = {"NO_ROUTE_AFTER_BLOCKING", "No route remains after the requested blocks."};
        else err = {"UNREACHABLE", "No path connects the start and the destination."};
        return false;
    }
    for (const Segment& s : out.segments) { out.network_m += s.length_m; out.network_s += s.time_s; }
    out.access_m = out.from.distance + out.to.distance;
    out.access_s = out.access_m / ds_.speeds.access_mps;
    return true;
}

}  // namespace cp
