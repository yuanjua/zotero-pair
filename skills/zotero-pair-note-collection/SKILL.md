---
name: zotero-pair-note-collection
description: Batch ingest all papers in a collection and generate both per-paper indexes and a cross-paper comparative literature matrix. Use when the user says "index this collection", "summarize everything in this folder", "make notes for all these papers", or "compare the papers in my X collection".
metadata:
  version: 1.1.0
  prefix: "[ZP-Index]"
  tag: Agent-Summary
---

# Zotero Pair · Collection Batch Ingestion & Comparative Matrix

Batch ingest all papers within a Zotero collection, building individual structured notes for each paper and synthesizing a unified **Cross-Paper Comparative Literature Matrix**.

**Philosophy**: A collection of papers is more than a list. Synthesize the **technological lineage, benchmark trade-offs, and open research frontiers** across the entire collection.

---

## Protocol

### Step 1 — Inspect Collection Scope

```bash
# List collections (with item counts and indexed status):
npx zotero-pair collection list

# Items in a collection; --unindexed keeps only papers without [ZP-Index] notes.
# With no key it uses the sidebar/reader collection.
npx zotero-pair collection view COLLECTION_KEY --unindexed --json
```

Take the collection the user named (match by name in `collection list`); if they said "this collection", use the one `collection view` returns when run with no key. Ask only if several collections match the name.

---

### Step 2 — Ingest Individual Papers (SOP Execution)

For each unindexed paper, execute the full protocol in `../zotero-pair-note/SKILL.md`:

```bash
# For each paper key K:
npx zotero-pair paper ingest --key K --json
# (Synthesize Catalogue + Semantic Index from the returned metadata + markdown;
#  write them to /tmp/zp-cat-K.html and /tmp/zp-sem-K.html — Markdown or HTML both work)
npx zotero-pair note complete --key K \
  --catalogue-md /tmp/zp-cat-K.html --semantic-md /tmp/zp-sem-K.html \
  --message "Indexed paper N of M: TITLE"
```

If the user also wants extra tabs on every paper ("…and an experiments note for each"), add `--tabs` to that `note complete` as described in `../zotero-pair-note/SKILL.md` ("Extra tabs"), creating the tab once beforehand with `../zotero-pair-tabs/SKILL.md`.

---

### Step 3 — Synthesize Cross-Paper Literature Matrix

After all individual papers have `[ZP-Index]` notes, extract their semantic summaries and construct a unified **Comparative Synthesis Document**:

#### Structure of `[ZP-Collection] Literature Synthesis & Matrix`:

1. **Executive Collection Summary**: The common research objective uniting these papers (e.g. *Self-Supervised Pretraining for Multi-Parametric Medical MRI*).
2. **Technological Lineage & Method Taxonomy**:
   - Classify the papers into paradigm clusters (e.g. *Masked Autoencoding, Contrastive Learning, Multi-Modal Distillation*).
3. **Cross-Paper Benchmark Comparison Matrix**:
   A structured markdown/HTML table comparing:
   - **Paper & Year**
   - **Core Innovation / Architectural Paradigm**
   - **Pre-Training Corpus / Dataset Scale**
   - **Primary Benchmark Metric** (e.g. *BraTS Dice, ImageNet Top-1*)
   - **Key Limitation / Computational Trade-off**
4. **Macro Evolution & Future Directions**:
   - How methodologies evolved across the papers.
   - Remaining collective bottlenecks and unaddressed clinical/computational challenges.

---

### Step 4 — Save Collection Synthesis Note & Finalize

Write the synthesis to a Markdown/HTML file and attach it as a child note of the collection's primary benchmark paper, then signal completion:

```bash
npx zotero-pair note create --key PRIMARY_PAPER_KEY --body-file /tmp/zp-matrix.md \
  --title "[ZP-Collection] Literature Synthesis & Matrix" --extra-tags ZP-Collection --index
npx zotero-pair ui toast "All N papers indexed + Cross-Paper Matrix generated"
npx zotero-pair ui done "Ingested N papers with literature matrix" --skill zotero-pair-note-collection
```

---

## Strict Rules
- **No shortcutting single-paper quality**: Every paper must have full Catalogue + Cornell/MIT Semantic Index.
- **Quantitative matrix mandatory**: Cross-paper table must compare exact metrics and baseline deltas.
- **Robust error handling**: If one paper's PDF fails or is a scanned document, log the error, toast warning, and proceed to the next paper without crashing the batch.
- **No concurrent agents on overlapping paper sets**: Running multiple agents on the same collection simultaneously creates race conditions and duplicate notes. Process papers sequentially within one agent session.
