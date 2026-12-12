/**
 * Markdown → Zotero-safe HTML conversion, Poka-yoke note validation,
 * and paper anchor extraction.
 */

import type { ZoteroPairClient } from "../sdk/index.js";

export interface Anchor {
  type: string;
  label: string;
  page: number;
}

export interface NoteValidationIssue {
  severity: "error" | "warning";
  rule: string;
  message: string;
}

export interface NoteValidationResult {
  valid: boolean;
  linkCount: number;
  issues: NoteValidationIssue[];
}

/** Read full paper content with <!-- PAGE N --> markers. Offline first, live fallback. */
export async function readFullPaper(
  zp: ZoteroPairClient,
  key?: string,
): Promise<{ markdown: string; totalPages: number; method: string; missing: number[] }> {
  const { readPaperPages } = await import("../extract/pages.js");
  const r = await readPaperPages(zp, key);
  const markdown = r.pages.map((p) => `<!-- PAGE ${p.page} -->\n${p.text}`).join("\n\n");
  return { markdown, totalPages: r.totalPages, method: r.method, missing: r.missing };
}

/** Extract figures, tables, equations, and section headings with exact page numbers. */
export function extractAnchors(markdown: string): Anchor[] {
  const anchors: Anchor[] = [];
  let currentPage = 1;

  for (const line of markdown.split("\n")) {
    const pageMatch = line.match(/^<!-- PAGE (\d+) -->/);
    if (pageMatch) { currentPage = parseInt(pageMatch[1], 10); continue; }

    const trimmed = line.trim();
    if (!trimmed) continue;

    const figMatch = trimmed.match(/^(?:\*\*)?(?:Figure|Fig\.?)\s+(\d+[a-z]?)\s*[:.–—]/i);
    if (figMatch) { anchors.push({ type: "figure", label: `Figure ${figMatch[1]}`, page: currentPage }); continue; }

    const tabMatch = trimmed.match(/^(?:\*\*)?Table\s+(\d+[a-z]?)\s*[:.–—]/i);
    if (tabMatch) { anchors.push({ type: "table", label: `Table ${tabMatch[1]}`, page: currentPage }); continue; }

    const algMatch = trimmed.match(/^(?:\*\*)?Algorithm\s+(\d+)\s*[:.–—]/i);
    if (algMatch) { anchors.push({ type: "algorithm", label: `Algorithm ${algMatch[1]}`, page: currentPage }); continue; }

    const secMatch = trimmed.match(/^#{1,4}\s+(?:\*\*)?(?:(\d+(?:\.\d+)*\.?)\s+)?(.+?)(?:\*\*)?$/);
    if (secMatch && secMatch[2] && secMatch[2].length < 100) {
      const num = secMatch[1] || "";
      const title = secMatch[2].replace(/\*\*/g, "").trim();
      anchors.push({ type: "section", label: num ? `${num} ${title}` : title, page: currentPage });
      continue;
    }

    const appMatch = trimmed.match(/^(?:#{1,4}\s+)?(?:\*\*)?([A-I])(?:\.|\s)\s*(.+?)(?:\*\*)?$/);
    if (appMatch && appMatch[2].length > 3 && appMatch[2].length < 80 && /^[A-Z]/.test(appMatch[2])) {
      anchors.push({ type: "appendix", label: `Appendix ${appMatch[1]}: ${appMatch[2].replace(/\*\*/g, "")}`, page: currentPage });
    }
  }
  return anchors;
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function formatInline(s: string): string {
  // Preserve existing safe inline HTML tags (<a>, <b>, <i>, <sub>, <sup>, <code>, <br>)
  // while converting Markdown links, bold, italic, and inline code.
  let out = s;
  // Markdown links: [label](url)
  out = out.replace(/\[([^\]]+)\]\(([^)]+)\)/g, (_m, label: string, url: string) => {
    const safeUrl = url.replace(/"/g, "&quot;");
    return `<a href="${safeUrl}">${label}</a>`;
  });
  // Inline code: `code`
  out = out.replace(/`([^`]+)`/g, (_m, code: string) => `<code>${escapeHtml(code)}</code>`);
  // Bold: **text**
  out = out.replace(/\*\*([^*]+)\*\*/g, "<b>$1</b>");
  // Italic: *text* (avoid matching inside HTML attributes)
  out = out.replace(/(^|[\s(>])\*([^*\n]+)\*(?=[\s.,;:!?<)]|$)/g, "$1<i>$2</i>");
  return out;
}

/**
 * Convert Markdown (or passthrough HTML) into Zotero-safe HTML.
 * Lets agents write clean Markdown instead of hand-escaping HTML inside JSON.
 */
export function markdownToZoteroHtml(input: string, title?: string): string {
  const trimmed = input.trim();
  // If already HTML (starts with <h1, <div, <p), pass through directly
  if (/^<(?:h[1-6]|div|p|ol|ul|section)\b/i.test(trimmed)) {
    return trimmed;
  }

  const lines = trimmed.split("\n");
  const out: string[] = [];
  if (title && !/^#\s+/.test(trimmed)) {
    out.push(`<h1>${escapeHtml(title)}</h1>`);
  }

  let listType: "ul" | "ol" | null = null;
  let paraBuf: string[] = [];

  const flushPara = () => {
    if (paraBuf.length) {
      out.push(`<p>${formatInline(paraBuf.join(" "))}</p>`);
      paraBuf = [];
    }
  };
  const closeList = () => {
    if (listType) {
      out.push(`</${listType}>`);
      listType = null;
    }
  };

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) {
      flushPara();
      closeList();
      continue;
    }

    const hMatch = line.match(/^(#{1,4})\s+(.+)$/);
    if (hMatch) {
      flushPara();
      closeList();
      const level = hMatch[1].length;
      out.push(`<h${level}>${formatInline(hMatch[2].trim())}</h${level}>`);
      continue;
    }

    const ulMatch = line.match(/^[-*]\s+(.+)$/);
    if (ulMatch) {
      flushPara();
      if (listType !== "ul") { closeList(); out.push("<ul>"); listType = "ul"; }
      out.push(`<li>${formatInline(ulMatch[1])}</li>`);
      continue;
    }

    const olMatch = line.match(/^\d+\.\s+(.+)$/);
    if (olMatch) {
      flushPara();
      if (listType !== "ol") { closeList(); out.push("<ol>"); listType = "ol"; }
      out.push(`<li>${formatInline(olMatch[1])}</li>`);
      continue;
    }

    const bqMatch = line.match(/^>\s+(.+)$/);
    if (bqMatch) {
      flushPara();
      closeList();
      out.push(`<blockquote><p>${formatInline(bqMatch[1])}</p></blockquote>`);
      continue;
    }

    closeList();
    paraBuf.push(line);
  }

  flushPara();
  closeList();
  return out.join("\n");
}

/**
 * Poka-yoke validator for Zotero notes before writing.
 * Catches out-of-range page jump links, raw LaTeX, and empty notes deterministically.
 */
export function validateNoteHtml(
  html: string,
  opts: { totalPages?: number; isCatalogue?: boolean } = {},
): NoteValidationResult {
  const issues: NoteValidationIssue[] = [];
  const plain = html.replace(/<[^>]+>/g, "").trim();

  if (!plain) {
    issues.push({ severity: "error", rule: "non_empty", message: "Note body is empty." });
  }

  // Check zotero://note/jump?page=N bounds
  const linkRe = /zotero:\/\/note\/jump\?([^"'\s>]+)/gi;
  let linkCount = 0;
  let match: RegExpExecArray | null;
  while ((match = linkRe.exec(html)) !== null) {
    linkCount++;
    const qs = new URLSearchParams(match[1].replace(/&amp;/g, "&"));
    const pageStr = qs.get("page");
    const pageNum = pageStr ? parseInt(pageStr, 10) : NaN;
    if (isNaN(pageNum) || pageNum < 1) {
      issues.push({
        severity: "error",
        rule: "invalid_page_link",
        message: `Invalid page in jump link: "zotero://note/jump?${match[1]}"`,
      });
    } else if (opts.totalPages && opts.totalPages > 0 && pageNum > opts.totalPages) {
      issues.push({
        severity: "error",
        rule: "page_out_of_range",
        message: `Jump link page=${pageNum} exceeds paper totalPages=${opts.totalPages}.`,
      });
    }
  }

  // Check raw LaTeX (Zotero notes do not render LaTeX)
  const latexInline = plain.match(/(?<!\\)\$[^$\n]{1,60}\$/);
  const latexCmd = plain.match(/\\(?:mathcal|mathbb|frac|sum|argmin|argmax|alpha|beta|lambda|sigma|Delta)\b/);
  if (latexInline || latexCmd) {
    issues.push({
      severity: "warning",
      rule: "raw_latex",
      message: `Detected raw LaTeX (${(latexInline?.[0] || latexCmd?.[0] || "").slice(0, 40)}). Zotero does not render LaTeX — use Unicode/HTML entities instead.`,
    });
  }

  // Check Catalogue link density
  if (opts.isCatalogue && opts.totalPages && opts.totalPages >= 4 && linkCount < opts.totalPages) {
    issues.push({
      severity: "warning",
      rule: "low_link_density",
      message: `Catalogue has only ${linkCount} jump link(s) for a ${opts.totalPages}-page paper (recommended ≥${opts.totalPages * 2}).`,
    });
  }

  return {
    valid: !issues.some((i) => i.severity === "error"),
    linkCount,
    issues,
  };
}
