# Installation

## Requirements

| | |
|---|---|
| **Zotero** | 7 or newer, beta included. Start it once so it creates its profile |
| **Node.js** | 18+ |
| **Python** | 3.11+ *(optional)* — only for full-text extraction in search; `rag setup` keeps it in a private environment |
| **An AI agent** | Anything with shell access — Cursor, Claude Code, Codex, OpenCode… |

## One-line installer

::: code-group

```bash [macOS / Linux]
curl -fsSL https://raw.githubusercontent.com/yuanjua/zotero-pair/main/scripts/install.sh | bash
```

```powershell [Windows (PowerShell)]
irm https://raw.githubusercontent.com/yuanjua/zotero-pair/main/scripts/install.ps1 | iex
```

:::

Four steps. Each one is idempotent, so running the installer again is also how you update.

| | Step | What it does |
|---|---|---|
| 1 | **Addon** | Puts `zotero-pair.xpi` in your Zotero profile. Zotero enables it the next time it starts |
| 2 | **Command** | `npm install -g` of the release tarball: the `zp` and `zotero-pair` commands (the same program) |
| 3 | **Search** | `npx zotero-pair rag setup` — [local semantic search](/reference/rag): sqlite-vector, PDF extractor, embedding model, with a self-test |
| 4 | **Skills** | `npx skills add` — teaches your agents when and how to call the command |

Then **restart Zotero**, open a PDF, and check everything:

```bash
npx zotero-pair doctor
```

`doctor` checks every component and says how to fix whatever is missing.

::: tip The one Zotero setting the installer touches
Zotero leaves an add-on disabled when it was dropped into the profile folder instead of installed from its own Plugins window, until you approve it by hand. To save you that step, the installer adds a single line to `user.js` in your profile: `user_pref("extensions.autoDisableScopes", 14)` — Zotero's default of 15 without the profile folder. Nothing else about Zotero changes. If you would rather not have it, use the [step-by-step route](#step-by-step), which needs no setting.
:::

::: details Installer options (environment variables)

| Variable | Effect |
|---|---|
| `ZP_SKIP_RAG=1` | Skip search (the addon and CLI work without it; add it later with `npx zotero-pair rag setup`) |
| `ZP_NO_PYTHON=1` | Search without the Python environment (full-text indexing then sees only pages near the viewport) |
| `ZP_MODEL=<id>` | Embedding model (default `hotchpotch/bekko-embedding-v1-a8m`, 124 MB, 100+ languages) — see [Embedding models](/reference/rag#embedding-models) |
| `ZP_SKIP_SKILLS=1` | Skip the agent skills |
| `ZP_PROFILE_DIR=<path>` | Zotero profile directory (default: auto-detected) |
| `ZP_XPI_URL=<url>` | Addon to install (default: the latest release; a `file://` URL or, on Windows, a path works) |
| `ZP_CLI_PKG=<spec>` | What step 2 installs (default: the latest release tarball; any `npm install -g` argument works) |
| `ZP_CLI=<command>` | An already-installed CLI to use instead of step 2 — for testing an unreleased build |
| `ZP_VECTOR_URL=<url>` | Mirror for the sqlite-vector download |
| `HF_ENDPOINT=<url>` | Hugging Face mirror for the model download, e.g. `https://hf-mirror.com` |
| `ZPDB_DIR=<path>` | Where Zotero Pair keeps its data (default `~/.zpdb`) |

```bash
# Example: behind a network that cannot reach huggingface.co
HF_ENDPOINT=https://hf-mirror.com \
  curl -fsSL https://raw.githubusercontent.com/yuanjua/zotero-pair/main/scripts/install.sh | bash
```

:::

## Step by step

The same four steps by hand.

1. **Addon** — download `zotero-pair.xpi` from [Releases](https://github.com/yuanjua/zotero-pair/releases). In Zotero: **Tools → Plugins → ⚙ → Install Plugin From File…**, pick the file, confirm, and restart Zotero if it asks.
2. **Command** — `npm install -g https://github.com/yuanjua/zotero-pair/releases/latest/download/zotero-pair.tgz`
3. **Skills** — `npx skills add yuanjua/zotero-pair` (all your agents), or add `-a cursor`, `-a claude-code`, `-a codex` for one. `--skill zotero-pair-note` installs a single skill.
4. **Search** *(optional)* — `npx zotero-pair rag setup`

## Verify

```bash
npx zotero-pair ping
```

```
Connected: yes, plugin zotero-pair v0.1.0, Zotero 7.x.x
```

The addon talks to the local server Zotero already runs for its browser connector (`127.0.0.1:23119`, on by default), so there is no token, setting or external service. `ping` does not need a PDF to be open.

::: warning Connection refused, or the addon is disabled?
Make sure Zotero is running and **Tools → Plugins** lists Zotero Pair as enabled. More in [Troubleshooting](/reference/troubleshooting).
:::

Then open a PDF and tell your agent *"Index this paper"*, *"What's on this page?"* or *"Search my papers for …"*. The [skills](/skills/reading-assistant) take it from there.

## Uninstall

**Tools → Plugins → Zotero Pair → Remove**, then `npm uninstall -g zotero-pair`, and delete `~/.zpdb` to drop the search index and model. The notes the skills wrote are ordinary Zotero notes and stay in your library.

## Compatibility

| Zotero | Status |
|---|---|
| 7 – 11 (releases and betas) | ✅ Supported — CI runs the latest release on every push |
| 6 and older | ❌ Not supported |

| OS | CLI | Search |
|---|---|---|
| macOS (Apple Silicon, Intel) | ✅ | ✅ |
| Linux (x86_64, ARM64) | ✅ | ✅ |
| Windows (x86_64) | ✅ | ✅ |

## For developers

Building from source, the end-to-end test and the Debug Bridge are in the [Development guide](/guide/development).
