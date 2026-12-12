# What is Zotero Pair?

Zotero Pair lets you use any AI agent (Cursor, Claude Code, Codex, OpenCode) as a research assistant while reading papers in Zotero.

**Install one addon. Your agent can now see what you're reading.**

## What Can It Do?

### 📝 Deep Paper Indexing
Tell your agent "index this paper" and it creates two structured notes inside Zotero:

- **Catalogue** — hyperlinked table of contents linking every section, figure, equation, and table to its PDF page
- **Semantic Index** — Cornell+MIT knowledge decomposition: What was done? How does it compare? Why does it matter?

Every reference is a clickable `zotero://note/jump` hyperlink that takes you to the exact page.

### 📚 Collection Batch Processing
Tell your agent "index this collection" and it processes every paper, plus generates a cross-paper **Comparative Literature Matrix** with benchmark comparisons.

### 🔍 Semantic Search (RAG)
Once papers are indexed — your agent-written notes **and** the full PDF text, with exact page numbers — search across your entire library, in English or Chinese/Japanese/Korean and other languages. Everything runs locally; setup is one command (`npx zotero-pair rag setup`, see [RAG Search](/reference/rag)).

```bash
npx zotero-pair rag search "attention mechanism with linear complexity"
```

Or let the agent search and navigate for you — one command:

```bash
npx zotero-pair rag locate "gating theorem for selective SSM"
# → Found: "Mamba" p.8 (score: 0.033) ✓ Navigated
```

### 💬 Interactive Reading
While reading, ask your agent questions about the current page, figure, or equation. The agent reads the same content you see and responds in context.

## How It Works

```
You reading in Zotero          Your AI agent
┌──────────────────┐          ┌──────────────────┐
│  PDF Reader       │  HTTP    │  Cursor / Claude  │
│  Open paper       │◄────────│  Code / Codex     │
│  Select text      │────────►│                    │
│  See annotations  │         │  Uses skills to    │
│                   │         │  read, search,     │
│  Notes appear     │         │  annotate, index   │
│  in your library  │         │                    │
└──────────────────┘          └──────────────────┘
```

1. **You** open a PDF in Zotero
2. **Your agent** calls CLI commands (`npx zotero-pair status`, `paper view`, etc.)
3. **The addon** responds with paper content, metadata, page text
4. **Your agent** generates structured notes, searches, or answers questions
5. **Notes stay in Zotero** — searchable, exportable, hyperlinked, version-controlled

## Key Principles

- **Agent-agnostic**: Works with any tool that can run shell commands
- **Everything stays in Zotero**: Notes are Zotero items, not external files
- **Non-intrusive**: Agent reads silently by default — only navigates when you ask
- **Version-safe**: Notes are auto-versioned (`v1`, `v2`, `v3`…). Old versions never deleted
- **Local-first**: All data stays on your machine. No cloud services, no API keys

## Getting Started

1. [Install the addon](/guide/install) (2 minutes)
2. Add skills to your agent: `npx skills add yuanjua/zotero-pair`
3. Open a paper in Zotero
4. Tell your agent: "Index this paper"
