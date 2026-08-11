---
name: zotero-pair
description: Pair any AI agent with Zotero — explain, annotate, search, and build knowledge notes from papers.
---

# Zotero Pair

```bash
npx zotero-pair status   # verify connection
```

## Skills (load the one you need)

| Skill | When |
|---|---|
| `skills/zotero-pair/SKILL.md` | Interactive — explain, search, navigate, annotate |
| `skills/zotero-pair-note/SKILL.md` | Ingest a paper into Catalogue + Semantic Index notes |
| `skills/zotero-pair-note-collection/SKILL.md` | Batch ingest a collection |
| `skills/zotero-pair-connect/SKILL.md` | Background button-click listener |

## Quick Commands

| Command | Purpose |
|---|---|
| `reader` | Current paper, page, selected text |
| `context --chars N` | Page text + N chars of neighbors |
| `pagetext --page N` | Single page text |
| `screenshot --save f.png` | Viewport image |
| `search --query "…"` | Find + navigate |
| `outline` | PDF table of contents |
| `navigate N` | Jump to page |
| `annotate --text "…"` | Add annotation |
| `ingest` | Paper metadata + outline |
| `ingest-pages --from N --to M` | Page text batch (max 8) |

All page numbers are 1-indexed. Add `--json` to any command for raw JSON.
