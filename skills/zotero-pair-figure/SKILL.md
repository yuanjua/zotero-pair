---
name: zotero-pair-figure
description: Analyze a visible figure, diagram, chart, or plot with cross-referenced text grounding and rigorous visual inspection.
---

# Zotero Pair · Deep Figure & Visual Artifact Analysis

Analyze figures, architecture diagrams, benchmark plots, and visual artifacts with ground-truth cross-referencing between the visual image and the paper's text discussion.

**Philosophy**: Never do shallow "image captioning". Connect the visual data directly to the paper's core claims, baseline comparisons, and statistical findings in the text.

---

## Protocol

### Step 1 — Context & Text Cross-Referencing

Figures cannot be understood in isolation. First retrieve both the caption and the **main text discussion** referencing this figure:

```bash
# 1. Get current page text and caption:
npx zotero-pair paper page --page N

# 2. Locate the exact body paragraphs discussing this figure:
npx zotero-pair paper search "Figure N"
```

### Step 2 — Offscreen Visual Inspection

Capture the page containing the figure offscreen (without disturbing user reading):

```bash
npx zotero-pair paper capture --page N --save /tmp/zp-figure.png
```
*(Use `paper screenshot` instead only if the user is already viewing the figure on their active viewport)*

### Step 3 — Structured Academic Synthesis

Synthesize the visual and textual evidence into a structured report:

1. **Figure Identity**: Figure number, title, and hyperlinked location: `<a href="zotero://note/jump?page=N&target=Fig%20N">Fig. N (p.N)</a>`.
2. **Visual Decomposition**:
   - For **Architectural Diagrams**: Component modules, dataflow arrows, input/output tensor shapes, loss injection points.
   - For **Charts & Plots**: Axis definitions (metric, unit, linear/log scale), subplots ((a), (b)...), line legends, confidence intervals / error bars.
3. **Key Quantitative Findings & Trends**:
   - Exact numerical comparisons across baselines (e.g. `Model-X reaches 84.2% at epoch 50 vs Baseline-Y 78.1%`).
   - Inflection points, convergence rates, saturation limits, or failure regimes.
4. **Textual Cross-Validation**:
   - How the paper's main text interprets this figure vs what the data actually demonstrates.
5. **Key Takeaway**: Single-sentence bold conclusion on what this figure proves.

### Step 4 — Signal Done

```bash
npx zotero-pair ui done "Figure N analyzed" --skill zotero-pair-figure
```

---

## Few-Shot Example

### Example Output: Benchmark Curve Plot

> ### <a href="zotero://note/jump?page=7&target=Fig%204">Figure 4: Convergence Dynamics on BraTS2023-PED (p.7)</a>
> 
> **1. Visual Decomposition & Setup**:
> - **Axes**: X-axis shows Training Epochs (0 to 1,500, linear); Y-axis shows Validation Mean Dice % (50% to 80%).
> - **Subplots**: (a) Overall Tumor Core (TC), (b) Enhancing Tumor (ET), (c) Whole Tumor (WT).
> - **Curves**: Solid blue (BrainMVP - Proposed), dashed orange (M³AE Baseline), dotted green (From-scratch UniFormer). Shaded bands represent $\pm 1$ standard deviation across 5 random seeds.
> 
> **2. Key Quantitative Observations**:
> - **Delayed Contrastive Boost**: BrainMVP exhibits a sharp acceleration in slope at epoch 1,000 (when the contrastive objective is activated), increasing Dice from 72.1% to 76.8% (+4.7%).
> - **Final Performance**: BrainMVP converges to 76.80% Dice, outperforming M³AE (74.14%) by +2.66% and From-Scratch (67.65%) by +9.15%.
> - **Stability**: Shaded variance ribbon for BrainMVP is significantly narrower ($\pm 0.4\%$) compared to M³AE ($\pm 1.2\%$), indicating lower sensitivity to initialization.
> 
> **3. Grounding with Paper Text (Section 4.3, p.7)**:
> - The authors explain in paragraph 3 that pre-training template representations must stabilize before contrastive loss is introduced; the jump at epoch 1,000 visually confirms this hypothesis.
> 
> **Takeaway**: The delayed contrastive activation at epoch 1,000 provides a decisive +4.7% convergence boost with tighter variance bounds across all tumor subregions.

---

## Strict Rules
- **Cross-reference mandatory**: Always search the main text for discussion of the figure (`paper search "Fig"`).
- **Exact numbers**: Report precise axis values, percentages, and delta improvements.
- **Differentiate subplots**: If figure has (a)/(b)/(c), analyze each subplot's specific contribution.
- **Universal Hyperlinks**: Link figure header to `<a href="zotero://note/jump?page=N&target=Fig%20N">`.

