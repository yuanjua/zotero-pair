---
name: zotero-pair-note
description: Ingest a paper into Catalogue + Semantic Index child notes using batched page reads.
metadata:
  version: 0.9.0
  prefix: "[ZP-Index]"
  tag: Agent-Summary
---

# Zotero Pair · Paper Ingestion

Builds two child notes: `[ZP-Index] Catalogue` and `[ZP-Index] Semantic Index`.

## Hyperlink format

```html
<a href="zotero://note/jump?page=5&target=Fig%203">Fig. 3 (p.5)</a>
```

## Step 1 — Metadata

```bash
npx zotero-pair ingest
```

Returns title, authors, abstract, totalPages, outline, existingNotes, annotations. If an existing `[ZP-Index]` note exists, abort unless re-ingest requested.

## Step 2 — Read pages in batches of 8

```bash
npx zotero-pair ingest-pages --from 1 --to 8
npx zotero-pair ingest-pages --from 9 --to 16
```

Continue until `hasMore` is false.

**Visual content check** — after each batch, scan page text for:
- Figures/diagrams ("Fig.", "Figure", sparse text indicating image region)
- Tables (aligned columns, "Table N")
- Formulas (math symbols, "Eq. (N)")

For any page with these, **screenshot that page**:
```bash
npx zotero-pair navigate N
npx zotero-pair screenshot --save /tmp/zp-page-N.png
```
Use the screenshot to produce accurate descriptions of visual content.

After each batch, **immediately update** the Catalogue and Semantic Index.

## Step 3 — Notes structure

### Note A — `[ZP-Index] Catalogue`

Navigable TOC linking sections, figures, tables to PDF locations.

```html
<h1>[ZP-Index] Catalogue</h1>
<p><b>Title:</b> {title}<br><b>Authors:</b> {creators}<br><b>Date:</b> {date}</p>
<h2>Structure</h2>
<ol>
  <li><a href="zotero://note/jump?page=1">Abstract (p.1)</a></li>
</ol>
<h2>Figures & Tables</h2>
<ul>
  <li><a href="zotero://note/jump?page=4&target=Fig%201">Fig. 1 — overview (p.4)</a></li>
</ul>
```

### Note B — `[ZP-Index] Semantic Index`

Per section: What was done, How it compares, Why it matters, Takeaway.

```html
<h1>[ZP-Index] Semantic Index</h1>
<h2>Abstract</h2>
<p>Core motivation, method, result.</p>
<p><b>Takeaway:</b> One-sentence conclusion.</p>
```

## Step 4 — Write

```bash
echo '{
  "parentKey": "KEY",
  "prefix": "[ZP-Index]",
  "tag": "Agent-Summary",
  "deleteExisting": true,
  "notes": [
    { "html": "<h1>[ZP-Index] Catalogue</h1>...", "extraTags": ["ZP-Catalogue"] },
    { "html": "<h1>[ZP-Index] Semantic Index</h1>...", "extraTags": ["ZP-SemanticIndex"] }
  ]
}' | npx zotero-pair ingest-write
```

## Step 5 — Done

```bash
npx zotero-pair skill-done --skill zotero-pair-note --message "Catalogue + Semantic Index created"
```

## Rules
- Each `<h2>` section under ~300 words
- Preserve exact dataset names, metrics, equations
- Hyperlink all figure/table/citation references
- Screenshot mandatory for pages with figures, tables, or formulas
