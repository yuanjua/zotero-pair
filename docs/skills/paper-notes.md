# Skill: Paper Notes

**Skill file**: `skills/zotero-pair-note/SKILL.md`

Single-paper ingestion. The agent reads the entire paper and generates two Zotero child notes — a **Catalogue** and a **Semantic Index** — with clickable hyperlinks back to exact PDF locations.

## Invoking

> Use `/zotero-pair-note` to ingest the paper I'm reading.

> Read `skills/zotero-pair-note/SKILL.md` and create notes for this paper.

> Index this paper using zotero-pair-note.

## What Gets Generated

### Catalogue — `[ZP-Index] Catalogue`

A navigable table of contents linking every major section, figure, table, and equation:

```
📄 Your Paper Title
└── 📝 [ZP-Index] Catalogue
    ├── Abstract & Introduction (p.1–2)        → click jumps to page 1
    ├── Related Work (p.3)                     → click jumps to page 3
    ├── Method (p.4–6)
    │   └── Loss Function — Eq.(1)–(3)        → click jumps to y=380 on page 5
    ├── Fig. 1 — Model Pipeline (p.4)          → click jumps to figure position
    └── Table 1 — Results (p.7)                → click jumps to table position
```

Every entry is a `<a href="zotero://note/jump?page=N&target=LABEL&y=Y">` hyperlink. Click it in Zotero's note editor → PDF reader scrolls to that exact location.

### Semantic Index — `[ZP-Index] Semantic Index`

Compressed knowledge decomposition using **Cornell Note-Taking + MIT Synthesis**:

```
📝 [ZP-Index] Semantic Index
├── Abstract
│   What: Core method description...
│   Takeaway: One-sentence core contribution.
│
├── Method — Architecture
│   What: Model architecture and key design choices...
│   How it compares: Advantages over prior approaches...
│   Key equation: L = ... → Eq.(1) (p.5)     ← clickable hyperlink
│   Takeaway: Why this design matters.
│
└── Experiments
    What: Evaluation setup, datasets, metrics...
    How it compares: Performance gains over baselines...
    Takeaway: Key result in one sentence.
```

Each `<h2>` section is ≤ 300 words. Exact metric values, dataset names, and equation numbers preserved. Every figure/table/citation reference is a clickable hyperlink.

## How the Agent Writes Them

The agent writes each note to a file (HTML or Markdown), checks them, then commits everything in one call:

```bash
npx zotero-pair note create --key ITEM_KEY --catalogue-md cat.md --semantic-md sem.md --dry-run   # validate only
npx zotero-pair note complete --key ITEM_KEY --catalogue-md cat.md --semantic-md sem.md           # write + index + signal done
```

The dry run checks jump links, page bounds and LaTeX before anything is written. If Zotero isn't running, the write is queued under `~/.zpdb/pending-writes/` and `npx zotero-pair note sync` flushes it later.

## Where the Notes Live

The notes are **Zotero child items** under the parent paper:

- Tagged: `Agent-Summary`, `ZP-Catalogue`, `ZP-SemanticIndex`
- Searchable via Zotero's built-in search
- Filterable via tag sidebar
- Exportable with the parent item
- Persistent — they're in your Zotero database, not an external app

## Duplicate Detection

If a paper already has `[ZP-Index]` notes, the agent detects this and skips (unless you explicitly ask to re-ingest). This prevents duplicate work during collection batch ingestion.

## Why This Format?

**For human review**: Cornell structure makes re-reading fast. Scan the cue headings to find what you need; read the takeaway for the one-sentence summary; dive into What/How/Why for depth.

**For RAG retrieval**: Each `<h2>` section is a self-contained chunk with a descriptive heading (the cue). Structured What/How/Why fields are less noisy than raw paper text and more granular than abstracts. `note complete` indexes them for [semantic search](/reference/rag), alongside the paper's own page text, so an answer can cite either the synthesis or the exact page.
