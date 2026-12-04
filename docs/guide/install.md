# Installation

## Prerequisites

| Requirement | Version | Notes |
|-------------|---------|-------|
| **Zotero** | 7.0+ (including 9/10 beta) | Must be running during use |
| **Node.js** | 18+ | For the CLI (`npx zotero-pair`) |
| **An AI agent** | Any | Cursor, Claude Code, Codex, OpenCode, or anything with shell access |
| **Python** | 3.11+ *(optional)* | Only for offline full-text extraction used by search; `rag setup` puts it in a private environment |

## One-line installer

Installs everything below in one go — the addon, [RAG search](/reference/rag) (sqlite-vector, PDF extractor, embedding model, with a self-test), and the agent skills. Safe to re-run: it updates the addon when a newer one is released and skips what is already in place.

::: code-group

```bash [macOS / Linux]
curl -fsSL https://raw.githubusercontent.com/yuanjua/zotero-pair/main/scripts/install.sh | bash
```

```powershell [Windows (PowerShell)]
irm https://raw.githubusercontent.com/yuanjua/zotero-pair/main/scripts/install.ps1 | iex
```

:::

Then restart Zotero, open a PDF, and run `npx zotero-pair doctor` — it checks every component and tells you how to fix anything missing.

::: details Installer options (environment variables)

| Variable | Effect |
|---|---|
| `ZP_SKIP_RAG=1` | Skip RAG search (the addon and CLI work without it; add it later with `npx zotero-pair rag setup`) |
| `ZP_NO_PYTHON=1` | RAG without the Python environment (full-text indexing then sees only pages near the viewport) |
| `ZP_MODEL=<id>` | Embedding model (default `hotchpotch/bekko-embedding-v1-a8m`, 124 MB, 100+ languages) — see [Embedding models](/reference/rag#embedding-models) |
| `ZP_SKIP_SKILLS=1` | Skip the agent skills |
| `ZP_PROFILE_DIR=<path>` | Zotero profile directory (default: auto-detected) |
| `ZP_XPI_URL=<url>` | Addon URL (default: latest GitHub release; `file://` works) |
| `ZP_CLI=<command>` | Command that runs the CLI (default `npx --yes zotero-pair`) |
| `ZP_VECTOR_URL=<url>` | Mirror for the sqlite-vector download |
| `HF_ENDPOINT=<url>` | Hugging Face mirror for the model download, e.g. `https://hf-mirror.com` |
| `ZPDB_DIR=<path>` | Where Zotero Pair keeps its data (default `~/.zpdb`) |

```bash
# Example: behind a network that cannot reach huggingface.co
HF_ENDPOINT=https://hf-mirror.com \
  curl -fsSL https://raw.githubusercontent.com/yuanjua/zotero-pair/main/scripts/install.sh | bash
```

:::

Prefer to do it step by step? Follow the steps below.

## Step 1 — Install the Zotero Pair Addon (manual)

### Download the release

1. Go to [Releases](https://github.com/yuanjua/zotero-pair/releases)
2. Download **`zotero-pair.xpi`** from the latest release
3. In Zotero: **Tools → Plugins → ⚙ gear icon → Install Plugin From File…**
4. Select the downloaded `.xpi` file
5. Click **Install** → **Restart Zotero**

After restart, the addon registers HTTP endpoints on `localhost:23119`. When you open a PDF, you'll see a small toolbar in the reader.

### Verify the addon works

```bash
npx zotero-pair ping
```

Expected:
```
Connected: yes, plugin zotero-pair v0.1.0, Zotero 7.x.x
```

::: tip No API keys, no Zotero settings
The addon communicates via HTTP on `localhost:23119` — the same port Zotero's browser connector uses. That server is on by default, so there is nothing to switch on in Zotero. No tokens, no configuration, no external services.
:::

::: warning Connection refused?
Make sure Zotero is running and the addon is enabled (**Tools → Plugins**). `ping` does not need a PDF to be open. See [Troubleshooting](/reference/troubleshooting) for more.
:::

## Step 2 — Add Skills to Your Agent

Skills teach your AI agent how to use Zotero Pair. Install them with one command:

```bash
npx skills add yuanjua/zotero-pair
```

This installs skill files for 75+ supported agents — Cursor, Claude Code, Codex, OpenCode, Copilot, agy, and more.

### Install for a specific agent

```bash
npx skills add yuanjua/zotero-pair -a cursor
npx skills add yuanjua/zotero-pair -a claude-code
npx skills add yuanjua/zotero-pair -a codex
```

### Install a single skill

```bash
npx skills add yuanjua/zotero-pair --skill zotero-pair-note
```

### Available skills

| Skill | What it does |
|-------|-------------|
| **`zotero-pair`** | Interactive reading assistant — explain content, search, navigate, annotate |
| **`zotero-pair-note`** | Deep paper ingest → Catalogue + Cornell Semantic Index with hyperlinks |
| **`zotero-pair-note-collection`** | Batch ingest entire collection + cross-paper literature matrix |
| **`zotero-pair-rag`** | Search across indexed papers — semantic, keyword, and hybrid queries |
| **`setup-rag`** | Set up RAG search — runs `rag setup`, helps pick an embedding model for your languages, verifies it |

## Step 3 — Use It

Open a PDF in Zotero, then tell your agent:

> "Index this paper" → agent runs `/zotero-pair-note`

> "What's on this page?" → agent runs `/zotero-pair`

> "Index all papers in this collection" → agent runs `/zotero-pair-note-collection`

### Quick CLI test

```bash
# What paper is open?
npx zotero-pair status

# Full paper metadata + content (best for ingestion)
npx zotero-pair paper ingest --key ITEM_KEY --json

# Paper metadata and structure only
npx zotero-pair paper view
```

---

## RAG Semantic Search

Local semantic + keyword search across your indexed papers — notes **and** full PDF text, with exact page numbers.

```bash
npx zotero-pair rag setup        # one command: extension, PDF extractor, embedding model, self-test
npx zotero-pair rag index        # index the open paper
npx zotero-pair rag search "attention mechanism architecture"
```

Or tell your agent *"Set up RAG search"* — it runs the same command through the `setup-rag` skill.

`rag setup` is idempotent and takes ~40 s on a fresh machine. Models, languages, configuration, mirrors/proxies and troubleshooting: **[RAG Search reference](/reference/rag)**.

---

## Compatibility

| Zotero Version | Status |
|----------------|--------|
| 7.0.x – 7.1.x | ✅ Fully supported |
| 9.0 beta | ✅ Supported |
| 10.0 beta | ✅ Supported |
| 6.x and below | ❌ Not supported |

| OS | CLI | RAG |
|----|-----|-----|
| macOS (Apple Silicon) | ✅ | ✅ |
| macOS (Intel) | ✅ | ✅ |
| Linux x86_64 | ✅ | ✅ |
| Linux ARM64 | ✅ | ✅ |
| Windows x86_64 | ✅ | ✅ |

---

## For Developers

::: details Debug Bridge (development only)

The [Debug Bridge](https://github.com/retorquere/zotero-better-bibtex/releases/tag/debug-bridge) addon (from the Better BibTeX project) is an **optional** developer tool that enables:

- **Arbitrary JavaScript execution** in Zotero's runtime
- **Hot-reload** of the addon without restarting Zotero
- **One-command reinstall of a fresh build** into a running Zotero (`npm run dev:reload`)

**Why it should NOT be used in production:**
1. It allows **arbitrary code execution** — any process on localhost can run JS in Zotero's privileged context
2. It's authenticated only by a plain-text bearer token stored in Zotero preferences
3. It can read/write your entire Zotero library, filesystem, and execute system commands via Zotero's privileged APIs
4. It's a security risk on shared machines or when untrusted software runs locally

**Users don't need Debug Bridge.** The Zotero Pair addon registers its own HTTP endpoints (`/zotero-pair/*`) that expose only the specific, safe operations agents need. No arbitrary code execution, no filesystem access.

Contributors: download, token, usage and troubleshooting are in the [Development Guide → Debug Bridge](/guide/development#debug-bridge).

:::
