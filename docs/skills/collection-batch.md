# Skill: Collection Batch

**Skill file**: `skills/zotero-pair-note-collection/SKILL.md`

Batch ingestion. The agent applies the [Paper Notes](/skills/paper-notes) skill to every un-indexed paper in a Zotero collection.

## Invoking

> Use `/zotero-pair-note-collection` to ingest all papers in this collection.

> Read `skills/zotero-pair-note-collection/SKILL.md`. Index the collection I have selected.

## How It Works

1. The agent reads the sidebar-selected collection with `collection view --unindexed` (your explicit choice — [why sidebar-first?](/reference/api#collection-resolution-order))
2. For each paper where `hasIndex: false`:
   - Extracts full paper text
   - Generates Catalogue + Semantic Index
   - Writes notes back as child items
   - Sends progress notification to Zotero: "Indexed 3/10..."
3. Papers with `hasIndex: true` are skipped (already have `[ZP-Index]` notes)
4. Completion notification in Zotero UI

## Multi-Collection Papers

A paper can belong to multiple Zotero collections. `collection view` returns per-item `collections[]` showing all memberships:

```json
{
  "key": "ABC12345",
  "title": "Example Paper Title...",
  "hasIndex": false,
  "collections": [
    {"key": "COL1AAAA", "name": "Deep Learning"},
    {"key": "COL2BBBB", "name": "Self-Supervised Learning"}
  ]
}
```

The sidebar selection determines which collection is ingested. If the agent detects `source: "reader"` (sidebar not selected), it prompts you to click the desired collection in Zotero's left panel.

## When to Use

- Literature review preparation: index all papers in a topic collection
- Thesis writing: generate structured summaries for your reference collection
- Lab reading group: batch-process the shared collection
- Any time you want every paper in a folder to have navigable, searchable notes

## Performance

~30-60s per paper (dominated by LLM generation). The agent reports progress via Zotero toast notifications between papers.
