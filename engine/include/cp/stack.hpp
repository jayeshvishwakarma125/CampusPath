// LIFO stack on a singly linked list. push/pop/top: O(1). Used by iterative DFS and path reconstruction.
#pragma once
#include <cstddef>
#include <stdexcept>

namespace cp {

template <typename T>
class Stack {
    struct Cell { T value; Cell* next; };
    Cell* top_ = nullptr;
    std::size_t size_ = 0;

public:
    Stack() = default;
    Stack(const Stack&) = delete;
    Stack& operator=(const Stack&) = delete;
    ~Stack() { clear(); }

    void push(const T& v) { top_ = new Cell{v, top_}; ++size_; }
    T pop() {
        if (!top_) throw std::out_of_range("Stack::pop on empty stack");
        Cell* c = top_;
        T v = c->value;
        top_ = c->next;
        delete c;
        --size_;
        return v;
    }
    const T& top() const {
        if (!top_) throw std::out_of_range("Stack::top on empty stack");
        return top_->value;
    }
    bool empty() const { return size_ == 0; }
    std::size_t size() const { return size_; }
    void clear() { while (top_) { Cell* n = top_->next; delete top_; top_ = n; } size_ = 0; }
};

}  // namespace cp
