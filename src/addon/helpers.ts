import type { JumpParams, Params } from "./types.js";

const JUMP_PATTERNS = ["zotero://note/jump", "/zotero-pair/jump"];

export function parseJumpUrl(href: string | null | undefined): JumpParams | null {
  if (!href) return null;
  if (!JUMP_PATTERNS.some((p) => href.includes(p))) return null;
  const qIdx = href.indexOf("?");
  if (qIdx < 0) return null;
  const qs = href.substring(qIdx + 1);
  const params: Record<string, string> = {};
  for (const pair of qs.split("&")) {
    const [k, v] = pair.split("=");
    params[decodeURIComponent(k)] = decodeURIComponent(v || "");
  }
  const page = parseInt(params.page, 10);
  if (isNaN(page) || page < 1) return null;
  return {
    page,
    target: params.target || "",
    attach: params.attach || "",
    x: params.x || "",
    y: params.y || "",
    w: params.w || "",
    h: params.h || "",
  };
}

export function fmtCreators(
  creators: Array<{ firstName?: string; lastName?: string; name?: string }>,
): string {
  if (!creators?.length) return "";
  return creators
    .map((x) => [x.firstName, x.lastName].filter(Boolean).join(" ") || x.name || "")
    .join(", ");
}

export function parseParams(req: {
  searchParams?: URLSearchParams | Iterable<[string, string]>;
  query?: Record<string, string>;
}): Params {
  const o: Params = {};
  if (req.searchParams) {
    for (const [k, v] of req.searchParams) o[k] = v;
  }
  if (req.query) {
    for (const k of Object.keys(req.query)) o[k] = req.query[k];
  }
  return o;
}

export function flattenOutline(
  items: Array<{ title?: string; pageIndex?: number; items?: unknown[] }> | null | undefined,
  depth: number,
): Array<{ title: string; pageIndex: number | null; depth: number }> {
  if (!items) return [];
  const out: Array<{ title: string; pageIndex: number | null; depth: number }> = [];
  for (const item of items) {
    out.push({
      title: item.title || "",
      pageIndex: item.pageIndex ?? null,
      depth,
    });
    if (Array.isArray((item as Record<string, unknown>).items) && ((item as Record<string, unknown>).items as unknown[]).length) {
      out.push(
        ...flattenOutline(
          (item as { items: Array<{ title?: string; pageIndex?: number; items?: unknown[] }> }).items,
          depth + 1,
        ),
      );
    }
  }
  return out;
}

export function buildWordsFromChars(
  chars: Array<{ c: string; rect: [number, number, number, number]; wordBreakAfter?: boolean }>,
): Array<{ text: string; rect: number[]; charIndex: number }> {
  const words: Array<{ text: string; rect: number[]; charIndex: number }> = [];
  let cw = { text: "", rect: null as number[] | null, ci: 0 };

  for (let i = 0; i < chars.length; i++) {
    const ch = chars[i];
    if (!cw.rect) {
      cw = { text: ch.c, rect: [...ch.rect], ci: i };
    } else {
      cw.text += ch.c;
      cw.rect[0] = Math.min(cw.rect[0], ch.rect[0]);
      cw.rect[1] = Math.min(cw.rect[1], ch.rect[1]);
      cw.rect[2] = Math.max(cw.rect[2], ch.rect[2]);
      cw.rect[3] = Math.max(cw.rect[3], ch.rect[3]);
    }
    if (ch.wordBreakAfter || i === chars.length - 1) {
      if (cw.text.trim()) {
        words.push({ text: cw.text.trim(), rect: cw.rect!, charIndex: cw.ci });
      }
      cw = { text: "", rect: null, ci: 0 };
    }
  }
  return words;
}

export function buildLinesFromWords(
  words: Array<{ text: string; rect: number[]; charIndex: number }>,
  threshold = 3,
): Array<{ text: string; rect: number[] }> {
  const lines: Array<{ text: string; rect: number[] }> = [];
  let cur = { text: "", rect: null as number[] | null };

  for (const w of words) {
    if (!cur.rect) {
      cur = { text: w.text, rect: [...w.rect] };
    } else if (Math.abs(w.rect[1] - cur.rect[1]) < threshold) {
      cur.text += " " + w.text;
      cur.rect[2] = w.rect[2];
    } else {
      lines.push({ text: cur.text, rect: cur.rect });
      cur = { text: w.text, rect: [...w.rect] };
    }
  }
  if (cur.text) lines.push({ text: cur.text, rect: cur.rect! });
  return lines;
}

export function buildSearchableText(
  chars: Array<{ c: string; wordBreakAfter?: boolean }>,
): { text: string; textToChar: number[] } {
  let text = "";
  const textToChar: number[] = [];
  for (let ci = 0; ci < chars.length; ci++) {
    textToChar.push(ci);
    text += chars[ci].c;
    if (chars[ci].wordBreakAfter && ci < chars.length - 1) {
      textToChar.push(-1);
      text += " ";
    }
  }
  return { text, textToChar };
}

export function findMatchRects(
  chars: Array<{ rect: [number, number, number, number] }>,
  textToChar: number[],
  text: string,
  query: string,
  maxResults: number,
): Array<{ page: number; text: string; context: string; rect: number[]; charIndex: number }> {
  const lowerText = text.toLowerCase();
  const lowerQuery = query.toLowerCase();
  const matches: Array<{ page: number; text: string; context: string; rect: number[]; charIndex: number }> = [];
  let idx = lowerText.indexOf(lowerQuery);

  while (idx !== -1 && matches.length < maxResults) {
    let startCI = -1, endCI = -1;
    for (let ti = idx; ti < idx + lowerQuery.length && ti < textToChar.length; ti++) {
      const ci = textToChar[ti];
      if (ci >= 0) {
        if (startCI < 0) startCI = ci;
        endCI = ci;
      }
    }
    if (startCI >= 0 && endCI >= 0) {
      const sr = chars[startCI].rect;
      const er = chars[endCI].rect;
      const rect = [
        Math.min(sr[0], er[0]), Math.min(sr[1], er[1]),
        Math.max(sr[2], er[2]), Math.max(sr[3], er[3]),
      ];
      const ctxS = Math.max(0, idx - 40);
      const ctxE = Math.min(text.length, idx + lowerQuery.length + 40);
      matches.push({
        page: 0, // caller fills in
        text: text.substring(idx, idx + lowerQuery.length),
        context: text.substring(ctxS, ctxE),
        rect,
        charIndex: startCI,
      });
    }
    idx = lowerText.indexOf(lowerQuery, idx + 1);
  }
  return matches;
}

export function parsePageList(spec: string | null | undefined, maxPage = 9999): number[] {
  if (!spec) return [];
  const result: number[] = [];
  const parts = spec.split(",").map((s) => s.trim()).filter(Boolean);
  for (const part of parts) {
    if (part.includes("-")) {
      const [startStr, endStr] = part.split("-");
      const start = parseInt(startStr, 10);
      const end = parseInt(endStr, 10);
      if (!isNaN(start) && !isNaN(end)) {
        for (let p = Math.max(1, start); p <= Math.min(maxPage, end); p++) {
          if (!result.includes(p)) result.push(p);
        }
      }
    } else {
      const p = parseInt(part, 10);
      if (!isNaN(p) && p >= 1 && p <= maxPage && !result.includes(p)) {
        result.push(p);
      }
    }
  }
  return result.sort((a, b) => a - b);
}
