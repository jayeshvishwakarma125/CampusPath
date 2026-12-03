// JSON Lines protocol. One request object per line:
//   {"id": <any>, "op": "health"|"route"|"search"|"trace", "params": {...}}
// One response object per line:
//   {"id": <same>, "ok": true, "data": {...}}  or  {"id": <same>, "ok": false, "error": {"code", "message"}}
#pragma once
#include <string>

#include "cp/dataset.hpp"

namespace cp {

std::string handle_line(const Dataset& ds, const std::string& line);

}  // namespace cp
