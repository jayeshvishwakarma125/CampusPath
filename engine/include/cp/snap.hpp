// Snapping a point onto the network (same rules as preprocessing/campuspath_prep/snapping.py):
// candidates are snappable (non-corridor), not default-blocked edges in ALL routable components that are
// also usable for the current request; nearest point with t clamped to [0, 1] from edge.from; a candidate
// is rejected when its connector strictly crosses a reference no-entry line. Ties: (distance, edge id).
// Uniform grid index (50 m cells): query cost ~O(candidates in nearby cells).
#pragma once
#include <array>
#include <vector>

#include "cp/graph.hpp"

namespace cp {

struct SnapHit {
    bool found = false;
    bool crossed_no_entry = false;   // at least one candidate was rejected by a no-entry line
    int edge = -1;
    double t = 0, px = 0, pz = 0, distance = 0;
};

bool segments_cross_strictly(double ax, double az, double bx, double bz,
                             double cx, double cz, double dx, double dz);

class SnapIndex {
    const Graph* g_ = nullptr;
    double cell_ = 50.0;
    int min_gx_ = 0, min_gz_ = 0, nx_ = 0, nz_ = 0;
    std::vector<std::vector<int>> cells_;
    std::vector<int> candidates_;
    std::vector<std::array<double, 4>> noentry_;

public:
    void build(const Graph& g, const std::vector<std::array<double, 4>>& noentry, double cell = 50.0);
    // usable: per-edge mask for this request (nullptr = all default candidates).
    SnapHit snap(double x, double z, const std::vector<char>* usable) const;
    SnapHit snap_brute_force(double x, double z, const std::vector<char>* usable) const;
    bool crosses_no_entry(double ax, double az, double bx, double bz) const;
};

}  // namespace cp
