#pragma once
#include <cstddef>
#include <vector>

namespace cp {

enum class Ev { Push, Pop, Examine, Relax, Settle, Reach, Path, Level, Comp };

struct Event {
    Ev code;
    int a = -1, b = -1, c = -1;
    double value = 0;
    std::vector<int> path;
};

class EventLog {
public:
    bool enabled = false;
    std::size_t max_events = 50000;
    bool truncated = false;
    std::vector<Event> events;

    void add(const Event& e) {
        if (!enabled) return;
        if (events.size() >= max_events) { truncated = true; return; }
        events.push_back(e);
    }
    void push(int n, double v) { add(Event{Ev::Push, n, -1, -1, v, {}}); }
    void pop(int n, double v) { add(Event{Ev::Pop, n, -1, -1, v, {}}); }
    void settle(int n, double v) { add(Event{Ev::Settle, n, -1, -1, v, {}}); }
    void examine(int e, int f, int t) { add(Event{Ev::Examine, e, f, t, 0, {}}); }
    void relax(int e, int t, double v, int p) { add(Event{Ev::Relax, e, t, p, v, {}}); }
    void reach(int n) { add(Event{Ev::Reach, n, -1, -1, 0, {}}); }
    void level(int d) { add(Event{Ev::Level, -1, -1, -1, static_cast<double>(d), {}}); }
    void comp(int k, int n) { add(Event{Ev::Comp, k, n, -1, 0, {}}); }
    void path_event(const std::vector<int>& p) { add(Event{Ev::Path, -1, -1, -1, 0, p}); }
};

}
