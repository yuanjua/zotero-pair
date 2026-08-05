# Installation

## Prerequisites

| Requirement | Version | Why |
|-------------|---------|-----|
| Zotero | 7.0+ | The addon uses `Zotero.Server.Endpoints`, bootstrapped extension format, and PDF.js reader internals only available in 7+ |
| Node.js | 18+ | The CLI uses native `fetch()` (Node 18+) |
| An AI agent | Any | Cursor, Claude Code, agy, Codex, Copilot, or anything that can read files and run shell commands |

## Step 1 — Install the Zotero Addon

### Option A: Download the release (recommended)

1. Go to [Releases](https://github.com/yuanjua/zotero-pair/releases)
2. Download `zotero-pair.xpi` from the latest release
3. In Zotero: **Tools → Plugins → gear ⚙️ → Install Add-on From File...**
4. Select the downloaded `.xpi`
5. Restart Zotero when prompted

### Option B: Build from source

```bash
git clone https://github.com/yuanjua/zotero-pair.git
cd zotero-pair
npm install
npm run build
```

Then install `dist/zotero-pair.xpi` via **Tools → Plugins** as above.

After restart, the addon registers HTTP endpoints on Zotero's built-in server (`localhost:23119`). A floating toolbar widget appears in the PDF reader.

## Step 2 — Add Skills to Your Agent

### Using `npx skills` (recommended)

The [`skills`](https://github.com/vercel-labs/skills) CLI installs skill files to 75+ supported agents — Cursor, Claude Code, Codex, Copilot, agy, OpenCode, and more.

```bash
# Install all Zotero Pair skills to your agents
npx skills add yuanjua/zotero-pair

# Install to a specific agent
npx skills add yuanjua/zotero-pair -a cursor

# Install a specific skill only
npx skills add yuanjua/zotero-pair --skill zotero-pair-note
```

This symlinks the skill files into your agent's skill directory. The agent automatically discovers and can use them.

### Manual installation

Clone the repo and reference the skill files directly:

```bash
git clone https://github.com/yuanjua/zotero-pair.git
```

Then tell your agent to read a skill file:
- **Cursor**: "Read `path/to/zotero-pair/skills/zotero-pair/SKILL.md`"
- **Claude Code**: "Use the skill at `skills/zotero-pair/SKILL.md`"
- **agy**: `agy -p "Read skills/zotero-pair-note/SKILL.md and index this paper"`

## Step 3 — Verify

```bash
npx zotero-pair status
```

Expected output:
```json
{
  "plugin": "zotero-pair",
  "version": "0.4.0",
  "connected": true,
  "endpoints": ["/zotero-pair/status", "/zotero-pair/reader", "..."]
}
```

If you get `connection refused`: Zotero isn't running or the addon didn't load. See [Troubleshooting](/reference/troubleshooting).

## Available Skills

After installation, these skills are available in your agent:

| Skill | Command | Description |
|-------|---------|-------------|
| `zotero-pair` | `/zotero-pair` | Interactive reading assistant — explain, search, navigate |
| `zotero-pair-note` | `/zotero-pair-note` | Single paper → Catalogue + Semantic Index notes |
| `zotero-pair-note-collection` | `/zotero-pair-note-collection` | Batch ingest entire collection |
| `zotero-pair-connect` | `/zotero-pair-connect` | Background pairing with widget buttons |

## Development Mode

::: details For contributors modifying the addon source

Create a proxy file so Zotero loads directly from your source directory:

```bash
# macOS
echo "/path/to/zotero-pair/addon" > \
  ~/Library/Application\ Support/Zotero/Profiles/*.default/extensions/zotero-pair@zotero-pair.dev

# Linux
echo "/path/to/zotero-pair/addon" > \
  ~/.zotero/zotero/*.default/extensions/zotero-pair@zotero-pair.dev
```

Restart Zotero. Hot-reload via **Tools → Developer → Run JavaScript**:

```js
const old = { id: ZoteroPair.id, version: ZoteroPair.version, rootURI: ZoteroPair.rootURI };
ZoteroPair.shutdown(); delete ZoteroPair;
Services.scriptloader.loadSubScript(old.rootURI + 'zotero-pair.js?' + Date.now());
ZoteroPair.init(old);
```

:::
