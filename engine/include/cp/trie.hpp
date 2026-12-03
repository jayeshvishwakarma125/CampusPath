// Prefix tree over lower-case normalised keys. insert: O(L); prefix query: O(P + results).
// Each terminal node stores the payload ids (e.g. location indices) of keys ending there.
#pragma once
#include <string>
#include <vector>

namespace cp {

class Trie {
    struct TrieNode {
        // children stored as a sorted singly linked sibling list (small alphabet per node)
        char ch = 0;
        TrieNode* child = nullptr;
        TrieNode* sibling = nullptr;
        std::vector<int> ids;   // payloads of keys that end exactly here
    };
    TrieNode* root_;
    std::size_t keys_ = 0;

    static void destroy(TrieNode* n);
    TrieNode* step(TrieNode* n, char c, bool create);
    static void collect(const TrieNode* n, std::vector<int>& out);

public:
    Trie();
    Trie(const Trie&) = delete;
    Trie& operator=(const Trie&) = delete;
    ~Trie();

    void insert(const std::string& key, int id);
    // All payload ids whose key starts with `prefix` (depth-first, children in ascending character order).
    std::vector<int> with_prefix(const std::string& prefix) const;
    bool contains_key(const std::string& key) const;
    std::size_t key_count() const { return keys_; }
};

}  // namespace cp
