# Zotero Pair

**Bring your own agent to Zotero.** Install one addon. Any AI agent can now see what you're reading — no API keys, no external apps, no configuration.

[Documentation](https://yuanjua.github.io/zotero-pair) · [Releases](https://github.com/yuanjua/zotero-pair/releases) · [Skills Directory](https://skills.sh)

---

## What is this?

A Zotero 7+ addon that exposes your reader state (current page, selected text, PDF structure, annotations, collections) through local HTTP endpoints. AI agents consume them via a CLI wrapper and skill files.

Generated notes — Catalogue and Semantic Index with clickable hyperlinks — are Zotero child items. They stay in your library forever.

## Install

### 1. Zotero addon

Download `zotero-pair.xpi` from [Releases](https://github.com/yuanjua/zotero-pair/releases), then in Zotero: **Tools → Plugins → ⚙️ → Install Add-on From File...**

### 2. Agent skills

```bash
# Install to all your agents (Cursor, Claude Code, Codex, 75+ supported)
npx skills add yuanjua/zotero-pair

# Or install to a specific agent
npx skills add yuanjua/zotero-pair -a cursor
```

### 3. Verify

```bash
npx zotero-pair status
```

## Skills

| Skill | What it does |
|---|---|
| `/zotero-pair` | Interactive reading assistant — explain content, search, navigate |
| `/zotero-pair-note` | Ingest paper → Catalogue + Semantic Index child notes |
| `/zotero-pair-note-collection` | Batch ingest all papers in a collection |
| `/zotero-pair-connect` | Background pairing with widget buttons |

## Usage

Tell your agent to use a skill:

> "Use `/zotero-pair-note` to ingest the paper I'm reading."

> "Use `/zotero-pair` — what's the method in this paper?"

Or use the in-Zotero widget buttons for hands-free interaction when background-paired.

## Build from source

```bash
git clone https://github.com/yuanjua/zotero-pair.git
cd zotero-pair
npm install
npm run build          # builds CLI + zotero-pair.xpi
npm run docs:dev       # local docs at http://localhost:5173
```

## License

[AGPL-3.0-or-later](LICENSE) — Zotero is AGPL-3.0; addons that hook into its internals are derivative works.
