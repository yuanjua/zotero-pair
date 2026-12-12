---
name: zotero-pair-find
description: Find, locate, disambiguate, and navigate to specific sections, figures, equations, or concepts in the open paper.
---

# Zotero Pair · Intelligent Semantic Search & Navigation

Locate specific figures, equations, section headings, or conceptual discussions across the paper with multi-tier semantic fallback, occurrence clustering, and non-disruptive navigation.

**Philosophy**: Never fail on keyword mismatches. Combine outline hierarchy, structured catalogue notes, synonym fallback, and silent occurrence aggregation before deciding where to navigate the user.

---

## Protocol

### Step 1 — Target Classification & Query Planning

Classify what the user is looking for:
- **Structural Heading** (e.g. *"ablation study"*, *"related work"*, *"limitation"*)
- **Visual Artifact** (e.g. *"Figure 2"*, *"Table 1"*, *"architecture diagram"*)
- **Mathematical Formula** (e.g. *"loss function"*, *"Eq. (3)"*, *"regularization penalty"*)
- **Domain Concept** (e.g. *"temperature parameter $\tau$"*, *"missing modality handling"*)

---

### Step 2 — Three-Tier Silent Search Hierarchy

Always search **silently** without changing the user's viewport until the exact target is verified:

```bash
# Tier 1 — Check Outline & Catalogue Notes (fastest & most accurate for sections/figures):
npx zotero-pair paper outline
npx zotero-pair note list

# Tier 2 — Silent Substring Search across all pages:
npx zotero-pair paper search "search phrase"

# Tier 3 — Semantic Synonym Fallback (if 0 hits):
# If "ablation" returns 0 hits -> search "sensitivity", "component", "variant", "w/o"
# If "loss function" returns 0 hits -> search "objective", "optimization", "argmin"
```

---

### Step 3 — Multi-Occurrence Clustering & Disambiguation

When a term appears in multiple pages (e.g. *contrastive loss* mentioned in Introduction p.2, Method p.5, Experiments p.8), **cluster and categorize the occurrences** rather than blindly jumping to the first match:

- **Primary Anchor**: Where the concept is formally defined, formulated, or visualized.
- **Secondary Anchors**: Where it is motivated, evaluated, or ablated.

---

### Step 4 — Navigate & Ground

- **If the user explicitly asked to navigate** (*"take me to"*, *"jump to"*, *"go to"*):
  Navigate to the Primary Anchor page:
  ```bash
  npx zotero-pair ui jump TARGET_PAGE
  ```
- **If the target is a visual artifact** (Figure/Table) and on a different page, capture it offscreen:
  ```bash
  npx zotero-pair paper capture --page TARGET_PAGE --save /tmp/zp-find-target.png
  ```

---

### Step 5 — Structured Response

Provide a clear navigation summary with clickable jump links:

1. **Direct Answer & Primary Location**: Point directly to the core location with `<a href="zotero://note/jump?page=N&target=...">Label (p.N)</a>`.
2. **Occurrence Roadmap**: If mentioned in multiple contexts, outline the distinction:
   - *Motivation*: Page X (Introductory context)
   - *Definition & Formula*: Page Y (Method section)
   - *Empirical Impact*: Page Z (Experiment table)
3. **Target Synopsis**: 2–3 sentences summarizing what is established at the target location.

```bash
npx zotero-pair ui done "Target located and navigated" --skill zotero-pair-find
```

---

## Few-Shot Example

### User Query: *"Where is the missing modality handling mechanism explained?"*

> ### Search Results: Missing Modality Mechanism
> 
> The missing modality handling mechanism is primarily introduced in **Section 3.2** with empirical validation in **Section 4.2**:
> 
> 1. **Primary Definition & Architecture (Method)**:
>    - <a href="zotero://note/jump?page=4&target=Section%203.2">Section 3.2: Modality-Wise Data Distillation (p.4)</a> — Introduces class-agnostic template generators $\mathcal{T}_m$ that synthesize surrogate embeddings for missing channels.
>    - <a href="zotero://note/jump?page=5&target=Algorithm%201">Algorithm 1: Template-based Dynamic Replacement (p.5)</a> — Full step-by-step pseudo-code.
> 
> 2. **Downstream Fine-Tuning Loss**:
>    - <a href="zotero://note/jump?page=9&target=Eq%207">Eq. (7): Consistency Regularization $\mathcal{L}_{cons}$ (p.9)</a> — Penalizes representation drift between available and template-substituted modalities.
> 
> 3. **Empirical Evaluation**:
>    - <a href="zotero://note/jump?page=6&target=Table%202">Table 2: Missing Modality Benchmark on ISLES22 (p.6)</a> — BrainMVP outperforms M³AE by +3.07% Dice under missing FLAIR/T1 scenarios.
> 
> *[Navigated viewer to Page 4]*

---

## Strict Rules
- **Silent first**: Always search silently with `paper search` / `paper outline`; never jump before confirming target.
- **Categorize multiple occurrences**: Differentiate between motivation, formula definition, and experimental results.
- **Synonym fallback**: If direct keyword search fails, try standard academic synonyms.
- **Universal Hyperlinks**: Provide `zotero://note/jump?page=N...` links for all identified sections.

