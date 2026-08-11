#!/usr/bin/env node
/**
 * zotero-pair CLI — AI agent ↔ Zotero gateway.
 * All page numbers are 1-indexed (page 1 = first page).
 * Output is natural language for token efficiency.
 */

import { writeFileSync } from "node:fs";

const BASE = process.env.ZOTERO_PAIR_URL || "http://127.0.0.1:23119/zotero-pair";

async function get<T>(path: string, params: Record<string, string> = {}): Promise<T> {
  const qs = new URLSearchParams(params);
  const sep = Object.keys(params).length ? "?" : "";
  const res = await fetch(`${BASE}${path}${sep}${qs}`);
  if (!res.ok) throw new Error(`HTTP ${res.status}: ${await res.text().catch(() => "")}`);
  return res.json() as Promise<T>;
}

async function post<T>(path: string, body: Record<string, unknown>): Promise<T> {
  const res = await fetch(`${BASE}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}: ${await res.text().catch(() => "")}`);
  return res.json() as Promise<T>;
}

function usage(): void {
  console.log(`zotero-pair — AI agent ↔ Zotero gateway

Usage: zotero-pair <command> [options]

READ:
  status                Connection check
  reader                Current paper, page, selected text
  context               Current page + neighbor text (--chars N)
  outline               PDF table of contents
  pagetext              Page text (--page N, --detail lines for boxes)
  screenshot            Viewport PNG (--save path)
  item <key>            Item metadata + children
  collection            Collection items (--key K, --source sidebar|reader)
  graph                 Related items + tags (--key K)

INGEST:
  ingest                Paper metadata + outline (--key K)
  ingest-pages          Page text batch (--from N --to M, max 8)
  ingest-write          Write notes (JSON from stdin)

WRITE:
  navigate <page>       Jump to page (1-indexed)
  search --query '…'    Find text + auto-navigate
  annotate --text '…'   Add annotation (--page N)
  notify --message '…'  Toast notification
  skill-done            Signal completion (--skill name)
  exec --code '…'       Run JS in Zotero runtime

CONFIG:
  config                Button config (--set-buttons to write from stdin)
  watch                 Poll for button clicks (--wait N seconds)

All page numbers are 1-indexed.
`);
}

function parseArgs(argv: string[]): { command: string; positional: string[]; flags: Record<string, string> } {
  const flags: Record<string, string> = {};
  const positional: string[] = [];
  let command = "";
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (!command && !arg.startsWith("-")) { command = arg; }
    else if (arg.startsWith("--")) {
      const eqIdx = arg.indexOf("=");
      if (eqIdx > 2) { flags[arg.slice(2, eqIdx)] = arg.slice(eqIdx + 1); continue; }
      const key = arg.slice(2);
      if (key === "help") { flags.help = "true"; continue; }
      if (key === "no-navigate" || key === "force" || key === "json") { flags[key] = "true"; continue; }
      const next = argv[i + 1];
      if (next && !next.startsWith("--")) { flags[key] = next; i++; }
      else { flags[key] = "true"; }
    } else if (arg === "-h") { flags.help = "true"; }
    else { positional.push(arg); }
  }
  return { command, positional, flags };
}

// Natural language formatters per command

type D = Record<string, unknown>;

function fmtStatus(d: D): string {
  return `Connected: ${d.connected ? "yes" : "no"}, plugin ${d.plugin} v${d.version}, Zotero ${d.zoteroVersion}`;
}

function fmtReader(d: D): string {
  if (!d.active) return "No active reader.";
  const lines = [`Reading: "${d.title}" by ${d.creators}`];
  lines.push(`Page ${d.page}/${d.totalPages}, key=${d.itemKey}`);
  if (d.selectedText) lines.push(`Selected: "${d.selectedText}"`);
  if (d.annotationCount) lines.push(`Annotations: ${d.annotationCount}`);
  const tabs = d.openTabs as D[] | undefined;
  if (tabs && tabs.length > 1) {
    lines.push(`Other tabs: ${tabs.filter(t => !t.selected).map(t => `"${(t.title as string || "").substring(0, 50)}"`).join(", ")}`);
  }
  return lines.join("\n");
}

function fmtContext(d: D): string {
  if (!d.active) return "No active reader.";
  if (!d.context) return `No text for "${d.title}" — ${d.reason || "not indexed"}.`;
  const lines = [`"${d.title}" p.${d.page}/${d.totalPages}`];
  if (d.selectedText) lines.push(`Selected: "${d.selectedText}"`);
  lines.push("---");
  lines.push(d.context as string);
  return lines.join("\n");
}

function fmtOutline(d: D): string {
  if (!d.active) return "No active reader.";
  const items = d.outline as Array<{ title: string; page: number; depth: number }> | undefined;
  if (!items?.length) return `"${d.title}": no outline available.`;
  const lines = [`"${d.title}" outline (p.${d.currentPage}/${d.totalPages}):`];
  for (const e of items) {
    lines.push(`${"  ".repeat(e.depth)}${e.title} → p.${e.page}`);
  }
  return lines.join("\n");
}

function fmtPagetext(d: D): string {
  if (!d.active) return "No active reader.";
  if (d.error) return `Page ${d.page}: ${d.error}`;
  const lines = [`Page ${d.page}/${d.totalPages} (${d.charCount} chars, ${d.lineCount} lines)`];
  lines.push("---");
  lines.push(d.text as string);
  if (d.lines) {
    lines.push("---\nLines with boxes:");
    for (const l of d.lines as Array<{ text: string; y: number }>) {
      lines.push(`  y=${l.y}: ${l.text}`);
    }
  }
  return lines.join("\n");
}

function fmtItem(d: D): string {
  const it = d.item as D;
  const lines = [`"${it.title}" (${it.itemType})`];
  lines.push(`Authors: ${it.creators}, Date: ${it.date}`);
  if (it.doi) lines.push(`DOI: ${it.doi}`);
  if (it.abstract) lines.push(`Abstract: ${(it.abstract as string).substring(0, 300)}`);
  lines.push(`Key: ${it.key}, Tags: ${(it.tags as string[])?.join(", ") || "none"}`);
  const children = d.children as D[] | undefined;
  if (children?.length) {
    lines.push("Children:");
    for (const c of children) lines.push(`  ${c.type}: ${c.title || (c.content as string || "").substring(0, 80)} (${c.key})`);
  }
  const annos = d.annotations as D[] | undefined;
  if (annos?.length) {
    lines.push(`Annotations (${annos.length}):`);
    for (const a of annos.slice(0, 10)) lines.push(`  [${a.type}] p.${a.page}: ${(a.text as string || "").substring(0, 80)}`);
    if (annos.length > 10) lines.push(`  ... and ${annos.length - 10} more`);
  }
  return lines.join("\n");
}

function fmtCollection(d: D): string {
  if (d.error) return d.error as string;
  const items = d.items as D[];
  const lines = [`Collection "${d.collectionName}" (${d.itemCount} items, source: ${d.source}):`];
  for (const it of items) {
    const idx = it.hasIndex ? " [indexed]" : "";
    lines.push(`  ${it.key}: "${it.title}" — ${it.creators} (${it.date})${idx}`);
  }
  return lines.join("\n");
}

function fmtGraph(d: D): string {
  if (d.error) return d.error as string;
  const lines = [`"${d.title}" (${d.itemKey})`];
  lines.push(`Tags: ${(d.tags as string[])?.join(", ") || "none"}`);
  const related = d.related as D[] | undefined;
  if (related?.length) {
    lines.push("Related:");
    for (const r of related) lines.push(`  "${r.title}" (${r.key}) — ${r.creators}`);
  }
  const siblings = d.tagSiblings as D[] | undefined;
  if (siblings?.length) {
    lines.push("Tag siblings:");
    for (const s of siblings) lines.push(`  "${s.title}" (${s.key}) shared: ${(s.sharedTags as string[])?.join(", ")}`);
  }
  return lines.join("\n");
}

function fmtIngest(d: D): string {
  if (d.error) return d.error as string;
  const m = d.meta as D;
  const lines = [`Paper: "${m.title}"`];
  lines.push(`Authors: ${m.creators}, Date: ${m.date}, Key: ${m.key}`);
  if (m.abstract) lines.push(`Abstract: ${(m.abstract as string).substring(0, 300)}`);
  if (m.doi) lines.push(`DOI: ${m.doi}`);
  lines.push(`Pages: ${d.totalPages}, Tags: ${(m.tags as string[])?.join(", ") || "none"}`);
  const outline = d.outline as Array<{ title: string; page: number }> | undefined;
  if (outline?.length) {
    lines.push("Outline:");
    for (const e of outline) lines.push(`  ${e.title} → p.${e.page}`);
  }
  const notes = d.existingNotes as D[] | undefined;
  if (notes?.length) {
    lines.push("Existing notes:");
    for (const n of notes) lines.push(`  ${n.key}: "${n.title}"${n.isAgentNote ? " [agent]" : ""}`);
  }
  const annos = d.annotations as D[] | undefined;
  if (annos?.length) {
    lines.push(`Annotations (${annos.length}):`);
    for (const a of annos.slice(0, 5)) lines.push(`  [${a.type}] p.${a.page}: ${(a.text as string || "").substring(0, 80)}`);
    if (annos.length > 5) lines.push(`  ... and ${annos.length - 5} more`);
  }
  return lines.join("\n");
}

function fmtIngestPages(d: D): string {
  if (d.error) return d.error as string;
  const pages = d.pages as Array<{ page: number; text: string }>;
  const lines = [`Pages ${d.from}–${d.to} of ${d.totalPages} (key=${d.itemKey})`];
  if (d.hasMore) lines.push(`More pages available after ${d.to}.`);
  for (const p of pages) {
    lines.push(`--- Page ${p.page} ---`);
    lines.push(p.text);
  }
  return lines.join("\n");
}

function fmtSearch(d: D): string {
  if (!d.active) return "No active reader.";
  const matches = d.matches as Array<{ page: number; context: string }>;
  const lines = [`Search "${d.query}" in "${d.title}": ${d.matchCount} match(es)`];
  for (const m of matches.slice(0, 10)) {
    lines.push(`  p.${m.page}: ...${m.context}...`);
  }
  if (matches.length > 10) lines.push(`  ... and ${matches.length - 10} more`);
  return lines.join("\n");
}

function fmtOk(d: D): string {
  if (d.error) return `Error: ${d.error}`;
  const parts: string[] = [];
  if (d.ok) parts.push("OK");
  if (d.page) parts.push(`page ${d.page}`);
  if (d.key) parts.push(`key=${d.key}`);
  if (d.message) parts.push(d.message as string);
  if (d.result !== undefined && d.result !== null) parts.push(`result: ${d.result}`);
  if (d.created) {
    const c = d.created as Array<{ key: string; title: string }>;
    parts.push(`created ${c.length} note(s): ${c.map(n => `${n.key} "${n.title}"`).join(", ")}`);
  }
  return parts.join(", ") || JSON.stringify(d);
}

interface EventData { type: string; timestamp: string; [k: string]: unknown; }

async function watchLongPoll(waitSec: number): Promise<void> {
  console.error(`Watching for button clicks (wait=${waitSec}s, Ctrl+C to stop)...`);
  while (true) {
    try {
      const data = await get<{ events: EventData[] }>("/events", { wait: String(waitSec) });
      for (const ev of data.events) {
        if (ev.type !== "ui-trigger-skill") continue;
        console.log(JSON.stringify(ev));
      }
    } catch (e) {
      console.error(`Connection error: ${e instanceof Error ? e.message : e}`);
      await new Promise(r => setTimeout(r, 2000));
    }
  }
}

function int(s: string, label: string): number {
  const n = parseInt(s, 10);
  if (isNaN(n)) { console.error(`Error: ${label} must be a number, got "${s}"`); process.exit(1); }
  return n;
}

function emit(data: unknown, formatter: (d: D) => string, json: boolean): void {
  if (json) {
    console.log(JSON.stringify(data, null, 2));
  } else {
    console.log(formatter(data as D));
  }
}

async function main() {
  const { command, positional, flags } = parseArgs(process.argv.slice(2));
  if (flags.help || !command) { usage(); process.exit(0); }
  const json = flags.json === "true";

  try {
    switch (command) {
      case "status": emit(await get("/status"), fmtStatus, json); break;
      case "reader": emit(await get("/reader"), fmtReader, json); break;

      case "snapshot": {
        const p: Record<string, string> = {};
        if (flags["max-items"]) p.maxItems = flags["max-items"];
        console.log(JSON.stringify(await get("/snapshot", p), null, 2));
        break;
      }

      case "item": {
        const key = positional[0] || flags.key;
        if (!key) { console.error("Error: item key required."); process.exit(1); }
        emit(await get("/item", { key }), fmtItem, json);
        break;
      }

      case "context": {
        const p: Record<string, string> = {};
        if (flags.chars) p.chars = flags.chars;
        emit(await get("/context", p), fmtContext, json);
        break;
      }

      case "screenshot": {
        const p: Record<string, string> = {};
        if (flags["max-dim"]) p.maxDim = flags["max-dim"];
        if (flags.crop) p.crop = flags.crop;
        if (flags.force) p.force = "true";
        const result = await get<{ active: boolean; image?: string | null; cached?: boolean; [k: string]: unknown }>("/screenshot", p);
        if (flags.save && result.image) {
          const b64 = (result.image as string).replace(/^data:image\/png;base64,/, "");
          writeFileSync(flags.save, Buffer.from(b64, "base64"));
          console.error(`Saved to ${flags.save}${result.cached ? " (cached)" : ""}`);
          console.log(`Screenshot saved: ${flags.save} (page ${result.page})`);
        } else {
          if (result.image && (result.image as string).length > 1000) {
            console.error(`Screenshot: ${(result.image as string).length} chars (use --save <path>)`);
            console.log(`Screenshot available (page ${result.page}, ${(result.image as string).length} chars). Use --save <path>.`);
          } else {
            console.log(JSON.stringify(result, null, 2));
          }
        }
        break;
      }

      case "outline": emit(await get("/outline"), fmtOutline, json); break;

      case "pagetext": {
        const p: Record<string, string> = {};
        if (flags.page) p.page = flags.page;
        if (flags.detail) p.detail = flags.detail;
        emit(await get("/pagetext", p), fmtPagetext, json);
        break;
      }

      case "citations": {
        const p: Record<string, string> = {};
        if (flags.page) p.page = flags.page;
        console.log(JSON.stringify(await get("/citations", p), null, 2));
        break;
      }

      case "annotations-map": {
        const p: Record<string, string> = {};
        if (flags.page) p.page = flags.page;
        console.log(JSON.stringify(await get("/annotations-map", p), null, 2));
        break;
      }

      case "viewport": console.log(JSON.stringify(await get("/viewport"), null, 2)); break;

      case "graph": {
        const p: Record<string, string> = {};
        if (flags.key) p.key = flags.key;
        emit(await get("/graph", p), fmtGraph, json);
        break;
      }

      case "collection": {
        const p: Record<string, string> = {};
        const key = positional[0] || flags.key;
        if (key) p.key = key;
        if (flags.source) p.source = flags.source;
        emit(await get("/collection", p), fmtCollection, json);
        break;
      }

      case "ingest": {
        const p: Record<string, string> = {};
        if (flags.key) p.key = flags.key;
        emit(await get("/ingest", p), fmtIngest, json);
        break;
      }

      case "ingest-pages": {
        const p: Record<string, string> = {};
        if (flags.key) p.key = flags.key;
        if (flags.from) p.from = flags.from;
        if (flags.to) p.to = flags.to;
        emit(await get("/ingest-pages", p), fmtIngestPages, json);
        break;
      }

      case "ingest-write": {
        const chunks: string[] = [];
        for await (const chunk of process.stdin) chunks.push(chunk.toString());
        const body = JSON.parse(chunks.join(""));
        emit(await post("/ingest-write", body), fmtOk, json);
        break;
      }

      case "config": {
        if (flags["set-buttons"]) {
          const chunks: string[] = [];
          for await (const chunk of process.stdin) chunks.push(chunk.toString());
          const buttons = JSON.parse(chunks.join(""));
          console.log(JSON.stringify(await post("/config", { buttons }), null, 2));
        } else {
          console.log(JSON.stringify(await get("/config"), null, 2));
        }
        break;
      }

      case "watch": {
        await watchLongPoll(int(flags.wait || "30", "wait"));
        break;
      }

      case "navigate": {
        const pageStr = positional[0] || flags.page;
        if (!pageStr) { console.error("Error: page number required (1-indexed)."); process.exit(1); }
        emit(await post("/navigate", { page: int(pageStr, "page") }), fmtOk, json);
        break;
      }

      case "annotate": {
        const text = flags.text || positional.join(" ");
        if (!text) { console.error("Error: --text required."); process.exit(1); }
        const body: Record<string, unknown> = {
          text, comment: flags.comment || text,
          color: flags.color || "#ffd400",
          type: flags.type || "note",
        };
        if (flags.page) body.page = int(flags.page, "page");
        emit(await post("/annotate", body), fmtOk, json);
        break;
      }

      case "search": {
        const query = flags.query || positional.join(" ");
        if (!query) { console.error("Error: --query required."); process.exit(1); }
        emit(await post("/search", {
          query,
          maxResults: int(flags["max-results"] || "50", "max-results"),
          navigate: !flags["no-navigate"],
        }), fmtSearch, json);
        break;
      }

      case "notify": {
        const message = flags.message || positional.join(" ");
        if (!message) { console.error("Error: --message required."); process.exit(1); }
        emit(await post("/notify", {
          message,
          headline: flags.headline || "Agent",
        }), fmtOk, json);
        break;
      }

      case "skill-done": {
        const message = flags.message || positional.join(" ") || "Done";
        emit(await post("/skill-done", { message, skill: flags.skill || "" }), fmtOk, json);
        break;
      }

      case "exec": {
        const code = flags.code || positional.join(" ");
        if (!code) { console.error("Error: --code required."); process.exit(1); }
        emit(await post("/exec", { code }), fmtOk, json);
        break;
      }

      default:
        console.error(`Unknown command: ${command}\nRun 'zotero-pair --help' for usage.`);
        process.exit(1);
    }
  } catch (e) {
    console.error(`Error: ${e instanceof Error ? e.message : String(e)}`);
    process.exit(1);
  }
}

main();
