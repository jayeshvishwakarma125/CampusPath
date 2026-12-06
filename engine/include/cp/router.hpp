#pragma once
#include <string>
#include <vector>

#include "cp/algorithms.hpp"
#include "cp/dataset.hpp"

namespace cp {

struct EndpointSpec {
    bool is_location = false;
    std::string location_id;
    double x = 0, z = 0;
};

struct RouteRequest {
    EndpointSpec from, to;
    bool astar = false;
    CostModel model = CostModel::Time;
    bool use_default_blocked = true;
    std::vector<std::string> blocked_edge_ids;
    bool avoid_steps = false;
    bool has_max_snap = false;
    double max_snap_m = 0;
};

struct Snapped {
    int location = -1;
    double qx = 0, qz = 0;
    int edge = -1;
    double t = 0, px = 0, pz = 0, distance = 0;
};

struct Segment { int edge; double t_start, t_end, length_m, time_s; };

struct RouteResult {
    Snapped from, to;
    std::vector<int> nodes;
    std::vector<Segment> segments;
    double network_m = 0, network_s = 0, access_m = 0, access_s = 0, cost = 0;
    bool same_edge_direct = false;
    Stats stats;
};

struct RouteError {
    std::string code, message;
};

class Router {
    const Dataset& ds_;

public:
    explicit Router(const Dataset& ds) : ds_(ds) {}
    bool usable_mask(const RouteRequest& rq, std::vector<char>& mask, RouteError& err, bool request_restrictions = true) const;
    bool snap_endpoint(const EndpointSpec& ep, const RouteRequest& rq, const std::vector<char>& mask, Snapped& out,
                       RouteError& err) const;
    bool route(const RouteRequest& rq, RouteResult& out, RouteError& err, EventLog& log) const;
    int nearest_endpoint(const Snapped& s) const;
};

}
