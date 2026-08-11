---
name: zotero-pair-explain
description: Explain the current page content in the user's Zotero PDF reader.
---

# Zotero Pair · Explain Page

## Protocol

1. Get page context:
```bash
npx zotero-pair context --chars 2000
```

2. If `selectedText` is present, explain that selection. Otherwise explain the full page.

3. **Visual content check** — scan the text for signs of:
   - **Figures/diagrams**: mentions like "Fig.", "Figure", or sparse text regions
   - **Tables**: column headers, aligned numbers, "Table N"
   - **Formulas**: math symbols, "Eq. (N)", garbled LaTeX-like fragments

   If ANY of these appear on the page, **take a screenshot**:
   ```bash
   npx zotero-pair screenshot --save /tmp/zp-explain.png
   ```
   Use the screenshot to accurately describe visual elements that text alone cannot represent.

4. Structure output:
   - **Summary** — what this section is about (1–2 sentences)
   - **Key points** — bullet list of main claims or findings
   - **Terminology** — define domain-specific terms that appear

5. Signal done:
```bash
npx zotero-pair skill-done --skill zotero-pair-explain --message "Page explained"
```

## Rules
- Keep under 500 words
- Preserve exact numbers, equations, and dataset names
- Screenshot is mandatory when figures, tables, or formulas are present on the page
