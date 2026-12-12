/**
 * Per-page paper text: offline pymupdf4llm extraction first (all pages, markdown with tables/headings),
 * live Zotero reader as a fallback (only the pages PDF.js has loaded — usually just those near the viewport).
 */

import type { ZoteroPairClient } from "../sdk/index.js";

export interface PaperPages {
  pages: Array<{ page: number; text: string }>;
  totalPages: number;
  method: "offline" | "live";
  /** Pages that could not be read (only possible with method "live"). */
  missing: number[];
  /** Why the offline path was not used (for diagnostics), when it wasn't. */
  offlineError?: string;
}

/** Read every page of a paper. Never silently partial: `missing` lists what the live fallback could not see. */
export async function readPaperPages(zp: ZoteroPairClient, key?: string): Promise<PaperPages> {
  let offlineError: string | undefined;
  try {
    const pathResult = await zp.pdfPath(key);
    if (pathResult.path) {
      const { extractAndCache } = await import("./index.js");
      const r = await extractAndCache(pathResult.path, { itemKey: key });
      return {
        pages: r.pages.map(({ page, text }) => ({ page, text })),
        totalPages: r.totalPages,
        method: "offline",
        missing: [],
      };
    }
    offlineError = pathResult.error || "no local PDF path";
  } catch (e) {
    offlineError = e instanceof Error ? e.message.split("\n")[0] : String(e);
  }

  const live = await zp.readAllPages(key);
  const have = new Set(live.pages.filter((p) => p.text.trim()).map((p) => p.page));
  const missing: number[] = [];
  for (let p = 1; p <= live.totalPages; p++) if (!have.has(p)) missing.push(p);
  return { pages: live.pages, totalPages: live.totalPages, method: "live", missing, offlineError };
}

/**
 * Clean pymupdf4llm page markdown for *indexing* (the raw markdown stays available via `zp paper read`):
 * drops image links (local file paths), OCR "picture text" blocks (axis labels that duplicate captions),
 * HTML comments, `<br>` / `<sup>` / `<sub>` tags, and bold/italic markers.
 */
export function cleanPageText(text: string): string {
  return text
    .replace(/<!--\s*Start of picture text\s*-->[\s\S]*?<!--\s*End of picture text\s*-->/gi, "")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, "")
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<br\s*\/?>/gi, " ")
    .replace(/<\/?(?:sup|sub)>/gi, "")
    .replace(/\*\*([^*\n]+)\*\*/g, "$1")
    .replace(/(^|[\s(])_([^_\n]+)_(?=[\s).,;:]|$)/g, "$1$2")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}
