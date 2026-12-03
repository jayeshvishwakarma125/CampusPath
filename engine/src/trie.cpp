#include "cp/trie.hpp"

namespace cp {

Trie::Trie() : root_(new TrieNode()) {}
Trie::~Trie() { destroy(root_); }

void Trie::destroy(TrieNode* n) {
    // iterative over the sibling chain, recursive over depth (bounded by key length)
    while (n) {
        TrieNode* next = n->sibling;
        destroy(n->child);
        delete n;
        n = next;
    }
}

Trie::TrieNode* Trie::step(TrieNode* n, char c, bool create) {
    TrieNode** link = &n->child;
    while (*link && (*link)->ch < c) link = &(*link)->sibling;
    if (*link && (*link)->ch == c) return *link;
    if (!create) return nullptr;
    TrieNode* fresh = new TrieNode();
    fresh->ch = c;
    fresh->sibling = *link;
    *link = fresh;
    return fresh;
}

void Trie::insert(const std::string& key, int id) {
    TrieNode* n = root_;
    for (char c : key) n = step(n, c, true);
    if (n->ids.empty()) ++keys_;
    for (int existing : n->ids) if (existing == id) return;
    n->ids.push_back(id);
}

void Trie::collect(const TrieNode* n, std::vector<int>& out) {
    out.insert(out.end(), n->ids.begin(), n->ids.end());
    for (const TrieNode* c = n->child; c; c = c->sibling) collect(c, out);
}

std::vector<int> Trie::with_prefix(const std::string& prefix) const {
    std::vector<int> out;
    TrieNode* n = root_;
    for (char c : prefix) {
        n = const_cast<Trie*>(this)->step(n, c, false);
        if (!n) return out;
    }
    collect(n, out);
    return out;
}

bool Trie::contains_key(const std::string& key) const {
    TrieNode* n = root_;
    for (char c : key) {
        n = const_cast<Trie*>(this)->step(n, c, false);
        if (!n) return false;
    }
    return !n->ids.empty();
}

}  // namespace cp
