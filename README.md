# Zotero Pair

[![CI](https://github.com/yuanjua/zotero-pair/actions/workflows/ci.yml/badge.svg)](https://github.com/yuanjua/zotero-pair/actions/workflows/ci.yml)
[![License: AGPL v3](https://img.shields.io/badge/license-AGPL--3.0--or--later-blue.svg)](LICENSE)

**Bring your own agent to Zotero.** Any AI agent that can run a shell command can see what you are reading, explain it, write structured notes into your library, and search every paper you own — with no API keys and nothing leaving your machine.

[Documentation](https://yuanjua.github.io/zotero-pair) · [Releases](https://github.com/yuanjua/zotero-pair/releases) · [CLI reference](https://yuanjua.github.io/zotero-pair/reference/cli)

---

### Installation

```bash
# macOS / Linux
curl -fsSL https://raw.githubusercontent.com/yuanjua/zotero-pair/main/scripts/install.sh | bash
```

```powershell
# Windows (PowerShell)
irm https://raw.githubusercontent.com/yuanjua/zotero-pair/main/scripts/install.ps1 | iex
```

That installs the Zotero addon, the `zp` command, local search and the agent skills. It is safe to re-run, which is also how you update. Then **restart Zotero**, open a PDF, and check everything:

```bash
npx zotero-pair doctor
```

Requirements: Zotero 7 or newer, Node.js 18+, and — only for full-text search — Python 3.11+, which `rag setup` keeps in its own virtual environment. Options, the step-by-step route and uninstalling are in the [install guide](https://yuanjua.github.io/zotero-pair/guide/install).

### What you get

| | |
|---|---|
| **A reader your agent can see** | Current page, selected text, outline, figures, citations and annotations — read-only by default, and it never moves your viewport unless you ask. |
| **Notes that stay in your library** | Skills write a *Catalogue* and a *Semantic Index* (Cornell-style) as ordinary Zotero child notes with clickable page links. They are yours; they survive uninstalling this project. |
| **Local semantic search** | Hybrid vector + keyword search over those notes **and the full PDF text**, with exact page numbers. Multilingual (100+ languages) out of the box. Runs offline after setup. |
| **Works when Zotero is closed** | The CLI falls back to reading your library read-only, and queues note writes until Zotero is back. |

```
 your agent ──shell──▶  zp CLI  ──HTTP :23119──▶  Zotero + Zotero Pair addon
 (Cursor, Claude Code,   │                          (reader state, notes, PDF text)
  Codex, OpenCode …)     │
                         └──▶ ~/.zpdb  — local RAG index (SQLite + sqlite-vector + FTS5),
                                          embedding model, private Python for PDF extraction
```

The addon adds endpoints to the local server Zotero already runs for its browser connector. The `zp` CLI (`zotero-pair` is the same command) turns them into agent-friendly commands with JSON output and stable exit codes. Skills teach agents when and how to call it.

### Using it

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
| `/zotero-pair-tabs` | Add, rename or remove your own note tabs, in plain language |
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

Every command takes `--json`; exit codes are `0` ok · `1` runtime · `2` usage · `3` Zotero not reachable · `4` missing dependency · `5` validation.

### Privacy

Everything runs on your machine. The addon serves only on `127.0.0.1`. Setting up search downloads three things once — the sqlite-vector extension (GitHub), `pymupdf4llm` (PyPI) and the embedding model (Hugging Face; mirror via `HF_ENDPOINT`) — after which search works offline. No telemetry, no API keys, no cloud index. How well the search works, measured: [RAG reference](https://yuanjua.github.io/zotero-pair/reference/rag#embedding-models).

### Developing Zotero Pair

```bash
git clone https://github.com/yuanjua/zotero-pair.git && cd zotero-pair
npm ci
npm run build:all          # CLI → dist/, addon → dist/zotero-pair.xpi
npm run typecheck && npm test
npm run install:addon      # your build into Zotero, through the real installer
```

The [development guide](https://yuanjua.github.io/zotero-pair/guide/development) covers the layout, hot-reloading the addon into a running Zotero, and the end-to-end test: [`ci.yml`](.github/workflows/ci.yml) installs the latest Zotero on Linux, macOS and Windows, loads the freshly built addon into a clean profile, and drives the real CLI against it — `rag setup`, notes, full-text indexing, page-accurate search, the offline queue.

### Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md). Coding agents working in this repository: [AGENTS.md](AGENTS.md).

### Licensing

[AGPL-3.0-or-later](LICENSE). Zotero is AGPL-licensed and add-ons that hook into its internals are derivative works.
