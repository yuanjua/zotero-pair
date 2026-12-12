/**
 * Paper commands: silent read-only exploration, full-text extraction, search, and capture.
 */

import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { CommandDef } from "../registry.js";
import {
  CliError,
  EXIT_CODES,
  emit,
  intFlag,
  fmtOverview,
  fmtReadPages,
  fmtOutline,
  fmtFind,
  fmtPage,
  fmtItem,
  fmtGraph,
  fmtReadAround,
  fmtAnnotationsMap,
  fmtCitations,
  fmtViewport,
  type D,
} from "../output.js";
import { extractAnchors, readFullPaper } from "../markdown.js";

export const paperCommands: CommandDef[] = [
  {
    group: "paper",
    name: "ingest",
    summary: "Overview + ground-truth anchors + full paper markdown in ONE call",
    usage: "zp paper ingest [KEY] [--key K] [--out-dir DIR] [--json[=fields]]",
    readOnly: true,
    flags: [
      { name: "--key K", description: "Zotero item key (default: active reader paper)" },
      { name: "--out-dir DIR", description: "Save content.md, anchors.json & meta.json to DIR; print compact summary to stdout" },
    ],
    examples: [
      "zp paper ingest --out-dir /tmp/zp-paper",
      "zp paper ingest ABC123 --json=meta,anchors",
    ],
    run: async ({ zp, positional, flags, json, fields }) => {
      const key = flags.key || positional[0];
      const overview = await zp.overview(key);
      if (overview.error) {
        throw new CliError(
          "paper_not_found",
          overview.error,
          "Check the item key with 'zp status', 'zp collection view', or 'zp library search'.",
          EXIT_CODES.RUNTIME,
        );
      }

      const resolvedKey = key || overview.meta.key;
      const content = await readFullPaper(zp, resolvedKey);
      const anchors = extractAnchors(content.markdown);

      if (flags["out-dir"]) {
        const outDir = flags["out-dir"];
        mkdirSync(outDir, { recursive: true });
        const mdPath = join(outDir, "content.md");
        const anchorsPath = join(outDir, "anchors.json");
        const metaPath = join(outDir, "meta.json");
        writeFileSync(mdPath, content.markdown);
        writeFileSync(anchorsPath, JSON.stringify(anchors, null, 2));
        writeFileSync(metaPath, JSON.stringify({
          meta: overview.meta,
          totalPages: overview.totalPages,
          outline: overview.outline,
          existingNotes: overview.existingNotes,
          annotationCount: overview.annotations?.length || 0,
          extractionMethod: content.method,
          charCount: content.markdown.length,
        }, null, 2));

        const summary = {
          meta: overview.meta,
          totalPages: overview.totalPages,
          extractionMethod: content.method,
          charCount: content.markdown.length,
          anchorCount: anchors.length,
          existingNotes: overview.existingNotes,
          files: { markdown: mdPath, anchors: anchorsPath, meta: metaPath },
        };
        emit(
          summary,
          (d: D) => {
            const m = d.meta as D;
            const f = d.files as D;
            const lines = [
              `Ingested: "${m.title}" (${m.key})`,
              `Pages: ${d.totalPages}, Method: ${d.extractionMethod}, Chars: ${d.charCount}, Anchors: ${d.anchorCount}`,
              `Saved files:`,
              `  markdown: ${f.markdown}`,
              `  anchors:  ${f.anchors}`,
              `  meta:     ${f.meta}`,
            ];
            return lines.join("\n");
          },
          json,
          fields,
        );
        return;
      }

      const payload = {
        meta: overview.meta,
        totalPages: overview.totalPages,
        outline: overview.outline,
        existingNotes: overview.existingNotes,
        annotationCount: overview.annotations?.length || 0,
        extractionMethod: content.method,
        charCount: content.markdown.length,
        anchors,
        markdown: content.markdown,
      };
      emit(
        payload,
        () => {
          const lines = [
            fmtOverview(overview as unknown as D),
            `\nExtraction: ${content.method}, ${content.markdown.length} chars`,
          ];
          if (anchors.length) {
            lines.push(`\nAnchors (${anchors.length}):`);
            for (const a of anchors) lines.push(`  ${a.type} "${a.label}" → p.${a.page}`);
          }
          lines.push("===");
          lines.push(content.markdown);
          return lines.join("\n");
        },
        json,
        fields,
      );
    },
  },
  {
    group: "paper",
    name: "view",
    summary: "Paper metadata, outline, existing notes, and annotations",
    usage: "zp paper view [KEY] [--key K] [--json[=fields]]",
    readOnly: true,
    flags: [{ name: "--key K", description: "Zotero item key (default: active reader)" }],
    examples: ["zp paper view", "zp paper view ABC123 --json=meta,totalPages"],
    run: async ({ zp, positional, flags, json, fields }) => {
      const key = flags.key || positional[0];
      emit(await zp.overview(key), fmtOverview, json, fields);
    },
  },
  {
    group: "paper",
    name: "read",
    summary: "Full paper markdown with <!-- PAGE N --> markers (offline first, live fallback)",
    usage: "zp paper read [KEY] [--key K] [--out FILE] [--json]",
    readOnly: true,
    flags: [
      { name: "--key K", description: "Zotero item key (default: active reader)" },
      { name: "--out FILE", description: "Write markdown to FILE instead of stdout" },
    ],
    examples: ["zp paper read --out /tmp/paper.md", "zp paper read ABC123"],
    run: async ({ zp, positional, flags, json, fields }) => {
      const key = flags.key || positional[0];
      const ra = await readFullPaper(zp, key);
      if (ra.missing.length) {
        console.error(
          `⚠ Only ${ra.totalPages - ra.missing.length}/${ra.totalPages} pages were readable: the live reader only exposes pages near the viewport. ` +
          `Install offline extraction for the full text: zp rag setup`,
        );
      }
      if (flags.out) {
        writeFileSync(flags.out, ra.markdown);
        emit(
          { itemKey: key || null, totalPages: ra.totalPages, method: ra.method, missing: ra.missing, charCount: ra.markdown.length, savedTo: flags.out },
          (d: D) => `Saved ${d.totalPages} pages (${d.charCount} chars, method=${d.method}) to ${d.savedTo}`,
          json,
          fields,
        );
        return;
      }
      if (json) {
        emit({ itemKey: key || null, totalPages: ra.totalPages, method: ra.method, missing: ra.missing, charCount: ra.markdown.length, markdown: ra.markdown }, () => "", true, fields);
      } else {
        const ov = await zp.overview(key).catch(() => null);
        if (ov && !ov.error) {
          console.log(`Paper: "${(ov.meta as D).title}" (${(ov.meta as D).key})`);
          console.log(`Pages: ${ra.totalPages}, Method: ${ra.method}, Chars: ${ra.markdown.length}`);
          console.log("---");
        }
        console.log(ra.markdown);
      }
    },
  },
  {
    group: "paper",
    name: "pages",
    summary: "Read a batch of pages from Zotero reader (max 8 per call)",
    usage: "zp paper pages [--from N] [--to M] [--key K]",
    readOnly: true,
    flags: [
      { name: "--from N", description: "Start page (1-indexed, default: 1)" },
      { name: "--to M", description: "End page (1-indexed, default: from + 7)" },
      { name: "--key K", description: "Zotero item key (default: active reader)" },
    ],
    examples: ["zp paper pages --from 1 --to 8", "zp paper pages --from 9 --to 16 --key ABC123"],
    run: async ({ zp, flags, json, fields }) => {
      const from = intFlag(flags.from || "1", "from");
      const to = intFlag(flags.to || String(from + 7), "to");
      emit(await zp.readPages(from, to, flags.key), fmtReadPages, json, fields);
    },
  },
  {
    group: "paper",
    name: "page",
    summary: "Single page text and optional line/word bounding boxes",
    usage: "zp paper page [PAGE] [--page N] [--detail lines|words]",
    readOnly: true,
    flags: [
      { name: "--page N", description: "1-indexed page number (default: current page)" },
      { name: "--detail MODE", description: "Include 'lines' or 'words' coordinates" },
    ],
    examples: ["zp paper page 3", "zp paper page --page 5 --detail lines"],
    run: async ({ zp, positional, flags, json, fields }) => {
      const pageStr = flags.page || positional[0];
      emit(
        await zp.pageText(pageStr ? intFlag(pageStr, "page") : undefined, flags.detail as "lines" | "words" | undefined),
        fmtPage,
        json,
        fields,
      );
    },
  },
  {
    group: "paper",
    name: "context",
    summary: "Text around the user's current viewport (current page + neighbors)",
    usage: "zp paper context [--chars N]",
    readOnly: true,
    flags: [{ name: "--chars N", description: "Neighbor character budget (default: 2000)" }],
    examples: ["zp paper context --chars 3000"],
    run: async ({ zp, flags, json, fields }) => {
      emit(await zp.readAround(intFlag(flags.chars || "2000", "chars")), fmtReadAround, json, fields);
    },
  },
  {
    group: "paper",
    name: "screenshot",
    summary: "Capture the active reader viewport as a PNG",
    usage: "zp paper screenshot --save PATH [--force] [--max-dim N]",
    readOnly: true,
    flags: [
      { name: "--save PATH", description: "Output PNG file path" },
      { name: "--force", description: "Bypass screenshot cache" },
      { name: "--max-dim N", description: "Max width/height in pixels" },
    ],
    examples: ["zp paper screenshot --save /tmp/zp-view.png"],
    run: async ({ zp, flags, json, fields }) => {
      const result = await zp.capture({
        force: flags.force === "true",
        maxDim: flags["max-dim"] ? intFlag(flags["max-dim"], "max-dim") : undefined,
      });
      if (flags.save && result.image) {
        const b64 = result.image.replace(/^data:image\/png;base64,/, "");
        writeFileSync(flags.save, Buffer.from(b64, "base64"));
        emit(
          { ok: true, savedTo: flags.save, page: result.page, cached: Boolean(result.cached) },
          (d: D) => `Screenshot saved: ${d.savedTo} (page ${d.page}${d.cached ? ", cached" : ""})`,
          json,
          fields,
        );
      } else if (result.image && result.image.length > 1000) {
        emit(
          { ok: true, page: result.page, chars: result.image.length },
          (d: D) => `Screenshot available (page ${d.page}, ${d.chars} chars). Use --save <path>.`,
          json,
          fields,
        );
      } else {
        emit(result, (d: D) => JSON.stringify(d, null, 2), json, fields);
      }
    },
  },
  {
    group: "paper",
    name: "capture",
    summary: "Offscreen page screenshot without changing the user's viewport",
    usage: "zp paper capture [PAGE] [--page N --save FILE | --pages 3,5 --dir DIR]",
    readOnly: true,
    flags: [
      { name: "--page N", description: "Single 1-indexed page number" },
      { name: "--save FILE", description: "Output PNG path (single page)" },
      { name: "--pages 3,5,7", description: "Comma-separated page list" },
      { name: "--dir DIR", description: "Output directory (multi-page)" },
      { name: "--max-dim N", description: "Max dimension in pixels (default: 1200)" },
    ],
    examples: [
      "zp paper capture --page 4 --save /tmp/fig.png",
      "zp paper capture --pages 4,7,9 --dir /tmp/zp-figs",
    ],
    run: async ({ zp, positional, flags, json, fields }) => {
      const maxDim = flags["max-dim"] ? intFlag(flags["max-dim"], "max-dim") : 1200;
      if (flags.pages) {
        const result = await zp.capturePages(flags.pages, maxDim);
        if (result.error) throw new CliError("capture_failed", result.error, "Check that the paper is open in Zotero.");
        if (flags.dir && result.pages) {
          mkdirSync(flags.dir, { recursive: true });
          const saved: string[] = [];
          for (const item of result.pages) {
            if (item.image) {
              const b64 = item.image.replace(/^data:image\/png;base64,/, "");
              const fp = join(flags.dir, `page-${item.page}.png`);
              writeFileSync(fp, Buffer.from(b64, "base64"));
              saved.push(fp);
            }
          }
          emit({ ok: true, dir: flags.dir, saved }, (d: D) => `Saved ${(d.saved as string[]).length} page(s) to ${d.dir}`, json, fields);
        } else if (result.pages) {
          emit({ ok: true, count: result.pages.length }, (d: D) => `Offscreen capture: ${d.count} page(s) ready. Use --dir <path>.`, json, fields);
        } else {
          emit(result, (d: D) => JSON.stringify(d, null, 2), json, fields);
        }
        return;
      }

      const pageStr = positional[0] || flags.page;
      if (!pageStr) {
        throw new CliError("missing_param", "--page or --pages required", "Usage: zp paper capture --page 4 --save /tmp/p4.png", EXIT_CODES.USAGE);
      }
      const result = await zp.capturePage(intFlag(pageStr, "page"), maxDim);
      if (result.error) throw new CliError("capture_failed", result.error, "Verify page number and active reader.");
      if (flags.save && result.image) {
        const b64 = result.image.replace(/^data:image\/png;base64,/, "");
        writeFileSync(flags.save, Buffer.from(b64, "base64"));
        emit(
          { ok: true, savedTo: flags.save, page: result.page, totalPages: result.totalPages },
          (d: D) => `Offscreen capture saved: ${d.savedTo} (page ${d.page}/${d.totalPages})`,
          json,
          fields,
        );
      } else if (result.image && result.image.length > 1000) {
        emit(
          { ok: true, page: result.page, totalPages: result.totalPages },
          (d: D) => `Offscreen capture ready (page ${d.page}/${d.totalPages}). Use --save <path>.`,
          json,
          fields,
        );
      } else {
        emit(result, (d: D) => JSON.stringify(d, null, 2), json, fields);
      }
    },
  },
  {
    group: "paper",
    name: "outline",
    summary: "PDF table of contents / bookmarks",
    usage: "zp paper outline [--json]",
    readOnly: true,
    examples: ["zp paper outline"],
    run: async ({ zp, json, fields }) => {
      emit(await zp.outline(), fmtOutline, json, fields);
    },
  },
  {
    group: "paper",
    name: "search",
    summary: "Silent full-text search inside the active PDF (never navigates)",
    usage: "zp paper search <QUERY> [--query '...'] [--max-results N]",
    readOnly: true,
    flags: [
      { name: "--query TEXT", description: "Search phrase (or pass as positional arg)" },
      { name: "--max-results N", description: "Maximum matches (default: 50)" },
      { name: "--navigate", description: "Also jump viewer to first match" },
    ],
    examples: ['zp paper search "Figure 3"', 'zp paper search --query "ablation" --json'],
    run: async ({ zp, positional, flags, json, fields }) => {
      const query = flags.query || positional.join(" ");
      if (!query) {
        throw new CliError("missing_param", "Search query is required", 'Usage: zp paper search "Figure 3"', EXIT_CODES.USAGE);
      }
      emit(
        await zp.search(query, { maxResults: intFlag(flags["max-results"] || "50", "max-results"), navigate: flags.navigate === "true" }),
        fmtFind,
        json,
        fields,
      );
    },
  },
  {
    group: "paper",
    name: "item",
    summary: "Full item metadata, child notes, attachments, and annotations",
    usage: "zp paper item <KEY> [--json]",
    readOnly: true,
    examples: ["zp paper item ABC123"],
    run: async ({ zp, positional, flags, json, fields }) => {
      const key = positional[0] || flags.key;
      if (!key) {
        throw new CliError("missing_param", "Item key is required", "Usage: zp paper item <KEY> (find keys via 'zp status' or 'zp library search')", EXIT_CODES.USAGE);
      }
      emit(await zp.itemDetail(key), fmtItem, json, fields);
    },
  },
  {
    group: "paper",
    name: "graph",
    summary: "Related items, shared-tag siblings, and reading history",
    usage: "zp paper graph [KEY] [--key K]",
    readOnly: true,
    examples: ["zp paper graph", "zp paper graph ABC123"],
    run: async ({ zp, positional, flags, json, fields }) => {
      emit(await zp.graph(flags.key || positional[0]), fmtGraph, json, fields);
    },
  },
  {
    group: "paper",
    name: "citations",
    summary: "Citation overlays on a page or entire paper",
    usage: "zp paper citations [--page N] [--json]",
    flags: [{ name: "--page N", description: "1-indexed page (default: whole paper)" }],
    readOnly: true,
    examples: ["zp paper citations --page 2"],
    run: async ({ zp, flags, json, fields }) => {
      emit(await zp.citations(flags.page ? intFlag(flags.page, "page") : undefined), fmtCitations, json, fields);
    },
  },
  {
    group: "paper",
    name: "annotations",
    summary: "Annotations with PDF coordinates",
    usage: "zp paper annotations [--page N] [--json]",
    flags: [{ name: "--page N", description: "1-indexed page (default: whole paper)" }],
    readOnly: true,
    examples: ["zp paper annotations", "zp paper annotations --page 4 --json"],
    run: async ({ zp, flags, json, fields }) => {
      emit(await zp.annotations(flags.page ? intFlag(flags.page, "page") : undefined), fmtAnnotationsMap, json, fields);
    },
  },
  {
    group: "paper",
    name: "viewport",
    summary: "Scroll offsets, zoom scale, and visible pages",
    usage: "zp paper viewport [--json]",
    readOnly: true,
    examples: ["zp paper viewport"],
    run: async ({ zp, json, fields }) => {
      emit(await zp.viewport(), fmtViewport, json, fields);
    },
  },
  {
    group: "paper",
    name: "pdf-path",
    summary: "Local filesystem path to a paper's PDF attachment",
    usage: "zp paper pdf-path [KEY] [--key K]",
    readOnly: true,
    examples: ["zp paper pdf-path", "zp paper pdf-path ABC123"],
    run: async ({ zp, positional, flags, json, fields }) => {
      const result = await zp.pdfPath(flags.key || positional[0]);
      if (result.error) throw new CliError("not_found", result.error, "Check the item key or verify a PDF is attached.");
      emit(
        result,
        (d: D) => {
          const lines = [`"${d.title}" (${d.itemKey})`, `  PDF: ${d.path || "(not found on disk)"}`];
          if (d.attachmentKey) lines.push(`  Attachment key: ${d.attachmentKey}`);
          return lines.join("\n");
        },
        json,
        fields,
      );
    },
  },
  {
    group: "paper",
    name: "extract",
    summary: "Offline PDF → markdown extraction via pymupdf4llm (cached in ~/.zpdb/extracted)",
    usage: "zp paper extract [PDF_PATH] [--key K] [--force]",
    readOnly: true,
    flags: [
      { name: "--key K", description: "Zotero item key (resolves local PDF path automatically)" },
      { name: "--force", description: "Re-extract even if cached" },
    ],
    examples: ["zp paper extract --key ABC123", "zp paper extract /path/to/paper.pdf"],
    run: async ({ zp, positional, flags, json, fields }) => {
      const { extractAndCache } = await import("../../extract/index.js");
      let pdfPath = positional[0];
      if (!pdfPath) {
        const pathResult = await zp.pdfPath(flags.key);
        if (pathResult.error || !pathResult.path) {
          throw new CliError("pdf_not_found", pathResult.error || "No PDF path found", "Check item key or pass a direct PDF file path.");
        }
        pdfPath = pathResult.path;
      }
      const result = await extractAndCache(pdfPath, { itemKey: flags.key, force: flags.force === "true" });
      emit(
        { ...result, markdown: result.markdown.substring(0, 500) + "..." },
        (d: D) => [
          `Extracted: ${d.totalPages} pages, ${(d.images as unknown[]).length} images, ${d.tableCount} tables`,
          `  chars: ${d.charCount}, time: ${d.durationMs}ms`,
          `  cached at: ~/.zpdb/extracted/`,
        ].join("\n"),
        json,
        fields,
      );
    },
  },
];
