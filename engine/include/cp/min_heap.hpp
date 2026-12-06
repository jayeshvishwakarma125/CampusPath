#pragma once
#include <cstddef>
#include <cstdint>
#include <stdexcept>
#include <vector>

namespace cp {

struct HeapEntry {
    double key;
    std::uint64_t seq;
    int node;
};

class MinHeap {
    std::vector<HeapEntry> a_;
    std::uint64_t next_seq_ = 0;

    static bool less(const HeapEntry& x, const HeapEntry& y) {
        return x.key < y.key || (x.key == y.key && x.seq < y.seq);
    }
    void sift_up(std::size_t i) {
        while (i > 0) {
            std::size_t p = (i - 1) / 2;
            if (!less(a_[i], a_[p])) break;
            std::swap(a_[i], a_[p]);
            i = p;
        }
    }
    void sift_down(std::size_t i) {
        const std::size_t n = a_.size();
        for (;;) {
            std::size_t l = 2 * i + 1, r = l + 1, m = i;
            if (l < n && less(a_[l], a_[m])) m = l;
            if (r < n && less(a_[r], a_[m])) m = r;
            if (m == i) return;
            std::swap(a_[i], a_[m]);
            i = m;
        }
    }

public:
    void insert(double key, int node) {
        a_.push_back(HeapEntry{key, next_seq_++, node});
        sift_up(a_.size() - 1);
    }
    HeapEntry extract_min() {
        if (a_.empty()) throw std::out_of_range("MinHeap::extract_min on empty heap");
        HeapEntry top = a_.front();
        a_.front() = a_.back();
        a_.pop_back();
        if (!a_.empty()) sift_down(0);
        return top;
    }
    const HeapEntry& peek() const {
        if (a_.empty()) throw std::out_of_range("MinHeap::peek on empty heap");
        return a_.front();
    }
    void heapify(const std::vector<std::pair<double, int>>& items) {
        a_.clear();
        for (const auto& it : items) a_.push_back(HeapEntry{it.first, next_seq_++, it.second});
        for (std::size_t i = a_.size() / 2; i-- > 0;) sift_down(i);
    }
    bool empty() const { return a_.empty(); }
    std::size_t size() const { return a_.size(); }
    bool is_valid_heap() const {
        for (std::size_t i = 1; i < a_.size(); ++i)
            if (less(a_[i], a_[(i - 1) / 2])) return false;
        return true;
    }
};

}
