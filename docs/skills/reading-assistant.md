# Skill: Reading Assistant

**Skill file**: `skills/zotero-pair/SKILL.md`

The interactive reading skill. The agent sees your current page, selected text, and viewport — and answers questions about the paper you're reading.

## Invoking

In your agent chat:

> Use `/zotero-pair` — explain the method on this page.

> Read `skills/zotero-pair/SKILL.md`. What's the loss function in this paper?

> `/zotero-pair` — find where "self-attention" is discussed.

The agent reads the skill file, checks your reader state, and responds using the text and structure it can access.

## What the Agent Does

The skill instructs the agent to:

1. **Check reader state** — which paper, which page, any selected text (selected text = implicit question)
2. **Read surrounding text** — sliding window centered on your scroll position
3. **Search if needed** — silent full-text search inside the PDF (it never moves your view); the agent navigates only when you ask it to show you something
4. **Capture pages for figures** — off-screen page render, so your viewport stays where it is
5. **Cross-reference** — related papers by shared tags and collections, and [semantic search](/reference/rag) over everything you have indexed

## Example Session

**You**: "What does equation 3 mean?"

The agent:
- Runs `status` → you're on page 5 of the current paper
- Runs `paper context --chars 3000` → gets text around your position including the equation
- Detects CM-font math characters → recognizes the equation is text-extractable
- Explains the loss function with reference to the paper's notation

**You**: "Show me Figure 1"

The agent:
- Runs `paper search "Figure 1"` → finds it on page 3 without touching your view
- Runs `ui jump 3` → takes you there, since you asked to be shown
- Runs `paper capture 3 --save /tmp/fig1.png` → renders the page
- Analyzes the image and explains the architecture diagram

**You** (selects text "contrastive learning" in Zotero):

The agent:
- Runs `status` → sees `selectedText: "contrastive learning"`
- Runs `paper context` → gets the paragraph containing the selection
- Explains how contrastive learning is used in this paper's method

## When to Use

- Explaining content on the current page
- Finding where something is discussed in the paper
- Asking about figures, tables, or equations
- Understanding how this paper relates to others in your library
- Any interactive question about the open paper
