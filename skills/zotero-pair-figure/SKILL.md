---
name: zotero-pair-figure
description: Analyze a visible figure, diagram, or plot in the user's Zotero PDF reader.
---

# Zotero Pair · Figure Analysis

## Protocol

1. Get page text for caption/labels:
```bash
npx zotero-pair pagetext --page N
```

2. **Always screenshot** — figures are inherently visual:
```bash
npx zotero-pair screenshot --save /tmp/zp-figure.png
```

3. Analyze:
   - **Type** — bar chart, architecture diagram, scatter plot, etc.
   - **Key observations** — patterns, trends, comparisons
   - **Caption context** — connect to figure caption from text

4. Signal done:
```bash
npx zotero-pair skill-done --skill zotero-pair-figure --message "Figure analyzed"
```

## Rules
- Always screenshot for figures — text extraction cannot represent visual content
- If multiple figures visible, describe all of them
