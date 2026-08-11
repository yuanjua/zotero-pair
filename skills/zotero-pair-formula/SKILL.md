---
name: zotero-pair-formula
description: Extract and explain equations or formulas from the current page.
---

# Zotero Pair · Formula Explanation

## Protocol

1. Extract text with line detail:
```bash
npx zotero-pair pagetext --page N --detail lines
```

2. Identify equation regions (math symbols, "Eq. (N)", numbered formulas).

3. **Always screenshot** — math rendering is frequently garbled in text extraction:
```bash
npx zotero-pair screenshot --save /tmp/zp-formula.png
```
   Use the screenshot as ground truth; cross-check against extracted text.

4. For each equation:
   - **Equation** — LaTeX or readable notation
   - **Variables** — define every symbol
   - **Purpose** — what it computes and why
   - **Connection** — how it fits the method or results

5. Signal done:
```bash
npx zotero-pair skill-done --skill zotero-pair-formula --message "Formula explained"
```

## Rules
- Always screenshot for formulas — text extraction often garbles math symbols
- Always define variables — don't assume the reader knows notation
