#include "cp/search.hpp"

#include <algorithm>

#include "cp/text.hpp"

namespace cp {

std::vector<SearchHit> search_locations(const Dataset& ds, const std::string& query, int limit) {
    std::vector<SearchHit> out;
    std::string q = normalize(query);
    for (const auto& s : ds.synonyms) if (q == s.first) { q = s.second; break; }
    if (q.empty() || limit <= 0) return out;
    std::vector<char> taken(ds.locations.size(), 0);
    auto by_name = [&](std::vector<int> ids) {
        std::sort(ids.begin(), ids.end());
        ids.erase(std::unique(ids.begin(), ids.end()), ids.end());
        std::stable_sort(ids.begin(), ids.end(), [&](int a, int b) {
            const auto& A = ds.locations[a]; const auto& B = ds.locations[b];
            return A.name.size() != B.name.size() ? A.name.size() < B.name.size() : A.name < B.name;
        });
        return ids;
    };
    auto take = [&](const std::vector<int>& ids, const char* kind) {
        for (int i : by_name(ids)) {
            if (static_cast<int>(out.size()) >= limit) return;
            if (taken[i]) continue;
            taken[i] = 1;
            out.push_back(SearchHit{i, kind});
        }
    };
    if (const std::vector<int>* exact = ds.exact_keys.find(q)) take(*exact, "exact");
    take(ds.name_trie.with_prefix(q), "prefix");
    take(ds.word_trie.with_prefix(q), "word_prefix");
    return out;
}

}  // namespace cp
