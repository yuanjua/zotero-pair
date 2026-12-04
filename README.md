# Zotero Pair

**Bring your own agent to Zotero.** Any AI agent that can run a shell command can see what you are reading, explain it, write structured notes into your library, and search every paper you own — with no API keys and nothing leaving your machine.

[![CI](https://github.com/yuanjua/zotero-pair/actions/workflows/ci.yml/badge.svg)](https://github.com/yuanjua/zotero-pair/actions/workflows/ci.yml)
[![License: AGPL v3](https://img.shields.io/badge/license-AGPL--3.0--or--later-blue.svg)](LICENSE)

[Documentation](https://yuanjua.github.io/zotero-pair) · [Releases](https://github.com/yuanjua/zotero-pair/releases) · [RAG reference](https://yuanjua.github.io/zotero-pair/reference/rag)

---

## What you get

| | |
|---|---|
| **A reader your agent can see** | Current page, selected text, outline, figures, citations and annotations — read-only by default, and it never moves your viewport unless you ask. |
| **Notes that stay in your library** | Skills write a *Catalogue* and a *Semantic Index* (Cornell-style) as ordinary Zotero child notes with clickable page links. They are yours; they survive uninstalling this project. |
| **Local semantic search** | Hybrid vector + keyword search over those notes **and the full PDF text**, with exact page numbers. Multilingual (100+ languages) out of the box. Runs offline after setup. |
| **Works when Zotero is closed** | The CLI falls back to reading your library read-only, and queues note writes until Zotero is back. |

## How it fits together

```
 your agent ──shell──▶  zp CLI  ──HTTP :23119──▶  Zotero + Zotero Pair addon
 (Cursor, Claude Code,   │                          (reader state, notes, PDF text)
  Codex, OpenCode …)     │
                         └──▶ ~/.zpdb  — local RAG index (SQLite + sqlite-vector + FTS5),
                                          embedding model, private Python for PDF extraction
```

The addon adds endpoints to the local server Zotero already runs for its browser connector. The `zp` CLI (`zotero-pair` is the same command) turns them into agent-friendly commands with JSON output and stable exit codes. Skills teach agents when and how to call it.

## Install

### One line — addon, search and skills

```bash
# macOS / Linux
curl -fsSL https://raw.githubusercontent.com/yuanjua/zotero-pair/main/scripts/install.sh | bash
```

```powershell
# Windows (PowerShell)
irm https://raw.githubusercontent.com/yuanjua/zotero-pair/main/scripts/install.ps1 | iex
```

It installs the Zotero addon, sets up local search (sqlite-vector, PDF extractor, embedding model — with a self-test), and installs the agent skills. It is safe to re-run. Then **restart Zotero**, open a PDF, and check everything:

```bash
npx zotero-pair doctor
```

Options (skip search, pick another model, mirrors, custom profile…) are in the [install guide](https://yuanjua.github.io/zotero-pair/guide/install).

### Step by step

1. **Addon** — download `zotero-pair.xpi` from [Releases](https://github.com/yuanjua/zotero-pair/releases), then in Zotero: *Tools → Plugins → ⚙ → Install Plugin From File…*
2. **Skills** — `npx skills add yuanjua/zotero-pair` (all your agents) or add `-a cursor` for one.
3. **Search** *(optional)* — `npx zotero-pair rag setup`

Requirements: Zotero 7 or newer, Node.js 18+, and (for full-text search) Python 3.11+, which `rag setup` isolates in its own virtual environment.

## Use it

Ask your agent in plain language — the skills do the rest:

> *"Use /zotero-pair to explain what I'm looking at."*
> *"Ingest this paper with /zotero-pair-note."*
> *"Across my library, which papers ablate the learning-rate warm-up? Cite pages."*

| Skill | What it does |
|---|---|
| `/zotero-pair` | Interactive reading assistant — explain, search, navigate, annotate |
| `/zotero-pair-explain` · `-figure` · `-formula` · `-find` | Focused help for the current passage, figure, equation, or "where is X?" |
| `/zotero-pair-note` | Ingest a paper into Catalogue + Semantic Index child notes |
| `/zotero-pair-note-collection` | Batch-ingest a collection and build a cross-paper comparison matrix |
| `/zotero-pair-rag` | Search the whole library with citations |
| `/zotero-pair-tabs` | Add, rename, re-icon or remove your own note tabs, in plain language |
| `/setup-rag` | Guided search setup |
| `/zotero-pair-connect` | Background pairing with the in-reader buttons |

Or call the CLI yourself:

```bash
npx zotero-pair status                                  # what is open, which page
npx zotero-pair paper read                              # full paper as Markdown with page markers
npx zotero-pair rag index-collection                    # index a collection (notes + full PDF text)
npx zotero-pair rag search "why do latents die" --limit 5
npx zotero-pair rag search "TopK" --mode fts            # exact words, equations, names
```

Every command takes `--json`; exit codes are `0` ok · `1` runtime · `2` usage · `3` Zotero not reachable · `4` missing dependency · `5` validation. The full list is in the [CLI reference](https://yuanjua.github.io/zotero-pair/reference/cli).

## Local search, measured

Each paper is indexed page by page (so a hit names its page) and the search fuses meaning with keywords. Default model: [`bekko-embedding-v1-a8m`](https://huggingface.co/hotchpotch/bekko-embedding-v1-a8m) — 124 MB, about 27 chunks/s on a laptop CPU.

| Test | Metric | Result |
|---|---|---|
| English: a 12-word excerpt with 30% of the words dropped, keyword mode (`--mode fts`) | right page in top 5 | 100% |
| Same, hybrid mode (the default) | right page in top 5 | 90% |
| Chinese passage found from a Chinese query (8 passages) | top 1 | 100% |
| Chinese passage found from an *English* query | top 1 | 100% |

Small samples, single run — treat differences under ~10 points as noise (the previous English-only default scored 25% on the cross-language test). Methods, other models, and caveats: [RAG reference](https://yuanjua.github.io/zotero-pair/reference/rag).

## Privacy

Everything runs on your machine. The addon serves only on `127.0.0.1`. Setting up search downloads three things once — the sqlite-vector extension (GitHub), `pymupdf4llm` (PyPI) and the embedding model (Hugging Face; mirror via `HF_ENDPOINT`) — after which search works offline. No telemetry, no API keys, no cloud index.

## Development

```bash
git clone https://github.com/yuanjua/zotero-pair.git && cd zotero-pair
npm ci
npm run build:all          # CLI → dist/, addon → dist/zotero-pair.xpi
npm run typecheck && npm test
npm run docs:dev           # documentation site on :5173
```

To iterate on the addon inside a running Zotero, see [Development](https://yuanjua.github.io/zotero-pair/guide/development) (uses the Better BibTeX *Debug Bridge*, a developer-only tool that is not part of any release).

**Continuous integration** ([`ci.yml`](.github/workflows/ci.yml)) runs on Linux, macOS and Windows:

- **Unit tests** — typecheck, the test suite (including the real sqlite-vector extension), both builds, and the package contents.
- **End-to-end** — installs the latest Zotero, sideloads the freshly built addon into a clean profile, creates a paper with a PDF through Zotero's connector API, then drives the real CLI: `rag setup`, note write/read, full-text indexing, page-accurate searches, and the offline queue. Run it yourself: `npm run e2e:install-zotero && npm run e2e` (see the development guide).

## License

[AGPL-3.0-or-later](LICENSE). Zotero is AGPL-licensed and add-ons that hook into its internals are derivative works.
