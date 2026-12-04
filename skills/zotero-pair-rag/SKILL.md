---
name: zotero-pair-rag
description: Search across indexed Zotero papers using semantic, keyword, or hybrid queries. Use when the user asks "which papers say…", "where is X discussed", "find the paper that…", "what do my notes say about…", or any question that needs evidence from their literature; also for cross-paper comparison, concept tracing, searching only one note tab, and citation-backed answers.
---

# Zotero Pair · RAG Search & Cross-Paper Retrieval

Search across all indexed papers in the local vector database. Combines semantic embeddings with BM25 keyword search via Reciprocal Rank Fusion. Two sources per paper: the agent-written Cornell notes and the paper's full PDF text (with exact page numbers).

## Prerequisites

Check the index yourself; don't ask the user to run anything:

```bash
npx zotero-pair rag stats
```

- **It fails** (not set up): follow `../setup-rag/SKILL.md`; it is one command (`npx zotero-pair rag setup`, about 40 s), then continue with the question.
- **It shows 0 papers, or the paper you need is missing**: index it (`npx zotero-pair rag index` for the open paper, `rag index --key K` for another one, `rag index-collection --key C` for a collection). That covers the notes **and** the full PDF text; add `--notes-only` to skip the text.

**Multilingual users**: the default model covers 100+ languages, so nothing to do. If `rag stats` shows an English-only model (`all-MiniLM-L6-v2`) and the papers are not in English, switch:
```bash
npx zotero-pair rag models                                      # list models
npx zotero-pair rag set-model hotchpotch/bekko-embedding-v1-a8m  # the default multilingual model
npx zotero-pair rag reindex                                      # re-embed everything with the new model
```

(Until `rag reindex` runs, vector search ignores vectors from the previous model; `--mode fts` keeps working.)

---

## Commands

| Command | Purpose |
|---------|---------|
| `rag search '…'` | Search across all indexed papers |
| `rag search '…' --paper ITEM_KEY` | Search within one paper |
| `rag search '…' --tab experiments` | Search only one note tab (ids from `tab list`; comma-separate several) |
| `rag search '…' --mode vector` | Pure semantic search (concept matching) |
| `rag search '…' --mode fts` | Pure keyword search (exact terms, names, equations — most precise when you know the words) |
| `rag index [KEY] [--notes-only]` | Index a paper: notes + full PDF text |
| `rag reindex` | Re-embed everything (after `rag set-model`) |
| `rag locate '…'` | Search + auto-navigate to best result |
| `rag stats` | Show index size |
| `paper pdf-path --key K` | Get local path to a paper's PDF file |
| `paper extract --key K` | Offline PDF → markdown (tables, images, formulas) |

All commands accept `--json` for structured output. Default mode is `hybrid`.

### What the user says → the filter to use

| The user says | Add |
|---|---|
| "which papers say…" / no restriction | nothing: search everything |
| "in this paper" | `--paper KEY` (from `status`) |
| "what do my notes say about…" | `--tab semantic_index,catalogue` plus any custom tab ids from `tab list` |
| "what does the paper itself say" / "find the exact quote or number" | `--tab page_text` (full PDF text, exact pages) |
| "in my experiments notes" | `--tab experiments` (any custom tab id; see `../zotero-pair-tabs/SKILL.md`) |

---

## Query Strategy — Match the Note Structure

Each indexed note has a 3-layer structure that the search engine can match at different levels:

```
┌─────────────────────────────────────────────┐
│ <h2> heading → chunk heading field          │  ← keyword/topic matching
│ ↳ cue question → embedded with content      │  ← highest semantic match
│ prose with inline (p.N) refs → content body │  ← concept/term matching  
│ *summary insight* → closing sentence        │  ← insight matching
└─────────────────────────────────────────────┘
```

### Cue-aligned queries (highest recall)
The cue is a thought-provoking question. Phrase your query as the question the note answers:

| User intent | Effective query |
|-------------|----------------|
| Find how Mamba handles memory | `"Why is the selective scan not slower than convolution?"` |
| Find the main innovation | `"What is the minimal change that transforms SSMs into general sequence models?"` |
| Find experimental evidence | `"Where does Mamba match or beat Transformers?"` |

### Concept queries (good for cross-paper)
Use the domain vocabulary from the prose — the embedding model captures semantic similarity:

```bash
npx zotero-pair rag search "input-dependent recurrence parameters gating mechanism"
```

### Heading-targeted queries (structural navigation)
The `heading` field stores section titles (e.g., `"Hardware-Aware Parallel Scan"`). Use descriptive terms:

```bash
npx zotero-pair rag search "parallel scan SRAM kernel fusion" --mode hybrid
```

### Exact-term queries (use FTS mode)
When you know the exact term — equation names, model names, dataset names. Measured on real papers, keyword search found the right page first for 97% of excerpt-style queries, vs 67% for hybrid and 47% for vector; use `--mode fts` for needle lookups, the default for questions:

```bash
npx zotero-pair rag search "Theorem 1 RNN gating" --mode fts
```

---

## Workflows

### Find a specific concept across all papers

```bash
npx zotero-pair rag search "contrastive learning self-supervised pretraining" --limit 5 --json
```

Parse results: each hit has `itemKey`, `paperTitle`, `heading`, `pageRef`, `content`, `score`.

### Search + navigate in one step

```bash
npx zotero-pair rag locate "discretization formula continuous to discrete"
```

This searches, picks the best result, and navigates the Zotero reader to that page.

### Cross-paper comparison

Search the same concept across papers to find different approaches:

```bash
# Find how different papers handle missing modalities
npx zotero-pair rag search "missing modality robustness" --limit 10 --json
```

Group results by `itemKey` to see which papers address the concept and from what angle.

### Multi-hop retrieval

When the first search finds a concept but you need the related formulation:

```bash
# Step 1: Find the concept
npx zotero-pair rag search "selection mechanism compression" --limit 3 --json

# Step 2: Use the result's heading/content to find the related equation
npx zotero-pair rag search "discretization Δ softplus input-dependent" --paper KAVSGVRX --mode fts
```

### No results? Troubleshooting

1. **Paper not indexed**: `npx zotero-pair rag index --key ITEM_KEY`
2. **Paper has no notes yet**: its full text is still searchable (`page_text`); create notes with `/zotero-pair-note` for richer answers
3. **Too specific**: Broaden the query — use concepts instead of exact phrases
4. **Wrong mode**: Try `--mode vector` for conceptual, `--mode fts` for exact terms
5. **Stale index**: `npx zotero-pair rag index --key ITEM_KEY` re-indexes only what changed

---

## Result Interpretation

Each result contains:

| Field | Meaning |
|-------|---------|
| `paperTitle` | Which paper the chunk is from |
| `heading` | The section heading (e.g., `"Hardware-Aware Parallel Scan"`) — matches `<h2>` from Cornell notes |
| `content` | The chunk text — prose with inline page refs |
| `pageRef` | Page number for navigation (exact for `page_text`; the lowest cited `(p.N)` for notes) |
| `score` | Relevance score (higher = better) |
| `sourceType` | Where the chunk comes from: `semantic_index`, `catalogue`, `page_text`, or the id of a custom tab (`experiments`, …). It is the value `--tab` filters on |
| `method` | `hybrid`, `vector`, or `fts` |

**`semantic_index` chunks** come from Cornell notes — they contain the cue question, explanatory prose, and summary insight. These are the richest source.

**`catalogue` chunks** come from the paper map — they contain section titles and page locations. Useful for structural queries.

**`page_text` chunks** come from the full PDF text, extracted page by page: complete coverage, exact page numbers, tables kept together, section headings attached. Best for verbatim evidence, numbers and quotes; less distilled than the notes.

---

## Presenting Results

When answering a user's question with RAG results:

1. **Cite the paper and page**: "According to Gu & Dao (Mamba, p.5)..."
2. **Include jump links** when the paper is open: `<a href="zotero://note/jump?page=5">p.5</a>`
3. **Quote the insight** (italic summary sentence from Cornell notes) when available
4. **Show multiple perspectives** when results span papers
