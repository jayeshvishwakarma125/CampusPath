// Hash table with separate chaining (linked buckets), FNV-1a string hashing, rehash at load > 0.75.
// Exact lookup: O(1) expected. Used for id -> index maps and exact name / alias search.
#pragma once
#include <cstddef>
#include <cstdint>
#include <string>
#include <vector>

namespace cp {

template <typename V>
class HashTable {
    struct Entry { std::string key; V value; Entry* next; };
    std::vector<Entry*> buckets_;
    std::size_t size_ = 0;

    static std::uint64_t fnv1a(const std::string& s) {
        std::uint64_t h = 1469598103934665603ULL;
        for (unsigned char c : s) { h ^= c; h *= 1099511628211ULL; }
        return h;
    }
    std::size_t index(const std::string& k, std::size_t n) const { return static_cast<std::size_t>(fnv1a(k) % n); }
    void rehash(std::size_t n) {
        std::vector<Entry*> nb(n, nullptr);
        for (Entry* e : buckets_) {
            while (e) {
                Entry* next = e->next;
                std::size_t i = index(e->key, n);
                e->next = nb[i];
                nb[i] = e;
                e = next;
            }
        }
        buckets_.swap(nb);
    }

public:
    explicit HashTable(std::size_t initial = 64) : buckets_(initial ? initial : 1, nullptr) {}
    HashTable(const HashTable&) = delete;
    HashTable& operator=(const HashTable&) = delete;
    ~HashTable() { clear(); }

    // Inserts or replaces. Returns a reference to the stored value.
    V& put(const std::string& key, const V& value) {
        if (V* v = find(key)) { *v = value; return *v; }
        if ((size_ + 1) * 4 > buckets_.size() * 3) rehash(buckets_.size() * 2);
        std::size_t i = index(key, buckets_.size());
        buckets_[i] = new Entry{key, value, buckets_[i]};
        ++size_;
        return buckets_[i]->value;
    }
    V* find(const std::string& key) {
        for (Entry* e = buckets_[index(key, buckets_.size())]; e; e = e->next)
            if (e->key == key) return &e->value;
        return nullptr;
    }
    const V* find(const std::string& key) const {
        for (Entry* e = buckets_[index(key, buckets_.size())]; e; e = e->next)
            if (e->key == key) return &e->value;
        return nullptr;
    }
    bool contains(const std::string& key) const { return find(key) != nullptr; }
    bool erase(const std::string& key) {
        Entry** p = &buckets_[index(key, buckets_.size())];
        while (*p) {
            if ((*p)->key == key) { Entry* d = *p; *p = d->next; delete d; --size_; return true; }
            p = &(*p)->next;
        }
        return false;
    }
    std::size_t size() const { return size_; }
    std::size_t bucket_count() const { return buckets_.size(); }
    void clear() {
        for (Entry*& e : buckets_) while (e) { Entry* n = e->next; delete e; e = n; }
        size_ = 0;
    }
};

}  // namespace cp
