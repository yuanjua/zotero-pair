---
name: zotero-pair-note
description: Ingest the currently viewing paper (or paper by item key) into two hyperlinked child notes — a Catalogue and a Cornell+MIT Semantic Index.
metadata:
  version: 0.7.0
  prefix: "[ZP-Index]"
  tag: Agent-Summary
---

# Zotero Pair · Single Paper Note Ingestion

Ingest a single paper into Zotero as two structured child notes (`[ZP-Index] Catalogue` and `[ZP-Index] Semantic Index`) for RAG retrieval and human reading.

**Trigger when asked**: "ingest this paper", "note this paper", "index this paper", "build paper index", "zotero-pair-note".

---

## Hyperlink Protocol

All page references in BOTH notes must use clickable `<a>` tags with `zotero://note/jump` URLs. Clicking jumps Zotero's PDF reader to the exact page and sub-page coordinate:

```html
<!-- Basic page jump -->
<a href="zotero://note/jump?page=5&target=Fig%203">Fig. 3 (p.5)</a>

<!-- Pixel-precise coordinate jump -->
<a href="zotero://note/jump?page=5&target=Fig%203&y=450&x=54&w=500&h=200">Fig. 3 (p.5)</a>
```

**URL Parameters**:
- `page` — 1-indexed page number (REQUIRED)
- `target` — URL-encoded label to search/highlight after jump (e.g. `Fig%203`, `Table%201`, `Eq%202`)
- `y/x/w/h` — PDF coordinates from line bounding boxes (optional, for pixel-precise scroll)

**Rules**:
- All `page` values are **1-indexed** (page 1 = first page). Use `pages[].page` directly from API responses.
- To get bounding boxes for key elements: run `npx zotero-pair pagetext --page N --detail lines` and extract `rect: [x1, y1, x2, y2]`.
- Do NOT use `data-*` attributes or `href="#"` — Zotero's editor strips them.

---

## Step-by-Step Protocol

### Step 1 — Extract Paper Data

```bash
# Ingest currently viewing paper:
npx zotero-pair ingest

# Or ingest paper by specific item key:
npx zotero-pair ingest --key KEY
```

**Response JSON**:
- `meta`: `{ key, title, creators, date, abstract, doi, tags }`
- `totalPages`: total pages count
- `outline`: `[{ title, pageIndex, depth }]`
- `pages`: `[{ page, text, citations }]`
- `existingNotes`: `[{ key, title, tags, isAgentNote }]`

**Duplicate Check**: If `existingNotes` has a note title starting with `[ZP-Index]`, the paper is already indexed. Abort unless re-ingest is requested.

### Step 2 — Generate Catalogue + Semantic Index

Process all pages in one single pass. Generate **two HTML strings**:

#### Note A — `[ZP-Index] Catalogue`
Navigable table of contents linking every major section, figure, and table directly to its PDF location.

```html
<h1>[ZP-Index] Catalogue</h1>
<p><b>Title:</b> {title}<br><b>Authors:</b> {creators}<br><b>Date:</b> {date}</p>

<h2>Structure</h2>
<ol>
  <li><a href="zotero://note/jump?page=1">Abstract & Introduction (p.1–2)</a></li>
  <li><a href="zotero://note/jump?page=3&target=Related%20Work">Related Work (p.3)</a></li>
  <li><a href="zotero://note/jump?page=4">Method (p.4–6)</a>
    <ul>
      <li><a href="zotero://note/jump?page=5&target=Eq%202&y=380">Loss function — Eq.(1)–(3)</a></li>
    </ul>
  </li>
</ol>

<h2>Key Figures & Tables</h2>
<ul>
  <li><a href="zotero://note/jump?page=4&target=Fig%201&y=200">Fig. 1 — Model Pipeline (p.4)</a></li>
  <li><a href="zotero://note/jump?page=7&target=Table%201&y=500">Table 1 — Experimental Results (p.7)</a></li>
</ul>
```

#### Note B — `[ZP-Index] Semantic Index`
Compressed decomposition following **Cornell Note-Taking + MIT Synthesis** methodology:

1. **Cue** (`<h2>` heading) — machine-retrievable section anchor
2. **Notes** (body) — answers three core MIT questions:
   - *What was done / measured?*
   - *How does it compare to prior work / alternatives?*
   - *Why does it matter (causal mechanism)?*
3. **Summary** (bold **Takeaway**) — single-sentence conclusion

```html
<h1>[ZP-Index] Semantic Index</h1>

<h2>Abstract</h2>
<p>Summary of core motivation, method, and primary experimental result...</p>
<p><b>Takeaway:</b> One-sentence key takeaway.</p>

<h2>Method — Architecture Overview</h2>
<p><b>What:</b> Description of architecture with citation links <a href="zotero://note/jump?page=2&target=%5B14%5D">[14] (p.2)</a>.</p>
<p><b>How it compares:</b> Advantages over baseline methods.</p>
<p><b>Key equation:</b> L = (1/N) * sum(...) — <a href="zotero://note/jump?page=2&target=Eq%201">Eq.(1) (p.2)</a></p>
<p><b>Takeaway:</b> Why this design achieves superior generalization.</p>
```

**Constraints**:
- Keep each `<h2>` section under ~300 words.
- Preserve exact dataset names, metric values, equations, and constants.
- Hyperlink all figure/table/citation references.

### Step 3 — Write Back Notes

Pipe the generated notes back to Zotero using `ingest-write`:

```bash
echo '{
  "parentKey": "PARENT_KEY_FROM_META",
  "prefix": "[ZP-Index]",
  "tag": "Agent-Summary",
  "deleteExisting": true,
  "notes": [
    { "html": "<h1>[ZP-Index] Catalogue</h1>...", "extraTags": ["ZP-Catalogue"] },
    { "html": "<h1>[ZP-Index] Semantic Index</h1>...", "extraTags": ["ZP-SemanticIndex"] }
  ]
}' | npx zotero-pair ingest-write
```

### Step 4 — Confirm Completion

```bash
npx zotero-pair skill-done --skill zotero-pair-note --message "Catalogue + Semantic Index created"
```

---

## Checklist
- [ ] `parentKey` matches `meta.key` from Step 1
- [ ] Catalogue title is `[ZP-Index] Catalogue`
- [ ] Semantic Index title is `[ZP-Index] Semantic Index`
- [ ] Every section, figure, and table link uses `zotero://note/jump?page=N...`
- [ ] Semantic Index uses Cornell structure (Cue, Notes with What/How/Why, Takeaway)
- [ ] Executed `skill-done` upon completion
