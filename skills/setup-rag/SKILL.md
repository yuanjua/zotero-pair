---
name: setup-rag
description: Set up semantic + keyword search across the user's papers (RAG) with one command, and verify it works. Use when the user says "set up search across my papers", "make my papers searchable", "install semantic search", or when `rag stats` / `rag search` fails because search is not set up.
---

# Zotero Pair · RAG Setup

Set up local semantic + keyword search across the user's papers. Everything runs on their machine. One command does the installation; run it, verify, and index the first paper. Don't ask the user to do any of it by hand.

## Step 0 — Already set up?

```bash
npx zotero-pair rag stats
```

If this prints the index summary, search is ready: skip to Step 4 to index what is missing. If it fails, continue.

## Step 1 — Pick the model (default: don't ask)

The default, `hotchpotch/bekko-embedding-v1-a8m` (124 MB), handles 100+ languages and measured best overall. **Use it unless the user named a model or asked for the smallest download; do not interview them about languages.** Changing the model later only means re-indexing (`rag set-model` + `rag reindex`):

| The user… | Use | Why |
|---|---|---|
| Doesn't care / mixed or non-English papers / cross-lingual search | the default | Measured 100% on Chinese retrieval and at least as good as the English-only model on English |
| Reads English only and wants the smallest download | `Xenova/all-MiniLM-L6-v2` (86 MB) | Smallest; weak on any other language |
| Wants the most widely validated multilingual model | `Xenova/multilingual-e5-small` (448 MB) | Larger and about half as fast |

Other supported models: `Xenova/paraphrase-multilingual-MiniLM-L12-v2`, `onnx-community/granite-embedding-97m-multilingual-r2-ONNX`. Details and measurements: `npx zotero-pair rag models` and the RAG reference in the docs.

## Step 2 — Run the setup

```bash
npx zotero-pair rag setup                                   # default model (bekko, 124 MB)
npx zotero-pair rag setup --model Xenova/multilingual-e5-small   # chosen model (saved as the default)
```

It is idempotent and prints one line per step: the sqlite-vector extension, `pymupdf4llm` in a private Python environment (for full-paper text), the model download (one-time, 124 MB by default), and an end-to-end self-test. Takes about 40 seconds on a fresh machine. Do **not** download or install the pieces by hand.

Useful flags: `--no-python` (skip the PDF extractor), `--force` (re-download the extension).

Exit code `0` = ready. Exit code `4` = a required step failed; the output names the step and the fix:

| Failure | What to do |
|---|---|
| sqlite-vector download failed | GitHub unreachable → set `ZP_VECTOR_URL` to a mirror URL, or follow the docs' manual install, then re-run |
| Model download failed / very slow | Set `HF_ENDPOINT=https://hf-mirror.com` and re-run (Node ignores `HTTPS_PROXY` for this download) |
| "Python 3.11+ not found (saw python3 = 3.9.6)", `import pymupdf4llm` fails (Python too new), or "could not create venv" | Install Python 3.12 or 3.13 (macOS: `brew install python`; Windows: python.org; Debian/Ubuntu: `sudo apt install python3 python3-venv`) and re-run — or accept `--no-python` (then full text only covers pages near the viewport) |
| Self-test failed | Run `npx zotero-pair doctor` and report its output |

## Step 3 — Verify

```bash
npx zotero-pair doctor
npx zotero-pair rag stats
```

Expect every check ✓ and `RAG Index: 0 papers, 0 sources, 0 chunks (model: …)`.

## Step 4 — Index the first paper

```bash
npx zotero-pair rag index
```

This indexes the open paper's `[ZP-Index]` notes (if any) **and** its full PDF text with exact page numbers. If the paper has no notes yet, the full text is still searchable; suggest `/zotero-pair-note` for the richer Cornell notes. To index a whole collection: `npx zotero-pair rag index-collection --key COLLECTION_KEY`.

## Which tabs are searched

Every note tab is searched unless it was created with `--no-rag`. `npx zotero-pair tab list` shows `rag=on/off` per tab; to change it, see `../zotero-pair-tabs/SKILL.md`.

## Changing the model later

```bash
npx zotero-pair rag set-model Xenova/multilingual-e5-small
npx zotero-pair rag reindex
```

Until `rag reindex` finishes, vector search ignores vectors made by the old model (keyword search keeps working); `rag stats` shows how many chunks are waiting.

## Reference

Everything about install, configuration (`~/.zpdb/config.json`, `ZPDB_DIR`, `HF_ENDPOINT`), data layout, maintenance and troubleshooting is in the docs: https://yuanjua.github.io/zotero-pair/reference/rag
