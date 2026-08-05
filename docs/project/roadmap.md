# Roadmap

## RAG over Structured Summaries

The most impactful planned feature. Once a collection is ingested, agents can retrieve over the Semantic Index notes instead of raw paper text.

### Why Summaries Beat Raw Text for Retrieval

| Property | Raw paper text | Semantic Index notes |
|----------|---------------|---------------------|
| **Noise level** | High — boilerplate, formatting artifacts, headers/footers, reference lists | Low — only substantive content, pre-filtered |
| **Chunk granularity** | Arbitrary (page breaks, token windows) | Semantic (`<h2>` sections map to concepts) |
| **Structure** | Flat text stream | What/How/Why decomposition per section |
| **Linking** | None | `zotero://note/jump` hyperlinks to source |
| **Size per paper** | 30-50K tokens | 2-5K tokens (10-20x compression) |
| **Cross-paper queries** | Must embed/search every paper individually | Summaries are pre-normalized: same structure, same question framework |

A query like "Which papers use contrastive learning for pretraining?" searches structured `What:` fields across Semantic Indices — not 50 full papers. The hit rate is higher because the content is already decomposed into retrievable units.

### Implementation Path

1. **Zotero FTS integration** — Semantic Index notes are already indexed by Zotero's built-in fulltext search (SQLite FTS5). No additional database needed for basic keyword retrieval.

2. **Embedding-based retrieval** — Extract `<h2>` sections from Semantic Index HTML, embed each as a chunk. Metadata includes parent item key, page references, and section type (method/experiment/related work). This produces a vector store where each vector maps to a specific concept in a specific paper with a hyperlink back to the PDF.

3. **Agent-side RAG skill** — A new skill (`zotero-pair-rag`) that queries the vector store, retrieves relevant chunks across papers, and synthesizes answers with citations linking back to source PDFs.

### Advantages over Conventional Paper RAG

- **Pre-decomposed** — no chunking strategy to tune; sections are natural semantic units
- **Normalized structure** — every paper follows the same What/How/Why template, making cross-paper comparison trivial
- **Source-linked** — every retrieved chunk carries `zotero://note/jump` coordinates, so the agent can cite and navigate to exact evidence
- **Incremental** — ingesting a new paper adds it to the RAG corpus automatically
- **User-curated scope** — RAG runs over a specific collection, not the entire library; the user controls the knowledge boundary

## Planned Features

### Near-Term

| Feature | Description |
|---------|-------------|
| **YAML config** | User-configurable widget buttons, skill mappings, and note format. See [Customization](/project/customization). |
| **npm publish** | `npm install -g zotero-pair` for global CLI access without `npx` |
| **Annotation feed** | Incremental annotation stream — agent sees new highlights/notes in real-time |
| **Formula OCR** | Reconstruct LaTeX from CM-font character positions (currently possible from char data but not automated) |

### Mid-Term

| Feature | Description |
|---------|-------------|
| **RAG skill** | `zotero-pair-rag` — retrieval over Semantic Index notes with citation linking |
| **Cross-reference graph** | Shared citation analysis across collection — "papers X, Y, Z all cite [14]" |
| **Reading session export** | Export an annotated reading session (pages visited, time spent, highlights, agent explanations) as a report |
| **Custom note templates** | User-defined HTML templates for Catalogue and Semantic Index structure |

### Longer-Term

| Feature | Description |
|---------|-------------|
| **Zotero Sync compatibility** | Ensure generated notes sync cleanly across devices via Zotero Sync |
| **Multi-library support** | Handle group libraries, not just the user's personal library |
| **PDF annotation injection** | Write agent annotations back as native PDF annotations (not just Zotero annotations) |
