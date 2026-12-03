// FIFO queue on a singly linked list. push/pop/front: O(1). Used by BFS.
#pragma once
#include <cstddef>
#include <stdexcept>

namespace cp {

template <typename T>
class Queue {
    struct Cell { T value; Cell* next; };
    Cell* head_ = nullptr;
    Cell* tail_ = nullptr;
    std::size_t size_ = 0;

public:
    Queue() = default;
    Queue(const Queue&) = delete;
    Queue& operator=(const Queue&) = delete;
    ~Queue() { clear(); }

    void push(const T& v) {
        Cell* c = new Cell{v, nullptr};
        if (tail_) tail_->next = c; else head_ = c;
        tail_ = c;
        ++size_;
    }
    T pop() {
        if (!head_) throw std::out_of_range("Queue::pop on empty queue");
        Cell* c = head_;
        T v = c->value;
        head_ = c->next;
        if (!head_) tail_ = nullptr;
        delete c;
        --size_;
        return v;
    }
    const T& front() const {
        if (!head_) throw std::out_of_range("Queue::front on empty queue");
        return head_->value;
    }
    bool empty() const { return size_ == 0; }
    std::size_t size() const { return size_; }
    void clear() { while (head_) { Cell* n = head_->next; delete head_; head_ = n; } tail_ = nullptr; size_ = 0; }
};

}  // namespace cp
