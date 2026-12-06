#pragma once
#include <string>
#include <vector>

namespace cp {

std::string normalize(const std::string& s);
std::vector<std::string> split_words(const std::string& normalized);

}
