#include "cp/text.hpp"

#include <cctype>
#include <regex>

namespace cp {

std::string normalize(const std::string& s) {
    std::string low;
    low.reserve(s.size());
    for (unsigned char c : s) low.push_back(static_cast<char>(c < 128 ? std::tolower(c) : c));
    static const std::regex stop(R"(\b(iit ?k(anpur)?|dept\.?( of)?|department( of)?|the|of|and)\b)");
    static const std::regex non_alnum("[^a-z0-9]+");
    std::string out = std::regex_replace(low, stop, " ");
    out = std::regex_replace(out, non_alnum, " ");
    const auto b = out.find_first_not_of(' ');
    if (b == std::string::npos) return "";
    const auto e = out.find_last_not_of(' ');
    return out.substr(b, e - b + 1);
}

std::vector<std::string> split_words(const std::string& normalized) {
    std::vector<std::string> words;
    std::string cur;
    for (char c : normalized) {
        if (c == ' ') { if (!cur.empty()) words.push_back(cur); cur.clear(); }
        else cur.push_back(c);
    }
    if (!cur.empty()) words.push_back(cur);
    return words;
}

}  // namespace cp
