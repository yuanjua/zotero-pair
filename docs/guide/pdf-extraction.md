# PDF Extraction Deep Dive

Zotero's PDF.js maintains structured page data beyond rendered pixels. This page documents what data is available, how to detect content types, and when vision (screenshots) is required.

## Character Layer: `_pdfPages[n].chars[]`

Each character entry contains:

| Field | Type | Description |
|-------|------|-------------|
| `u` | string | Unicode character |
| `rect` | `[left, top, right, bottom]` | Bounding box in PDF coordinates |
| `fontSize` | number | Size in points |
| `fontName` | string | Font identifier (e.g., `MKUPJR+NimbusRomNo9L-Regu`, `AQPNAQ+CMMI10`) |
| `baseline` | number | Baseline y-coordinate |
| `rotation` | number | Glyph rotation |
| `bold` | boolean | Bold flag |
| `italic` | boolean | Italic flag |

This is the primary data source: full text with exact positions, sizes, and font metadata for every character on every page.

## Citation Overlays: `_pdfPages[n].overlays[]`

Zotero detects citations and references natively:

- `type: "citation"` — inline citations (`[1]`, `[14, 15]`)
- `type: "reference"` — bibliography entries
- Each overlay includes `word[]` with the constituent characters

No heuristic detection needed — Zotero provides this directly.

## Content Type Detection

### Equations — CM Font Families

LaTeX-typeset PDFs use Computer Modern math fonts. The `fontName` field is the detection signal:

| Font | Content |
|------|---------|
| `CMMI*` | Math italic variables: *x*, *y*, *α*, *β* |
| `CMSY*` | Symbols: ×, −, ≥, ∈, ∪ |
| `CMR*` | Digits, parentheses, `=` |
| `CMEX*` | Large operators: Σ, ∫, ∏ |

A cluster of characters exclusively using CM fonts indicates an equation. Spatial layout encodes structure:

| Structure | Detection |
|-----------|-----------|
| Subscript | `fontSize < baseline_fontSize` AND higher `y` (PDF coords inverted) |
| Superscript | `fontSize < baseline_fontSize` AND lower `y` |
| Fraction | Numerator/denominator at different y-levels sharing x-range |
| Summation limits | Small-font chars above/below Σ glyph (CMEX font) |

**Example reconstruction**: `L_{mse} = \frac{1}{S \times N} \sum_{i=1}^{S \times N} (g(f(s_i)) - s_i)^2`

Detected from: `L` (CMMI10, baseline) + `mse` (CMMI7, below) → subscript; `1` (CMR10, above center) / `S×N` (below) → fraction; Σ (CMEX10) → summation; `2` (CMR7, above `)`) → superscript.

### Tables — Line Operation Counts

Tables produce many path-drawing operations (borders, rules). Detection heuristic: page has >50 line operations in its operator list AND zero `paintImageXObject` operators. Cell contents are regular chars positioned within the grid structure.

### Raster Images — Operator List

```js
const ops = await pdfPage.getOperatorList();
for (let i = 0; i < ops.fnArray.length; i++) {
  if (ops.fnArray[i] >= 85 && ops.fnArray[i] <= 87) {
    // paintImageXObject (85), paintInlineImageXObject (86), paintImageMaskXObject (87)
    // This page contains raster images — needs screenshot
  }
}
```

Image position and size come from the preceding `transform` operator (code 12): `[a, b, c, d, tx, ty]` where `tx, ty` is position and the matrix encodes scale.

## Decision Matrix

| Content | Extractable as text? | Method |
|---------|---------------------|--------|
| Body text | Yes | `chars[]` with standard fonts |
| Inline math (`α=0.4`) | Yes | CM font chars in text flow |
| Display equations | Yes | Pure CM-font y-bands |
| Tables | Yes | `chars[]` within line-operation grid |
| Citations | Yes | `overlays[]` with type `"citation"` |
| Figure captions | Yes | Text chars adjacent to figure region |
| Raster figures | **No** | `paintImageXObject` in operator list |
| Color-coded plots | **No** | Pixel data only |
| Scanned pages | **No** | Few chars, image-heavy |
| Vector diagrams | Partially | Drawing ops available but not semantically meaningful |
| Complex matrices | Yes (with effort) | Char positions encode structure; needs spatial reconstruction |

## Real-World Page Analysis

Typical analysis of a 4-page conference paper:

| Page | Images | Math Chars | Line Ops | Total Chars | Verdict |
|------|--------|-----------|----------|-------------|---------|
| 1 | 0 | 0 | 2 | ~5000 | Pure text — `paper context` suffices |
| 2 | 0 | 94 | 4 | ~4800 | Equations — text-extractable via CM fonts |
| 3 | **1** | 38 | 2 | ~3300 | **Figure — requires `paper capture`** |
| 4 | 0 | 168 | 170 | ~5900 | Tables — text extractable (line ops = borders) |

Typical 10-page paper: 2-3 pages need vision, the rest are fully text-extractable.

## CLI Access

```bash
# Line-level text with bounding boxes
npx zotero-pair paper page 3 --detail lines

# Citation overlays
npx zotero-pair paper citations --page 3

# Render page 3 off-screen (figure pages) — the reader's viewport never moves
npx zotero-pair paper capture 3 --save /tmp/p3.png

# What the reader is showing right now
npx zotero-pair paper screenshot --save /tmp/view.png
```

`paper page --detail lines` returns `rect: [x1, y1, x2, y2]` per line — these coordinates are used in `zotero://note/jump?page=3&y=Y` hyperlinks for sub-page precision navigation.

## Full-Text Search Without the Reader

The extraction above needs Zotero running with the paper open. For [semantic search](/reference/rag) the CLI additionally extracts every page of every PDF **offline** (PyMuPDF, set up once with `zp rag setup`) and indexes it page by page, so results can cite an exact page. See [RAG Search](/reference/rag#what-gets-indexed) for how the two sources are combined.
