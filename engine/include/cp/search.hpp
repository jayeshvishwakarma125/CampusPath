// Location search: hash-table exact lookup on normalised names/aliases first, then trie prefix on whole keys,
// then trie prefix on word starts. Whole-query synonyms (reference SYN) are applied before lookup.
#pragma once
#include <string>
#include <vector>

#include "cp/dataset.hpp"

namespace cp {

struct SearchHit {
    int location;
    std::string match;   // "exact" | "prefix" | "word_prefix"
};

std::vector<SearchHit> search_locations(const Dataset& ds, const std::string& query, int limit);

}  // namespace cp
