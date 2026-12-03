#include "cp/snap.hpp"

#include <algorithm>
#include <cmath>
#include <tuple>

namespace cp {

bool segments_cross_strictly(double ax, double az, double bx, double bz,
                             double cx, double cz, double dx, double dz) {
    const double d = (bx - ax) * (dz - cz) - (bz - az) * (dx - cx);
    if (std::fabs(d) < 1e-9) return false;
    const double t = ((cx - ax) * (dz - cz) - (cz - az) * (dx - cx)) / d;
    const double u = ((cx - ax) * (bz - az) - (cz - az) * (bx - ax)) / d;
    return t > 0 && t < 1 && u > 0 && u < 1;
}

bool SnapIndex::crosses_no_entry(double ax, double az, double bx, double bz) const {
    for (const auto& c : noentry_)
        if (segments_cross_strictly(ax, az, bx, bz, c[0], c[1], c[2], c[3])) return true;
    return false;
}

void SnapIndex::build(const Graph& g, const std::vector<std::array<double, 4>>& noentry, double cell) {
    g_ = &g;
    cell_ = cell;
    noentry_ = noentry;
    candidates_.clear();
    for (std::size_t i = 0; i < g.edges.size(); ++i)
        if (g.edges[i].snappable && !g.edges[i].default_blocked) candidates_.push_back(static_cast<int>(i));
    double minx = 1e18, minz = 1e18, maxx = -1e18, maxz = -1e18;
    for (const Node& n : g.nodes) {
        minx = std::min(minx, n.x); maxx = std::max(maxx, n.x);
        minz = std::min(minz, n.z); maxz = std::max(maxz, n.z);
    }
    if (g.nodes.empty()) { minx = minz = maxx = maxz = 0; }
    min_gx_ = static_cast<int>(std::floor(minx / cell_));
    min_gz_ = static_cast<int>(std::floor(minz / cell_));
    nx_ = static_cast<int>(std::floor(maxx / cell_)) - min_gx_ + 1;
    nz_ = static_cast<int>(std::floor(maxz / cell_)) - min_gz_ + 1;
    cells_.assign(static_cast<std::size_t>(nx_) * nz_, {});
    for (int e : candidates_) {
        const Node& a = g.nodes[g.edges[e].from];
        const Node& b = g.nodes[g.edges[e].to];
        const int gx0 = static_cast<int>(std::floor(std::min(a.x, b.x) / cell_)) - min_gx_;
        const int gx1 = static_cast<int>(std::floor(std::max(a.x, b.x) / cell_)) - min_gx_;
        const int gz0 = static_cast<int>(std::floor(std::min(a.z, b.z) / cell_)) - min_gz_;
        const int gz1 = static_cast<int>(std::floor(std::max(a.z, b.z) / cell_)) - min_gz_;
        for (int gx = gx0; gx <= gx1; ++gx)
            for (int gz = gz0; gz <= gz1; ++gz) cells_[static_cast<std::size_t>(gx) * nz_ + gz].push_back(e);
    }
}

namespace {
struct Measure { double d; int rank; int edge; double t, px, pz; };

Measure measure(const Graph& g, int e, double x, double z) {
    const Node& A = g.nodes[g.edges[e].from];
    const Node& B = g.nodes[g.edges[e].to];
    const double dx = B.x - A.x, dz = B.z - A.z;
    double L2 = dx * dx + dz * dz;
    if (L2 == 0) L2 = 1;
    double t = ((x - A.x) * dx + (z - A.z) * dz) / L2;
    t = std::max(0.0, std::min(1.0, t));
    const double px = A.x + dx * t, pz = A.z + dz * t;
    return Measure{std::hypot(x - px, z - pz), g.edges[e].rank, e, t, px, pz};
}
bool better(const Measure& a, const Measure& b) { return a.d < b.d || (a.d == b.d && a.rank < b.rank); }
}  // namespace

SnapHit SnapIndex::snap(double x, double z, const std::vector<char>* usable) const {
    SnapHit hit;
    const int cx = static_cast<int>(std::floor(x / cell_)) - min_gx_;
    const int cz = static_cast<int>(std::floor(z / cell_)) - min_gz_;
    const int max_ring = std::max({std::abs(cx), std::abs(cz), std::abs(nx_ - cx), std::abs(nz_ - cz)}) + 1;
    std::vector<char> seen(g_->edges.size(), 0);
    bool have = false;
    Measure best{};
    for (int ring = 0; ring <= max_ring; ++ring) {
        std::vector<Measure> found;
        for (int gx = cx - ring; gx <= cx + ring; ++gx) {
            for (int gz = cz - ring; gz <= cz + ring; ++gz) {
                if (std::max(std::abs(gx - cx), std::abs(gz - cz)) != ring) continue;
                if (gx < 0 || gz < 0 || gx >= nx_ || gz >= nz_) continue;
                for (int e : cells_[static_cast<std::size_t>(gx) * nz_ + gz]) {
                    if (seen[e]) continue;
                    seen[e] = 1;
                    if (usable && !(*usable)[e]) continue;
                    found.push_back(measure(*g_, e, x, z));
                }
            }
        }
        std::sort(found.begin(), found.end(), better);
        for (const Measure& m : found) {
            if (have && !better(m, best)) continue;
            if (crosses_no_entry(x, z, m.px, m.pz)) { hit.crossed_no_entry = true; continue; }
            best = m;
            have = true;
        }
        if (have && best.d <= ring * cell_) break;   // every unseen candidate is at least ring*cell away
    }
    if (have) {
        hit.found = true;
        hit.edge = best.edge; hit.t = best.t; hit.px = best.px; hit.pz = best.pz; hit.distance = best.d;
    }
    return hit;
}

SnapHit SnapIndex::snap_brute_force(double x, double z, const std::vector<char>* usable) const {
    std::vector<Measure> all;
    for (int e : candidates_)
        if (!usable || (*usable)[e]) all.push_back(measure(*g_, e, x, z));
    std::sort(all.begin(), all.end(), better);
    SnapHit hit;
    for (const Measure& m : all) {
        if (crosses_no_entry(x, z, m.px, m.pz)) { hit.crossed_no_entry = true; continue; }
        hit.found = true;
        hit.edge = m.edge; hit.t = m.t; hit.px = m.px; hit.pz = m.pz; hit.distance = m.d;
        break;
    }
    return hit;
}

}  // namespace cp
