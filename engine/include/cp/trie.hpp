#pragma once
#include <string>
#include <vector>

namespace cp {

class Trie {
    struct TrieNode {
        char ch = 0;
        TrieNode* child = nullptr;
        TrieNode* sibling = nullptr;
        std::vector<int> ids;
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
    std::vector<int> with_prefix(const std::string& prefix) const;
    bool contains_key(const std::string& key) const;
    std::size_t key_count() const { return keys_; }
};

}
