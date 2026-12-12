#!/usr/bin/env node
/**
 * RAG quality harness — measures the real pipeline (extract → clean → chunk → embed → store → search) on real papers.
 * No labels and no LLM needed: gold answers are derived from the papers themselves.
 *
 *   ZPDB_DIR=/tmp/zp-eval node scripts/rag-eval.js --key YKNMIZ4S,DU3SVNU3 --models Xenova/all-MiniLM-L6-v2
 *   ZPDB_DIR=/tmp/zp-eval node scripts/rag-eval.js --pdf paper.pdf --queries 80
 *   ZPDB_DIR=/tmp/zp-eval node scripts/rag-eval.js --cjk --models Xenova/all-MiniLM-L6-v2,Xenova/multilingual-e5-small
 *
 * Requires `npm run build` first and an explicit ZPDB_DIR (the harness writes config.json there when switching models;
 * it never opens your real rag.db — each model gets a throwaway database). `--key` reads Zotero read-only.
 *
 * Checks
 *   chunking   token sizes (none above the embedding budget), text kept, every chunk's words found on its tagged page
 *   span       10-word spans from the paper with 30 % of the words dropped → must find that page (known-item retrieval;
 *              lexical overlap makes this the easy test)
 *   heading    section titles → page where the section starts
 *   cue        the Cornell cue questions of your Zotero Pair notes → must land on a page the note cites, in the raw
 *              page text (no lexical overlap by construction: the real semantic test)
 *   --cjk      a built-in Chinese golden set: Chinese→Chinese and English→Chinese retrieval
 *   speed      index throughput, query latency, idempotent re-index
 */

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openRagDb } from "../dist/rag/db.js";
import { indexNote, indexPages, upsertPaper } from "../dist/rag/ingest.js";
import { search } from "../dist/rag/query.js";
import { estimateTokens } from "../dist/rag/chunker.js";
import { getConfiguredModel, setConfiguredModel, SUPPORTED_MODELS } from "../dist/rag/embed.js";
import { syncPaper } from "../dist/rag/sync.js";
import { extractAndCache } from "../dist/extract/index.js";
import { cleanPageText, readPaperPages } from "../dist/extract/pages.js";
import { ZoteroPairClient } from "../dist/sdk/index.js";

// ── args ──
const argv = process.argv.slice(2);
const flag = (n) => { const i = argv.indexOf(`--${n}`); return i < 0 ? null : (argv[i + 1] && !argv[i + 1].startsWith("--") ? argv[i + 1] : "true"); };
if (!process.env.ZPDB_DIR) { console.error("Set ZPDB_DIR to a scratch directory (e.g. ZPDB_DIR=/tmp/zp-eval) — the harness writes config.json there."); process.exit(2); }
const keys = (flag("key") ?? "").split(",").filter(Boolean);
const pdfs = (flag("pdf") ?? "").split(",").filter(Boolean);
const models = (flag("models") ?? getConfiguredModel()).split(",");
const nQueries = Number(flag("queries") ?? 60);
const seed = Number(flag("seed") ?? 7);
const asJson = flag("json") === "true";
const cjk = flag("cjk") === "true";
if (!keys.length && !pdfs.length && !cjk) { console.error("Give --key K1,K2, --pdf FILE, or --cjk."); process.exit(2); }
for (const m of models) if (!SUPPORTED_MODELS[m]) { console.error(`Unknown model ${m}. See: zp rag models`); process.exit(2); }

const log = (m) => console.error(`[eval] ${m}`);
const rng = (() => { let a = seed >>> 0; return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; })();
const pick = (arr, n) => { const a = [...arr]; const out = []; while (a.length && out.length < n) out.push(a.splice(Math.floor(rng() * a.length), 1)[0]); return out; };
const pct = (x) => `${(100 * x).toFixed(0)}%`;
const quantile = (xs, q) => { if (!xs.length) return 0; const s = [...xs].sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.floor(q * s.length))]; };
const words = (s) => s.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];

// ── load papers ──
async function loadPapers() {
  const papers = [];
  const zp = keys.length ? new ZoteroPairClient() : null;
  for (const key of keys) {
    const ov = await zp.overview(key);
    if (ov.error) throw new Error(`${key}: ${ov.error}`);
    const pg = await readPaperPages(zp, key);
    if (pg.method !== "offline") log(`WARNING ${key}: offline extraction unavailable (${pg.offlineError}); live reader gave ${pg.pages.length}/${pg.totalPages} pages`);
    papers.push({ key, title: ov.meta.title, pages: pg.pages, totalPages: pg.totalPages, zp });
  }
  for (const path of pdfs) {
    const r = await extractAndCache(path, {});
    const key = `PDF${papers.length}`;
    papers.push({ key, title: path.split("/").pop(), pages: r.pages, totalPages: r.totalPages, zp: null });
  }
  for (const p of papers) {
    p.clean = p.pages.map((x) => ({ page: x.page, text: cleanPageText(x.text) }));
    log(`loaded ${p.key} "${p.title.slice(0, 50)}": ${p.pages.length}/${p.totalPages} pages, ${p.clean.reduce((n, x) => n + x.text.length, 0)} chars`);
  }
  return papers;
}

// ── chunk quality ──
function chunkReport(db, papers) {
  const rows = db.prepare("SELECT item_key AS k, content, heading, page_ref AS page, char_count AS c FROM chunks WHERE source_type='page_text'").all();
  const tokens = rows.map((r) => estimateTokens(r.content));
  let grounded = 0, noPage = 0;
  const byPage = new Map(papers.flatMap((p) => p.clean.map((x) => [`${p.key}|${x.page}`, new Set(words(x.text))])));
  for (const r of rows) {
    const set = byPage.get(`${r.k}|${r.page}`);
    if (!set) { noPage++; continue; }
    const ws = [...new Set(words(r.content))];
    if (ws.filter((w) => set.has(w)).length / Math.max(ws.length, 1) >= 0.97) grounded++;
  }
  const srcChars = papers.reduce((n, p) => n + p.clean.reduce((m, x) => m + x.text.length, 0), 0);
  const withText = papers.reduce((n, p) => n + p.clean.filter((x) => x.text.trim().length >= 20).length, 0);
  const covered = new Set(rows.map((r) => `${r.k}|${r.page}`)).size;
  return {
    chunks: rows.length,
    tokens: { p50: quantile(tokens, 0.5), p95: quantile(tokens, 0.95), max: Math.max(0, ...tokens), over400: tokens.filter((t) => t > 400).length },
    textKept: rows.reduce((n, r) => n + r.c, 0) / Math.max(srcChars, 1),
    pageCoverage: covered / Math.max(withText, 1),
    pageRefGrounded: grounded / Math.max(rows.length, 1),
    badPageRef: noPage,
    withHeading: rows.filter((r) => r.heading).length / Math.max(rows.length, 1),
  };
}

// ── query sets ──
function spanQueries(papers, n) {
  const pool = [];
  for (const p of papers) for (const pg of p.clean) {
    const prose = pg.text.split("\n").filter((l) => !/^[|#>\-*\d]/.test(l.trim()) && l.length > 80).join(" ");
    const ws = prose.split(/\s+/).filter((w) => /[A-Za-z]{2}/.test(w));
    if (ws.length >= 40) pool.push({ p, pg, ws });
  }
  return pick(pool, n).map(({ p, pg, ws }) => {
    const at = Math.floor(rng() * (ws.length - 12));
    const kept = ws.slice(at, at + 12).filter(() => rng() > 0.3);
    return { q: kept.join(" "), gold: [{ key: p.key, page: pg.page }] };
  }).filter((x) => x.q.split(" ").length >= 6);
}
function headingQueries(papers) {
  const out = [];
  for (const p of papers) for (const pg of p.clean) for (const line of pg.text.split("\n")) {
    const m = line.match(/^#{1,3}\s+(?:\d+(?:\.\d+)*\.?\s+)?(.{12,90})$/);
    if (m && words(m[1]).length >= 3 && !out.some((o) => o.q === m[1].trim())) out.push({ q: m[1].replace(/[*_`]/g, "").trim(), gold: [{ key: p.key, page: pg.page }] });
  }
  return pick(out, Math.min(out.length, Math.ceil(nQueries / 2)));
}
function cueQueries(db, papers) {
  const out = [];
  const rows = db.prepare("SELECT item_key AS k, content, page_ref AS pr FROM chunks WHERE source_type != 'page_text'").all();
  for (const r of rows) {
    const cue = r.content.match(/↳\s*(.+?)(?:\n|$)/)?.[1]?.trim();
    if (!cue) continue;
    const pages = new Set();
    for (const m of r.content.matchAll(/\(p\.\s*(\d+)(?:\s*[-–]\s*(\d+))?\)/g)) { const a = +m[1], b = m[2] ? +m[2] : a; for (let x = a; x <= Math.min(b, a + 3); x++) pages.add(x); }
    if (r.pr && /^\d+$/.test(r.pr)) pages.add(+r.pr);
    if (pages.size) out.push({ q: cue, gold: [...pages].flatMap((pg) => [pg - 1, pg, pg + 1].map((x) => ({ key: r.k, page: x }))) });
  }
  return out;
}

// ── scoring ──
const diag = process.env.EVAL_DIAG === "1"; // print queries that keyword search gets right at rank 1 but hybrid misses
async function score(db, queries, { sourceTypes, paperOnly } = {}) {
  const res = {};
  const ftsTop = new Map();
  for (const mode of ["vector", "fts", "hybrid"]) {
    let r1 = 0, r5 = 0, rr = 0, paper1 = 0; const lat = [];
    for (const { q, gold } of queries) {
      const t0 = performance.now();
      const hits = await search(db, q, { mode, limit: 10, sourceTypes });
      lat.push(performance.now() - t0);
      const ok = (h) => gold.some((g) => g.key === h.itemKey && (paperOnly || String(g.page) === String(h.pageRef)));
      const rank = hits.findIndex(ok);
      if (mode === "fts") ftsTop.set(q, rank);
      if (diag && mode === "hybrid" && ftsTop.get(q) === 0 && rank !== 0) {
        const vec = await search(db, q, { mode: "vector", limit: 10, sourceTypes });
        const fmt = (hs) => hs.slice(0, 3).map((h) => `${h.itemKey}:p${h.pageRef}`).join(" ");
        log(`DIAG "${q.slice(0, 70)}" gold=${gold.map((g) => `${g.key}:p${g.page}`).join(",")} hybrid=[${fmt(hits)}] vector=[${fmt(vec)}] rank=${rank}`);
      }
      if (rank === 0) r1++;
      if (rank >= 0 && rank < 5) r5++;
      if (rank >= 0) rr += 1 / (rank + 1);
      if (hits[0] && gold.some((g) => g.key === hits[0].itemKey)) paper1++;
    }
    const n = Math.max(queries.length, 1);
    res[mode] = { n: queries.length, r1: r1 / n, r5: r5 / n, mrr: rr / n, paper1: paper1 / n, p50ms: quantile(lat, 0.5), p95ms: quantile(lat, 0.95) };
  }
  return res;
}

// ── Chinese golden set ──
const ZH = [
  ["注意力机制通过计算查询向量与键向量的相似度，为每个位置分配权重，再对值向量加权求和，使模型能够在处理序列时聚焦于最相关的信息。自注意力让序列中的任意两个位置直接交互，因此可以捕捉长距离依赖。", "怎样让模型在序列中关注最相关的部分并建模远距离依赖", "how can a model focus on the most relevant positions and capture long-range dependencies"],
  ["卷积神经网络利用局部感受野和权值共享提取图像的空间特征，池化层逐步降低分辨率并增强平移不变性，因此在图像分类和目标检测中表现出色。", "用局部滤波器提取图像特征并逐层降低分辨率的网络", "network that extracts local image features with shared filters and pooling"],
  ["强化学习让智能体在与环境的交互中通过试错学习，根据获得的奖励信号不断调整策略，目标是最大化长期累积回报，典型算法包括Q学习和策略梯度。", "通过奖励信号试错来学习最优策略的方法", "learning a policy by trial and error to maximize cumulative reward"],
  ["图神经网络通过消息传递在相邻节点之间聚合信息，更新每个节点的表示，适用于社交网络、分子结构和知识图谱等非欧几里得数据。", "在社交网络或分子结构上聚合邻居节点信息的模型", "model that aggregates information from neighboring nodes on molecules and social networks"],
  ["批归一化对每个小批量的激活值做标准化，使其均值为零、方差为一，从而缓解内部协变量偏移，加快训练收敛，并允许使用更大的学习率。", "把每一批激活值标准化来加速训练并允许更大学习率", "normalizing activations of each mini-batch to speed up training and allow larger learning rates"],
  ["对比学习通过拉近同一样本不同增强视图的表示，同时推远不同样本的表示，在没有标注的情况下学到有判别力的特征，是自监督预训练的重要方法。", "不用标注，拉近同一图像不同增强版本、推远其他图像的预训练方式", "self-supervised pretraining that pulls augmented views of the same image together and pushes others apart"],
  ["扩散模型先逐步向数据添加高斯噪声，再训练神经网络学习反向去噪过程，从纯噪声中逐步生成高质量图像，在图像合成任务上取得了领先的效果。", "从纯噪声一步步去噪来生成图像的生成模型", "generative model that creates images by gradually denoising pure noise"],
  ["检索增强生成在回答问题之前先从外部知识库检索相关文档，并把检索到的内容作为上下文提供给大语言模型，从而减少幻觉并让答案可以追溯到来源。", "先查资料再回答，以减少大模型胡编乱造并能给出出处", "retrieve documents from a knowledge base before answering to reduce hallucination and cite sources"],
];

async function cjkEval(db, suffix) {
  for (let i = 0; i < ZH.length; i++) {
    const key = `ZH${i + 1}`;
    upsertPaper(db, { itemKey: key, title: key, creators: "", date: "" });
    await indexNote(db, { noteKey: `N${key}`, itemKey: key, noteType: "semantic_index", noteTitle: key, version: 1, html: `<p>${ZH[i][0]}</p>` });
  }
  const gold = (i) => [{ key: `ZH${i + 1}`, page: null }];
  return {
    [`zhToZh${suffix}`]: await score(db, ZH.map((r, i) => ({ q: r[1], gold: gold(i) })), { paperOnly: true }),
    [`enToZh${suffix}`]: await score(db, ZH.map((r, i) => ({ q: r[2], gold: gold(i) })), { paperOnly: true }),
  };
}

// ── main ──
const report = { models: {} };
const papers = keys.length || pdfs.length ? await loadPapers() : [];
const tmp = mkdtempSync(join(tmpdir(), "zp-eval-"));

for (const model of models) {
  setConfiguredModel(model);
  log(`=== model ${model} ===`);
  const rag = openRagDb(join(tmp, `${model.replace(/\W/g, "_")}.db`));
  const db = rag.db;
  const out = { model, speed: {} };
  try {
    if (papers.length) {
      const t0 = performance.now();
      for (const p of papers) {
        upsertPaper(db, { itemKey: p.key, title: p.title, creators: "", date: "", totalPages: p.totalPages });
        await indexPages(db, { itemKey: p.key, totalPages: p.totalPages, pages: p.clean });
        if (p.zp) await syncPaper(db, p.zp, p.key);
      }
      const secs = (performance.now() - t0) / 1000;
      const total = db.prepare("SELECT COUNT(*) FROM chunks").pluck().get();
      out.speed.indexSeconds = secs; out.speed.chunksPerSecond = total / secs;
      const t1 = performance.now();
      for (const p of papers) await indexPages(db, { itemKey: p.key, totalPages: p.totalPages, pages: p.clean });
      out.speed.reindexUnchangedMs = performance.now() - t1;
      out.chunking = chunkReport(db, papers);
      out.sourceTypes = db.prepare("SELECT source_type AS t, COUNT(*) AS n FROM chunks GROUP BY source_type").all();

      const only = ["page_text"];
      out.span = await score(db, spanQueries(papers, nQueries), { sourceTypes: only });
      out.heading = await score(db, headingQueries(papers), { sourceTypes: only });
      const cues = cueQueries(db, papers);
      if (cues.length) out.cue = await score(db, cues, { sourceTypes: only });
    }
    if (cjk) {
      // Own database: only the 8 Chinese passages (pure language test) ...
      const zhRag = openRagDb(join(tmp, `zh-${model.replace(/\W/g, "_")}.db`));
      try { Object.assign(out, await cjkEval(zhRag.db, "")); } finally { zhRag.close(); }
      // ... and mixed into the library above (does an English-heavy library drown Chinese queries?).
      if (papers.length) Object.assign(out, await cjkEval(db, "Mixed"));
    }
  } finally {
    rag.close();
  }
  report.models[model] = out;
}
rmSync(tmp, { recursive: true, force: true });

// ── output ──
if (asJson) { console.log(JSON.stringify(report, null, 2)); process.exit(0); }
const row = (label, s) => `  ${label.padEnd(8)} R@1 ${pct(s.r1).padStart(4)}  R@5 ${pct(s.r5).padStart(4)}  MRR ${s.mrr.toFixed(2)}  paper@1 ${pct(s.paper1).padStart(4)}  p50 ${s.p50ms.toFixed(0)}ms p95 ${s.p95ms.toFixed(0)}ms  (n=${s.n})`;
for (const [model, o] of Object.entries(report.models)) {
  console.log(`\n## ${model}`);
  if (o.chunking) {
    const c = o.chunking;
    console.log(`chunking: ${c.chunks} chunks | tokens p50 ${c.tokens.p50} p95 ${c.tokens.p95} max ${c.tokens.max} (over budget: ${c.tokens.over400}) | text kept ${pct(c.textKept)} | pages covered ${pct(c.pageCoverage)} | page-ref grounded ${pct(c.pageRefGrounded)} (bad: ${c.badPageRef}) | with heading ${pct(c.withHeading)}`);
    console.log(`speed: indexed in ${o.speed.indexSeconds.toFixed(1)}s (${o.speed.chunksPerSecond.toFixed(1)} chunks/s) | unchanged re-index ${o.speed.reindexUnchangedMs.toFixed(0)}ms | sources ${o.sourceTypes.map((s) => `${s.t}:${s.n}`).join(" ")}`);
    for (const set of ["span", "heading", "cue"]) if (o[set]) { console.log(`${set} → page (all indexed papers):`); for (const m of ["vector", "fts", "hybrid"]) console.log(row(m, o[set][m])); }
  }
  const zhTitle = { zhToZh: "Chinese → Chinese (8 passages only)", enToZh: "English → Chinese (8 passages only)", zhToZhMixed: "Chinese → Chinese (mixed into the English library)", enToZhMixed: "English → Chinese (mixed into the English library)" };
  for (const set of Object.keys(zhTitle)) if (o[set]) { console.log(`${zhTitle[set]}:`); for (const m of ["vector", "fts", "hybrid"]) console.log(row(m, o[set][m])); }
}
