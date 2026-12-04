/**
 * Markdown-aware text chunker for RAG ingestion.
 *
 * Splits by headings first (H1/H2/H3), then packs paragraphs / tables / code blocks into chunks
 * of roughly TARGET_TOKENS. Guarantees:
 *   - no chunk exceeds MAX_TOKENS (oversize blocks are split by table row, code line, sentence, then hard-sliced),
 *   - tables and fenced code are never cut mid-row / mid-block unless they exceed MAX_TOKENS on their own
 *     (split tables repeat their header row),
 *   - limits are token-based, not character-based: CJK text is ~1 token per character, English ~4 characters,
 *     and embedding models silently truncate at their window (512 tokens for the common ones).
 */

export interface Chunk {
  heading: string | null;
  content: string;
  charCount: number;
  pageRef: string | null;
}

/** Bump when chunking or embedding-text construction changes; stored hashes include it so old indexes refresh. */
export const CHUNK_PIPELINE_VERSION = 2;

export const TARGET_TOKENS = 200;
export const MAX_TOKENS = 400; // leaves headroom under the 512-token window of the common models
const MIN_TOKENS = 25;

const HEADING_RE = /^(#{1,3})\s+(.+)$/;
const PAGE_REF_RE = /\b(?:p\.?\s*|page\s*)(\d+)(?:\s*[–\-−]\s*\d+)?/i;
const PAGE_REF_ALL_RE = /\b(?:p\.?\s*|page\s*)(\d+)(?:\s*[–\-−]\s*(\d+))?/gi;
const CJK_CLASS = "\\u3000-\\u30ff\\u3400-\\u4dbf\\u4e00-\\u9fff\\uac00-\\ud7af\\uff00-\\uffef";
const CJK_RE = new RegExp(`[${CJK_CLASS}]`, "g");      // counting
const CJK_ONE = new RegExp(`[${CJK_CLASS}]`);          // single-character test

/** Cheap token estimate: ~1 token per CJK character, ~1 per 3.6 other characters (measured on MiniLM / e5). */
export function estimateTokens(text: string): number {
  const cjk = text.match(CJK_RE)?.length ?? 0;
  return Math.ceil(cjk + (text.length - cjk) / 3.6);
}

const NAMED_ENTITIES: Record<string, string> = {
  nbsp: " ", lt: "<", gt: ">", quot: '"', apos: "'", mdash: "—", ndash: "–", hellip: "…",
  rarr: "→", larr: "←", harr: "↔", times: "×", deg: "°", plusmn: "±", lsquo: "‘", rsquo: "’",
  ldquo: "“", rdquo: "”", middot: "·", bull: "•", approx: "≈", le: "≤", ge: "≥", ne: "≠",
};

function decodeEntities(s: string): string {
  return s
    .replace(/&#x([0-9a-f]+);/gi, (m, h) => safeCodePoint(parseInt(h, 16), m))
    .replace(/&#(\d+);/g, (m, d) => safeCodePoint(parseInt(d, 10), m))
    .replace(/&([a-z]+);/gi, (m, n) => NAMED_ENTITIES[n.toLowerCase()] ?? m)
    .replace(/&amp;/g, "&"); // last, so "&amp;lt;" stays "&lt;"
}

function safeCodePoint(cp: number, fallback: string): string {
  try { return cp > 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : fallback; } catch { return fallback; }
}

/** Convert note HTML to plain text, keeping h1–h3 as markdown headings and table cells separated. */
export function htmlToText(html: string): string {
  return decodeEntities(
    html
      .replace(/<br\s*\/?>/gi, "\n")
      .replace(/<h1[^>]*>/gi, "\n# ")
      .replace(/<h2[^>]*>/gi, "\n## ")
      .replace(/<h3[^>]*>/gi, "\n### ")
      .replace(/<\/h[1-3][^>]*>/gi, "\n")
      .replace(/<\/t[dh]>\s*/gi, " | ")             // "Model | Params" instead of "ModelParams"
      .replace(/<li[^>]*>/gi, "\n- ")
      .replace(/<\/?(p|div|ul|ol|h[4-6]|tr|table|section|blockquote)[^>]*>/gi, "\n")
      .replace(/<[^>]+>/g, ""),
  )
    .replace(/[ \t]+\|\s*(?=\n|$)/g, "")               // drop the trailing " | " of each table row
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

// ── Block splitting ──

type BlockKind = "prose" | "table" | "code";
interface Block { kind: BlockKind; text: string }

const isTableLine = (l: string) => l.trimStart().startsWith("|");
const isFence = (l: string) => /^\s*(```|~~~)/.test(l);

/** Split a section body into paragraphs, keeping fenced code and pipe tables as single blocks. */
function splitBlocks(body: string): Block[] {
  const blocks: Block[] = [];
  let prose: string[] = [];
  const flushProse = () => {
    const t = prose.join("\n").trim();
    if (t) for (const para of t.split(/\n{2,}/)) if (para.trim()) blocks.push({ kind: "prose", text: para.trim() });
    prose = [];
  };
  const lines = body.split("\n");
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (isFence(line)) {
      flushProse();
      const code = [line];
      while (++i < lines.length) { code.push(lines[i]); if (isFence(lines[i])) break; }
      blocks.push({ kind: "code", text: code.join("\n") });
    } else if (isTableLine(line)) {
      flushProse();
      const rows = [line];
      while (i + 1 < lines.length && isTableLine(lines[i + 1])) rows.push(lines[++i]);
      blocks.push({ kind: "table", text: rows.join("\n") });
    } else {
      prose.push(line);
    }
  }
  flushProse();
  return blocks;
}

/** Pack lines into pieces of ≤ TARGET_TOKENS, prefixing each piece with `header` (table header rows). */
function packLines(lines: string[], header: string[] = []): string[] {
  const out: string[] = [];
  let cur: string[] = [];
  let tokens = estimateTokens(header.join("\n"));
  for (const line of lines) {
    const lt = estimateTokens(line) + 1;
    if (cur.length && tokens + lt > TARGET_TOKENS) {
      out.push([...header, ...cur].join("\n"));
      cur = [];
      tokens = estimateTokens(header.join("\n"));
    }
    cur.push(line);
    tokens += lt;
  }
  if (cur.length) out.push([...header, ...cur].join("\n"));
  return out;
}

/** Hard-slice a string with no usable boundaries into pieces of ≤ TARGET_TOKENS (prefers spaces). */
function hardSlice(text: string): string[] {
  const pieces: string[] = [];
  let rest = text;
  while (estimateTokens(rest) > TARGET_TOKENS) {
    let cut = 0;
    let tokens = 0;
    while (cut < rest.length && tokens < TARGET_TOKENS) {
      tokens += CJK_ONE.test(rest[cut]) ? 1 : 1 / 3.6;
      cut++;
    }
    const space = rest.lastIndexOf(" ", cut);
    if (space > cut * 0.6) cut = space;
    pieces.push(rest.slice(0, cut).trim());
    rest = rest.slice(cut).trim();
  }
  if (rest) pieces.push(rest);
  return pieces.filter(Boolean);
}

/** Split an oversize prose block on sentence boundaries, then pack to TARGET_TOKENS. */
function splitProse(text: string): string[] {
  const sentences = text.split(/(?<=[.!?;。！？；])\s+|(?<=[。！？；])/).map((s) => s.trim()).filter(Boolean);
  const pieces: string[] = [];
  let buf = "";
  const flush = () => { if (buf) { pieces.push(buf); buf = ""; } };
  for (const s of sentences) {
    if (estimateTokens(s) > MAX_TOKENS) { flush(); pieces.push(...hardSlice(s)); continue; }
    if (buf && estimateTokens(buf + " " + s) > TARGET_TOKENS) flush();
    // CJK sentences join without a space (a space would alter the text); others with one.
    buf += (buf ? (CJK_ONE.test(buf[buf.length - 1]) ? "" : " ") : "") + s;
  }
  flush();
  return pieces;
}

/** Break a block into pieces that each fit MAX_TOKENS (blocks that already fit are returned as-is). */
function explodeBlock(block: Block): string[] {
  if (estimateTokens(block.text) <= MAX_TOKENS) return [block.text];
  const lines = block.text.split("\n");
  if (block.kind === "table") {
    const hasSep = lines.length > 1 && /^\s*\|[\s:|-]+\|?\s*$/.test(lines[1]);
    const header = hasSep ? lines.slice(0, 2) : [];
    return packLines(lines.slice(header.length), header);
  }
  if (block.kind === "code") return packLines(lines);
  return splitProse(block.text);
}

// ── Chunking ──

/** Split text into chunks by markdown headings, then by blocks (see module header for guarantees). */
export function chunkMarkdown(text: string): Chunk[] {
  const sections: Array<{ heading: string | null; lines: string[] }> = [];
  let heading: string | null = null;
  let lines: string[] = [];
  for (const line of text.split("\n")) {
    const hm = line.match(HEADING_RE);
    if (hm) {
      if (lines.length) sections.push({ heading, lines });
      heading = hm[2].replace(/\*\*/g, "").trim();
      lines = [];
    } else {
      lines.push(line);
    }
  }
  if (lines.length) sections.push({ heading, lines });

  const chunks: Chunk[] = [];
  const push = (h: string | null, content: string) => {
    const c = content.trim();
    if (c) chunks.push({ heading: h, content: c, charCount: c.length, pageRef: extractPageRef(c, h) });
  };

  for (const section of sections) {
    const body = section.lines.join("\n").trim();
    if (!body) continue;

    // Tiny section: fold into the previous chunk when it still fits, else keep it on its own.
    if (estimateTokens(body) < MIN_TOKENS && chunks.length) {
      const prev = chunks[chunks.length - 1];
      const merged = `${prev.content}\n\n${section.heading ? `## ${section.heading}\n` : ""}${body}`;
      if (estimateTokens(merged) <= MAX_TOKENS) {
        prev.content = merged;
        prev.charCount = merged.length;
        continue;
      }
    }

    const pieces = splitBlocks(body).flatMap(explodeBlock);
    let buf = "";
    const flush = () => { if (buf) { push(section.heading, buf); buf = ""; } };
    for (const piece of pieces) {
      if (buf && estimateTokens(buf + "\n\n" + piece) > TARGET_TOKENS) flush();
      buf += (buf ? "\n\n" : "") + piece;
    }
    // A short tail folds into the previous chunk of this section if it fits.
    if (buf && estimateTokens(buf) < MIN_TOKENS && chunks.length && chunks[chunks.length - 1].heading === section.heading) {
      const prev = chunks[chunks.length - 1];
      const merged = `${prev.content}\n\n${buf}`;
      if (estimateTokens(merged) <= MAX_TOKENS) {
        prev.content = merged;
        prev.charCount = merged.length;
        buf = "";
      }
    }
    flush();
  }

  // Propagate page refs: from the nearest earlier chunk in the same section, then from any earlier chunk.
  for (let i = 0; i < chunks.length; i++) {
    if (chunks[i].pageRef) continue;
    for (let j = i - 1; j >= 0; j--) {
      if (chunks[j].heading === chunks[i].heading && chunks[j].pageRef) { chunks[i].pageRef = chunks[j].pageRef; break; }
    }
    if (!chunks[i].pageRef) {
      for (let j = i - 1; j >= 0; j--) {
        if (chunks[j].pageRef) { chunks[i].pageRef = chunks[j].pageRef; break; }
      }
    }
  }
  return chunks;
}

/**
 * Page reference of a note chunk: heading ref first (section context), else the lowest "p.N" / "page N"
 * in the body (the primary reference). Handles "p.3", "p.3–5", "(p.3)", "page 3".
 */
function extractPageRef(text: string, headingText?: string | null): string | null {
  if (headingText) {
    const hm = headingText.match(PAGE_REF_RE);
    if (hm) return hm[1];
  }
  const pages: number[] = [];
  const re = new RegExp(PAGE_REF_ALL_RE.source, "gi");
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) pages.push(parseInt(m[1], 10));
  return pages.length ? String(Math.min(...pages)) : null;
}
