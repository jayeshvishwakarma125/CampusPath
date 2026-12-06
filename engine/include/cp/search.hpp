#pragma once
#include <string>
#include <vector>

#include "cp/dataset.hpp"

namespace cp {

struct SearchHit {
    int location;
    std::string match;
};

std::vector<SearchHit> search_locations(const Dataset& ds, const std::string& query, int limit);

}
