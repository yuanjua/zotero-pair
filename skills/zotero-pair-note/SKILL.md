---
name: zotero-pair-note
description: Ingest a paper into Catalogue + Semantic Index child notes using full-paper Cornell synthesis, plus any extra tabs the user asks for. Use when the user says "index this paper", "make notes for this paper", "summarize this into Zotero", or "add an experiments note".
metadata:
  version: 2.1.0
  prefix: "[ZP-Index]"
  tag: Agent-Summary
---

# Zotero Pair · Deep Paper Ingestion & Knowledge Indexing

Ingest a single paper into Zotero as two structured, hyperlinked child notes (`[ZP-Index] Catalogue` and `[ZP-Index] Semantic Index`) for long-term human reading and RAG knowledge retrieval.

**Philosophy**: Write notes a researcher would actually *re-read*. Not a metric dump. Not a book report. Notes that make the reader *think* — that surface the tensions, the unresolved questions, the elegant insights that made this paper worth publishing.

---

## Hyperlink Protocol

All section, figure, table, and equation references in BOTH notes must use clickable `<a>` tags with `zotero://note/jump` URLs:

```html
<a href="zotero://note/jump?page=5&target=Figure%203">Fig. 3 (p.5)</a>
<a href="zotero://note/jump?page=4&target=Equation%202">Eq. (2) (p.4)</a>
<a href="zotero://note/jump?page=3&target=2.3%20TopK">§2.3 (p.3)</a>
```

Parameters: `page` (1-indexed, required — **use the anchors array**), `target` (URL-encoded label for scroll-to).

**Target precision rules:**
- Figures: use `Figure N` (not abbreviated `Fig N`) — matches the caption text exactly
- Tables: use `Table N`
- Equations: use `Equation N` or the numbered form `(N)`
- Sections: use the section number + first keyword, e.g. `2.3 TopK` or `A Optimization`

Do NOT use `data-*` or `href="#"` — Zotero strips them.

---

## Step-by-Step Protocol

### Step 1 — Paper Ingest (Metadata + Full Content in ONE call)

```bash
npx zotero-pair paper ingest --key ITEM_KEY --json
```

This single command returns everything needed for synthesis:
- Paper metadata (title, authors, date, DOI, tags)
- Table of contents / outline
- Existing notes (check if already indexed)
- **`anchors`** — ground-truth page locations for every figure, table, equation, and section heading
- Full markdown with `<!-- PAGE N -->` markers for page numbers

**CRITICAL: Use the `anchors` array for all hyperlink page numbers.** Do NOT guess page numbers from the markdown text. The anchors provide verified caption/heading locations:
```json
{"type": "figure", "label": "Figure 3", "page": 4}   → use page=4 in the jump URL
{"type": "section", "label": "2.3 TopK activation", "page": 3}  → use page=3
```

Use the `meta.key` from the response as `ITEM_KEY` in subsequent steps.

> **If you don't have the item key**: use `npx zotero-pair status` (for the currently open paper) or `npx zotero-pair collection view COLLECTION_KEY` (to list papers in a collection).

### Step 2 — Visual Inspection (Figures, Tables & Formulas)

```bash
npx zotero-pair paper capture --pages 4,7,9 --dir /tmp/zp-figures
```

Inspect images for ground-truth descriptions of architectures, charts, and derivations.

---

### Step 3 — Synthesize Two Notes

With the **complete paper** absorbed, write two notes:

---

#### Note A — `[ZP-Index] Catalogue`

A hyperlinked map of the paper. Every section, subsection, figure, table, equation, and algorithm linked to its PDF page.

```html
<h1>[ZP-Index] Catalogue</h1>
<p><b>Title:</b> {title}<br><b>Authors:</b> {creators}<br><b>Date:</b> {date} | {doi}</p>

<h2>Structure</h2>
<ol>
  <li><a href="zotero://note/jump?page=1">1. Introduction (p.1–2)</a></li>
  <li><a href="zotero://note/jump?page=3&target=Method">2. Method (p.3–6)</a>
    <ul>
      <li><a href="zotero://note/jump?page=3">2.1 Architecture (p.3–4)</a></li>
      <li><a href="zotero://note/jump?page=4&target=Eq%201">2.2 Formulation — Eq.(1)–(3) (p.4–5)</a></li>
    </ul>
  </li>
  <!-- ... complete outline ... -->
</ol>

<h2>Key Figures & Tables</h2>
<ul>
  <li><a href="zotero://note/jump?page=3&target=Fig%201">Fig. 1 — [descriptive title] (p.3)</a></li>
  <!-- ... all figures, tables, algorithms ... -->
</ul>
```

---

#### Note B — `[ZP-Index] Semantic Index`

**Genuine Cornell Note format.** Each section has three zones:

1. **Cue** (left-column question) — A thought-provoking question or prompt that tests recall and understanding. NOT "what was done" — instead, something like "Why can't convolution-based SSMs handle content-dependent filtering?" or "What breaks when you remove the selection mechanism?"

2. **Notes** (right-column substance) — The actual content: mechanisms, formulas, connections, evidence. Written in flowing prose with inline page refs, not as labeled bullet dumps.

3. **Summary** (bottom synthesis) — One sentence that captures the *insight*, not just restates the result. The sentence you'd quote in a talk.

```html
<h1>[ZP-Index] Semantic Index</h1>

<h2>The Core Problem</h2>
<p><b>↳ Why do efficient sequence models fail on language while succeeding on continuous signals?</b></p>
<p>All prior subquadratic models (S4, Hyena, linear attention) treat every input token identically because their dynamics are time-invariant — parameters (A, B, C) are fixed regardless of content. This works for audio and vision where local smoothness provides a useful inductive bias, but fails catastrophically on discrete data like language where content-dependent filtering is essential. The Selective Copying task (p.10) makes this concrete: S4 achieves only 18% accuracy because it cannot distinguish which tokens to remember vs. ignore. See <a href="zotero://note/jump?page=5&target=Section%203.1">Section 3.1 (p.5)</a>.</p>
<p><i>Time-invariance is the fundamental bottleneck — not model size, not training data, not architecture depth.</i></p>

<h2>The Key Idea</h2>
<p><b>↳ What is the minimal change that transforms SSMs from signal processors into general sequence models?</b></p>
<p>Make the recurrence parameters (Δ, B, C) functions of the input x. The step size Δ controls a continuous analog of gating: large Δ resets the hidden state (attend to current token), small Δ preserves it (ignore current token). Concretely, s_Δ(x) = Broadcast_D(Linear_1(x)) with τ_Δ = softplus, so the selection is a learned, input-dependent projection. This single change — from fixed parameters to input-dependent parameters — is what bridges the expressivity gap. The connection to RNN gating is made precise by <a href="zotero://note/jump?page=8&target=Theorem%201">Theorem 1 (p.8)</a>: when N=1, A=−1, B=1, the selective SSM reduces exactly to g_t = σ(Linear(x_t)), h_t = (1−g_t)h_{t−1} + g_t·x_t. See <a href="zotero://note/jump?page=5&target=Section%203.2">Section 3.2 (p.5)</a>.</p>
<p><i>Selection is not a new mechanism — it's the principled continuous-time foundation for what LSTMs discovered empirically.</i></p>

<h2>The Architecture</h2>
<p><b>↳ How does Mamba achieve the function of both attention AND MLP in a single block?</b></p>
<p>The Mamba block merges H3's SSM path with the Transformer's MLP into one homogeneous unit: Linear → Conv1D → selective SSM → gated multiply → Linear. The SSM branch handles sequence mixing (attention's role), while the gated multiplication provides nonlinear feature mixing (MLP's role). This is shown in <a href="zotero://note/jump?page=8&target=Fig%203">Fig. 3 (p.8)</a>, comparing H3 (SSM + separate MLP, 2N layers), Gated MLP, and Mamba (combined, N layers). Using SiLU activation and expansion factor E=2, two stacks match a Transformer's 12D² parameter budget. No attention, no KV-cache, no separate MLP layers.</p>
<p><i>Architectural simplicity is the byproduct: once selection handles content routing, you don't need attention as a separate module.</i></p>

<h2>The Hardware Trick</h2>
<p><b>↳ Selection makes SSMs input-dependent, which kills the convolution shortcut. How is this not slower?</b></p>
<p>The naïve approach materializes the full (B, L, D, N) state in GPU HBM — prohibitively expensive. The key insight: compute the recurrence in SRAM using kernel fusion, loading SSM parameters from slow HBM to fast SRAM once, doing discretization + recurrence there, and writing only the (B, L, D) output back. Intermediate states are recomputed during backprop instead of stored. This makes the fused selective scan use the same memory as FlashAttention, while allowing N to be 16× larger than prior methods. See <a href="zotero://note/jump?page=6&target=Algorithm%202">Algorithm 2 (p.6)</a> and <a href="zotero://note/jump?page=3&target=Fig%201">Fig. 1 (p.3)</a> for the memory hierarchy layout.</p>
<p><i>The algorithm is theoretically more expensive but practically faster — because modern hardware is bottlenecked by memory bandwidth, not FLOPs.</i></p>

<h2>The Evidence</h2>
<p><b>↳ Where exactly does Mamba match or beat Transformers, and where is the gap largest?</b></p>
<p>The strongest signal is long-context extrapolation: on Induction Heads (<a href="zotero://note/jump?page=10&target=Table%202">Table 2, p.10</a>), Mamba extrapolates perfectly to 1M+ tokens (4000× training length) where attention variants fail beyond 2×. On language modeling scaling laws (<a href="zotero://note/jump?page=10&target=Fig%204">Fig. 4, p.10</a>), Mamba-3B is the first attention-free model to match the Transformer++ training recipe at all scales from 125M to 1.3B on The Pile. It outperforms Pythia-3B by 4 points on commonsense reasoning and matches Pythia-7B quality with 5× higher inference throughput. The gap is largest on tasks requiring content-selective memory: Selective Copying accuracy is 97–99.8% vs 18–57% for LTI baselines (<a href="zotero://note/jump?page=10&target=Table%201">Table 1, p.10</a>).</p>
<p><i>Mamba doesn't just match Transformers — it wins precisely where attention's quadratic cost matters most: long sequences.</i></p>

<h2>Open Questions & Limitations</h2>
<p><b>↳ What can't Mamba do yet, and what would break the linear-time guarantee?</b></p>
<p>The paper does not evaluate on tasks requiring precise long-range copying (e.g., verbatim retrieval from 100K+ context), which is attention's strongest suit. The state dimension N=16 is small; scaling N may require new hardware-aware algorithms. The connection to attention (Theorem 1) holds only for N=1 — the general case remains open. Multi-modal and vision applications are unexplored. The absence of a KV-cache means Mamba cannot do efficient prompt caching for multi-turn dialogue the way Transformers can.</p>
<p><i>Linear-time modeling is solved for sequences; the frontier is whether selection can replace attention for tasks requiring explicit retrieval.</i></p>
```

**Format rules:**
- `<h2>` = topic heading — use descriptive keyword-rich labels (`"Hardware-Aware Parallel Scan"` not `"The Hardware Trick"`). These become chunk headings in the vector index and boost both semantic and keyword search.
- `<b>↳</b>` = the Cornell cue question (bold, indented arrow). **Write it as a question a researcher would actually search for** — this is the highest-recall signal in the RAG index. Not "What was done?" but "Why can't convolution-based SSMs handle content-dependent filtering?"
- Following `<p>` = flowing notes with inline hyperlinks and page refs. Include key domain terms naturally — these are the terms keyword search (BM25) will match.
- `<i>` final paragraph = the summary sentence (italic). Include the key insight AND the main concept term — this helps both human recall and vector search.

---

### Step 4 — Write Back & Complete

Write each note to its own file (HTML as shown above, or Markdown — both are accepted), then run `note complete` to validate, write both notes, index them in RAG, and signal done — all in ONE call:

```bash
# /tmp/zp-catalogue.html  → starts with <h1>[ZP-Index] Catalogue</h1>...
# /tmp/zp-semantic.html   → starts with <h1>[ZP-Index] Semantic Index</h1>...

# Optional: validate links, page bounds & LaTeX without writing anything
npx zotero-pair note create --key ITEM_KEY --catalogue-md /tmp/zp-catalogue.html --semantic-md /tmp/zp-semantic.html --dry-run

# Write + index + signal done in one call
npx zotero-pair note complete --key ITEM_KEY --catalogue-md /tmp/zp-catalogue.html --semantic-md /tmp/zp-semantic.html
```

Tags (`Agent-Summary`, `ZP-Catalogue`, `ZP-SemanticIndex`) and note titles are applied automatically. If Zotero is not running, the notes are queued in `~/.zpdb/pending-writes/`; flush them later with `npx zotero-pair note sync`.

### Extra tabs (only when the user wants them)

The default is the two notes above. Add more only if the user asks in this request ("also add an experiments note", "use all my tabs"):

1. `npx zotero-pair tab list --json` shows the tabs that exist, each with a `description` of what belongs in it. If the one they want is missing, create it first (`../zotero-pair-tabs/SKILL.md`).
2. Write one file per extra tab, following that tab's `description`. For "all my tabs", cover every custom tab.
3. Write everything in **one** call; `--tabs` accepts the built-in ids too:

```bash
npx zotero-pair note complete --key ITEM_KEY \
  --tabs catalogue=/tmp/zp-catalogue.html,semantic_index=/tmp/zp-semantic.html,experiments=/tmp/zp-experiments.md
```

---

## Quality Rules

1. **Read everything first**: Never write before absorbing the full paper.
2. **Cue questions must provoke thought**: "Why does X fail?" not "What is X?". The question should make a reader stop and think before looking at the answer.
3. **Write prose, not bullet dumps**: The notes column should read like a knowledgeable colleague explaining the paper over coffee — flowing, connected, with the important details woven in naturally.
4. **Numbers serve narrative**: Include exact metrics but embed them in explanatory context. Not "achieves 89.4% vs 85.6%" but "outperforms Model-Z by 3.8% on Dataset-A, with the gap widest in low-resource regimes where the inductive bias matters most."
5. **Summary sentences are insights, not restated results**: "Linear-time modeling is solved; the frontier is retrieval" — not "Mamba achieves good performance."
6. **Universal Hyperlinks**: Every figure, table, equation, algorithm, and section mention must be a clickable `zotero://note/jump` link.
7. **Page refs in running text**: Include `(p.N)` inline so RAG chunks retain page context after splitting.
8. **Page numbers**: Use the `page` number from the API response (the value returned by `paper pages`). If the API also returns a `pageLabel` that differs from `page`, note the label in the Catalogue header but always use `page` in hyperlink URLs. The jump handler resolves labels automatically.
9. **Formulas described, not just listed**: "The discretization (Eq. 4, p.3) maps continuous parameters to discrete via Ā=exp(ΔA)" — not just "Eq. (4): discretization."
10. **Figures/Tables: use the CAPTION page, not the reference page**: A text reference like "see Figure 3" on page 7 does NOT mean Figure 3 is on page 7. The figure is on the page where its **caption** appears (e.g., "Figure 3: (Architecture.)..." on page 8). Always verify by finding the caption text — it starts with "Figure N:", "Table N:", or "Algorithm N" followed by a description.
11. **Visual verification for key figures**: For important figures, use `paper capture --page N` to confirm the figure actually appears on that page before assigning it a page number.
12. **No LaTeX in Zotero notes**: Zotero does not render LaTeX. Use HTML entities (`&times;`, `&le;`, `&sum;`), Unicode symbols (`Δ`, `∑`, `→`, `∈`, `≥`), or `<sub>`/`<sup>` tags. Never use `$...$` or `\mathcal{}`.
13. **Minimum link density**: The Catalogue must have at least 2 hyperlinked entries per source page. A 30-page paper should have ≥60 links. If your catalogue is thin, you're missing sections, subsections, or figures.
