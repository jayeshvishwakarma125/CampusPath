#pragma once
#include <array>
#include <vector>

#include "cp/graph.hpp"

namespace cp {

struct SnapHit {
    bool found = false;
    bool crossed_no_entry = false;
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
    SnapHit snap(double x, double z, const std::vector<char>* usable) const;
    SnapHit snap_brute_force(double x, double z, const std::vector<char>* usable) const;
    bool crosses_no_entry(double ax, double az, double bx, double bz) const;
};

}
