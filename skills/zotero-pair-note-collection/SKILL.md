---
name: zotero-pair-note-collection
description: Batch ingest all papers in a Zotero collection into Catalogue + Semantic Index notes.
metadata:
  version: 0.9.0
  prefix: "[ZP-Index]"
  tag: Agent-Summary
---

# Zotero Pair · Collection Batch Ingestion

## Step 1 — Get collection

```bash
npx zotero-pair collection
```

Lists items with `hasIndex` flag. Skip items where `hasIndex` is true (unless re-ingest requested).

If source is "reader" and paper belongs to multiple collections, ask the user which one. Use `--source sidebar` or `--key KEY` to be explicit.

## Step 2 — Ingest each paper

For each un-indexed item, follow the full `skills/zotero-pair-note/SKILL.md` protocol:

1. `npx zotero-pair ingest --key ITEM_KEY`
2. Batch page reads with `ingest-pages`
3. Build Catalogue + Semantic Index
4. Write with `ingest-write`

Use `npx zotero-pair notify --message "Processing N of M..."` between papers for progress.

## Step 3 — Done

```bash
npx zotero-pair notify --message "Indexed N papers in COLLECTION"
npx zotero-pair skill-done --skill zotero-pair-note-collection --message "Ingested N papers"
```
