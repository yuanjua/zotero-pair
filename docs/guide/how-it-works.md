# How It Works

## Endpoint Registration

The Zotero Pair addon registers HTTP endpoints via `Zotero.Server.Endpoints` on Zotero's built-in server at `localhost:23119`. This is the same server the Zotero Connector browser extension uses — no additional ports, no additional processes.

```
Agent CLI → HTTP GET/POST localhost:23119/zotero-pair/* → Zotero Pair addon → response
```

The addon exposes 25+ endpoints — one for each operation (reading state, page text, annotations, search, writing notes, etc.). Each endpoint is a focused, safe operation with no arbitrary code execution.

## Reader State Pipeline

When an agent calls `npx zotero-pair status`, the addon:

1. Gets the active tab via `Zotero.getMainWindow().Zotero_Tabs.selectedID`
2. Retrieves the reader: `Zotero.Reader.getByTabID(tabID)`
3. Reads the item metadata via `Zotero.Items.get(reader.itemID)`
4. Extracts page index from the PDF viewer state
5. Calls `reader.getSelectedText()` for user selections
6. Enumerates all open reader tabs

## PDF.js Bridge

The addon accesses Zotero's internal PDF.js through the reader iframe:

```
reader._iframeWindow.wrappedJSObject._reader._primaryView
  ├── _pdfPages[n]         # structured page data
  │   ├── chars[]           # character array with rect, font, size
  │   └── overlays[]        # citation/reference overlays
  ├── _pages[n]             # rendered page objects
  ├── _outline              # document TOC
  └── _findController       # internal search
```

The `paper page` command exposes `chars[]` data as text lines with bounding boxes. The `paper citations` command exposes `overlays[]`.

## RAG Pipeline

The semantic search module indexes two sources per paper into a local SQLite database — the Zotero Pair notes and the paper's **full PDF text** — see the [RAG reference](/reference/rag) for install, models and configuration.

```
Notes (HTML) ──► text ───────────────────────────────┐
                                                     ├─► chunk ─► embed ─► SQLite ┬─ vectors (sqlite-vector, cosine)
PDF ─► pymupdf4llm (offline, per page) ─► clean ─────┘   ≤400 tokens   384-dim    └─ FTS5 keywords (BM25)
        └─ fallback: live reader (only pages near the viewport — reported as partial)
```

- **Per-page text keeps page numbers exact.** Each page is chunked on its own; chunks without a heading inherit the section heading from the page before.
- **Chunking is token-aware.** Prose splits on sentences, tables by row (header repeated), code by line; Chinese/Japanese count one token per character.
- **Keyword index is language-aware.** Chinese/Japanese are indexed as character pairs, so phrase queries match inside sentences.

Queries run both search paths and merge results with **Reciprocal Rank Fusion (RRF)**:

```
User query → embed → vector search (top-K)  ──┐
                  └→ FTS5 search (top-K)    ──┤→ RRF merge → ranked results
```

Filters (paper, source type) are applied inside the database *before* the result limit, so a filtered search still returns a full page of hits.

### Freshness

A source is re-indexed only when something relevant changed:

1. **Notes:** only the newest version of each note family is indexed (`Catalogue v3`, not v1–v2); superseded and deleted notes are removed.
2. **Content:** a content hash plus the chunking-pipeline version decide whether text changed; unchanged sources cost no embedding work.
3. **Model:** each source remembers the model that embedded it. After `rag set-model`, old vectors are excluded from vector search (never mixed) until `rag reindex`.
4. **Atomic:** old chunks are deleted and new ones inserted in a single transaction, so a failed run leaves the previous index intact.

The database is a rebuildable cache — Zotero is the source of truth — so there are no migrations: an index written by an incompatible version is rejected with instructions to delete and re-index.

## Note Ingestion

The `note create` command:
1. Resolves the parent item by key
2. Scans existing child notes for version numbering (e.g., `v1` → `v2`)
3. Creates new child note items with versioned titles
4. Applies tags (`Agent-Summary` + per-note extra tags)
5. Saves via `item.saveTx()`

Previous versions are never deleted. The UI always shows the latest.

## UI Toolbar

The addon adds a few buttons to the PDF reader's toolbar, styled with Zotero's own toolbar-button class so they match the native ones in light and dark mode:

| Button | Icon | Opens |
|--------|------|-------|
| **Catalogue** | connected nodes | the paper's `ZP-Catalogue` note |
| **Semantic Index** | outlined sticky note | the paper's `ZP-SemanticIndex` note |
| a [custom tab](/project/customization#note-tabs) | its number (1, 2, ...) | that tab's notes |

They appear when the current paper has Zotero Pair child notes. Clicking shows the note content inline with clickable `zotero://note/jump` hyperlinks, and you can select and copy its text.
