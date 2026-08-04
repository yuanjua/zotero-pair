---
name: zotero-pair-note-collection
description: Batch ingest ALL papers in the user-selected collection into hyperlinked Catalogue and Semantic Index notes.
metadata:
  version: 0.8.0
  prefix: "[ZP-Index]"
  tag: Agent-Summary
---

# Zotero Pair · Collection Batch Ingestion

Batch ingest all papers within a Zotero collection into structured child notes (`[ZP-Index] Catalogue` and `[ZP-Index] Semantic Index`).

**Trigger when asked**: "ingest this collection", "note all papers in collection", "index collection", "batch ingest collection", "zotero-pair-note-collection".

---

## Workflow Protocol

### Step 1 — Identify the Target Collection

The `collection` command reads the **user's sidebar selection** by default.
If the user hasn't selected one, it falls back to the current paper's collection.

```bash
npx zotero-pair collection
```

Check the `source` field in the response:
- `"source": "sidebar"` — user explicitly selected this collection in the sidebar (preferred)
- `"source": "reader"` — inferred from the open paper's collection
- `"source": "explicit"` — you passed `--key`

**If source is "reader"** and the paper belongs to multiple collections, ask the user which collection they want. They can select it in the Zotero sidebar, then you re-run `npx zotero-pair collection`.

Each item also includes a `collections` array showing all collections it belongs to.

**Response JSON**:
```json
{
  "collectionKey": "XZ5FEZWU",
  "collectionName": "multi-model ssl",
  "source": "sidebar",
  "itemCount": 5,
  "items": [
    {
      "key": "CNDH5UAD",
      "title": "Learning Generalizable 3D Medical Image Representations...",
      "creators": "Yunhe Gao...",
      "date": "2026-03-14",
      "hasIndex": false,
      "collections": [{"key": "N49MZGR2", "name": "SSL Weights"}]
    }
  ]
}
```

You can also force source: `--source sidebar` (only sidebar) or `--source reader` (only paper).

### Step 2 — Iterate and Ingest Each Paper

For each item in `items`:
1. If `hasIndex` is `true` (and force re-ingest is not requested), skip to avoid duplicate work.
2. If `hasIndex` is `false`:
   - Extract paper content:
     ```bash
     npx zotero-pair ingest --key ITEM_KEY
     ```
   - Generate `[ZP-Index] Catalogue` and `[ZP-Index] Semantic Index` notes using the Cornell + MIT synthesis rules from `zotero-pair-note`.
   - Write back notes to Zotero:
     ```bash
     echo '{
       "parentKey": "ITEM_KEY",
       "prefix": "[ZP-Index]",
       "tag": "Agent-Summary",
       "deleteExisting": true,
       "notes": [
         { "html": "<h1>[ZP-Index] Catalogue</h1>...", "extraTags": ["ZP-Catalogue"] },
         { "html": "<h1>[ZP-Index] Semantic Index</h1>...", "extraTags": ["ZP-SemanticIndex"] }
       ]
     }' | npx zotero-pair ingest-write
     ```

### Step 3 — Report Progress and Complete

After processing all items in the collection:

```bash
# Send toast notification to Zotero UI:
npx zotero-pair notify --headline "Collection Ingest Complete" --message "Indexed N papers in collection COLLECTION_NAME"

# Signal completion to re-enable UI buttons:
npx zotero-pair skill-done --skill zotero-pair-note-collection --message "Ingested N papers in collection COLLECTION_NAME"
```

---

## Tips
- Always check `hasIndex` in `items[]` so you skip already-indexed papers unless the user asks for a forced re-ingest.
- For each paper, follow all note formatting and jump hyperlink guidelines from `zotero-pair-note`.
- Use `notify` between papers if the collection is large so the user sees progress in Zotero.
