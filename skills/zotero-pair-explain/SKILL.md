---
name: zotero-pair-explain
description: Explain the currently viewed page, paragraph, or selected text with global paper grounding and physical intuition.
---

# Zotero Pair · Deep Page & Selection Explanation

Provide rigorous, context-aware explanations of the user's active reading viewport or highlighted text selection, connecting local details to the paper's global narrative.

**Philosophy**: Never isolate a paragraph from its paper. Always ground explanations in the broader methodology, theoretical rationale, and empirical goals.

---

## Protocol

### Step 1 — Perception & Selection Check

```bash
npx zotero-pair paper context --chars 2500
```
- If `selectedText` is present: focus specifically on resolving the highlighted sentence or term.
- If `selectedText` is empty: explain the active page / section in depth.

### Step 2 — Global Context & Note Enrichment

Resolve undefined acronyms, baseline abbreviations, and hypotheses by referencing global metadata and existing structured notes:

```bash
# Check existing semantic index if available for high-level context:
npx zotero-pair note list
```

### Step 3 — Visual Content Check

If the text references a figure, table, or complex formula on the current page, capture the visual frame:

```bash
npx zotero-pair paper screenshot --save /tmp/zp-explain.png
```

### Step 4 — Structured Four-Layer Explanation

1. **Executive Context** (1–2 sentences): What role this section/paragraph plays in the paper's broader narrative.
2. **Technical Decomposition**:
   - *Core Mechanism*: Concrete explanation of the methodology, algorithm step, or empirical finding.
   - *Quantified Data*: Exact values, metrics, sample counts, or baseline comparison deltas mentioned.
3. **The Intuition (The "Why")**: Why this specific design or finding matters; what problem it solves over conventional paradigms.
4. **Contextual Glossary**: Clarify domain-specific acronyms and symbols within this exact paper's context.

### Step 5 — Signal Done

```bash
npx zotero-pair ui done "Page content explained" --skill zotero-pair-explain
```

---

## Few-Shot Example

### Example Output: Method Section Explanation

> ### <a href="zotero://note/jump?page=4&target=Section%203.2">Section 3.2: Modality-Wise Data Distillation (p.4)</a>
> 
> **1. Executive Context**:
> This section introduces the second of three self-supervised proxy tasks, solving the problem of high missing-modality variance in clinical mpMRI scans (e.g. T1, T2, FLAIR, DWI).
> 
> **2. Technical Decomposition**:
> - **The Mechanism**: Instead of training separate models for every possible combination of modalities ($2^M - 1$ models), the authors synthesize unified *distillation templates* $\mathcal{T}_m$. A lightweight generator compresses intra-modal features into a compact visual codebook.
> - **Quantified Evidence**: Compresses 4-modality brain MRI volumes down to a fixed set of $K=16$ prototype tokens per volume, reducing computational memory during cross-attention by 68%.
> 
> **3. The "Why" (Intuition & Mechanism)**:
> In clinical practice, patients often lack one or more MRI sequences (e.g., contrast-enhanced T1Gd may be omitted due to kidney risk). Standard multimodal encoders crash when an input modality is absent. By substituting missing channels with the learned class-agnostic templates $\mathcal{T}_m$, the model maintains a constant feature dimensionality while preserving patient-specific anatomical fidelity.
> 
> **4. Contextual Glossary**:
> - **mpMRI**: Multi-parametric Magnetic Resonance Imaging (combining T1, T1ce, T2, and FLAIR protocols).
> - **Template $\mathcal{T}_m$**: A learned canonical representation serving as a statistical surrogate for missing sequence data.
> 
> **Takeaway**: Modality templates decouple multimodal pre-training from fixed sequence tuples, enabling seamless robustness against arbitrary missing modalities at inference time.

---

## Strict Rules
- **No isolated guessing**: Always ground explanations in the whole paper's context.
- **Explain the "Why"**: Always provide the motivation/intuition behind design choices.
- **Preserve exact numbers**: Never omit concrete percentages, hyperparameters, or dataset names.
- **Hyperlink references**: Include `<a href="zotero://note/jump?page=N&target=...">` for section/figure references.

