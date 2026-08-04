# What is Zotero Pair?

A Zotero addon that lets **any** AI agent see what you're reading — no API keys, no external apps, no configuration. Install the addon, add the skills to your agent, and it can read alongside you.

## Bring Your Own Agent

There is no "Zotero Pair agent." You use yours — Cursor, Claude Code, agy, Codex, Copilot, or anything that can read a file and run shell commands. The addon exposes your Zotero reader state through local HTTP endpoints. The agent consumes them via a CLI wrapper and [skill files](https://github.com/vercel-labs/skills) that teach it what to do.

Install the skills with one command:

```bash
npx skills add yuanjua/zotero-pair
```

No API keys. No cloud service. No vendor lock-in. Your agent, your Zotero, your machine.

## Everything Stays in Zotero

Generated notes — the Catalogue (hyperlinked table of contents) and Semantic Index (compressed knowledge decomposition) — are **Zotero child items**. They live under the parent paper in your library with tags (`Agent-Summary`, `ZP-Catalogue`, `ZP-SemanticIndex`). They're searchable, exportable, and persistent. No external database, no separate app.

The notes contain clickable `zotero://note/jump?page=N` hyperlinks. Click a link in the note editor and the PDF reader jumps to that exact location — page-level or sub-page coordinate precision.

## Structured Notes, Not Summaries

Inspired by Andrej Karpathy's approach to paper notes and grounded in established methodology:

**Cornell Note-Taking System** — each section has a Cue (heading), Notes (body), and Summary (takeaway). Designed for retrieval: the cue is a machine-searchable anchor, the body answers specific questions, the takeaway compresses to one sentence.

**MIT "Big Picture" Synthesis** — notes answer three questions: *What was done?*, *How does it compare?*, *Why does it matter?* This produces notes that capture contribution context, not just content.

The result is a Semantic Index where every section is a self-contained knowledge unit with precise hyperlinks back into the PDF. Structured for both human review and [machine retrieval](/project/roadmap#rag-over-structured-summaries).

## How Users Interact

### 1. Skill in Chat

The most common. You tell your agent to use a skill:

> "Use `/zotero-pair-note` to ingest the paper I'm reading."

> "Use `/zotero-pair` — what's the loss function on this page?"

The agent reads the skill file, discovers the commands, and executes autonomously.

### 2. Widget Buttons

The addon injects a floating toolbar into the Zotero reader with buttons: **Index**, **Explain**, **Figure**. When an agent is connected via background pairing, clicking a button triggers the corresponding skill — no typing required.

### 3. Background Pairing

The agent holds a persistent long-poll connection. It reacts to page changes, text selection, and widget button clicks automatically. The Zotero widget shows a green "Agent Ready" dot.

## What the Agent Can Access

| Data | Source | Method |
|------|--------|--------|
| Current paper, page, selected text | Reader state | `Zotero.Reader.getByTabID()` |
| Text with bounding boxes per character | `_pdfPages[n].chars[]` | PDF.js internals |
| Citation and reference overlays | `_pdfPages[n].overlays[]` | PDF.js internals |
| Raster image detection | `getOperatorList()` opcodes 85-87 | pdf.js page proxy |
| PDF outline / bookmarks | `_primaryView._outline` | PDF.js internals |
| Item metadata, annotations, notes | Zotero database | `Zotero.Items`, `Zotero.Collections` |
| Viewport screenshot (base64 PNG) | Canvas capture | Reader iframe |
| Collection items with index status | Library + tag scan | `getChildItems()` + `[ZP-Index]` prefix |
| Real-time events | Event buffer | HTTP long-polling |

## License

Zotero is [AGPL-3.0](https://www.gnu.org/licenses/agpl-3.0.html). Addons that hook into Zotero's internal APIs are derivative works. Zotero Pair is therefore licensed under **AGPL-3.0-or-later**. See [LICENSE](https://github.com/yuanjua/zotero-pair/blob/main/LICENSE).
