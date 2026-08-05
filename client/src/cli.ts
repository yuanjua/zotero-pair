#!/usr/bin/env node
/**
 * zotero-pair CLI — AI agent ↔ Zotero gateway.
 * All page numbers are 1-indexed (page 1 = first page).
 */

import { writeFileSync } from "node:fs";

const BASE = process.env.ZOTERO_PAIR_URL || "http://127.0.0.1:23119/zotero-pair";

function out(obj: unknown): void {
  console.log(JSON.stringify(obj, null, 2));
}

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
  status                Connection & plugin status
  reader                Current paper, page, selected text, attention
  context               Text around current scroll position (--chars N)
  screenshot            Viewport image (--save path, --crop viewport)
  outline               PDF table of contents
  pagetext              Page text with bounding boxes (--page N --detail lines)
  citations             Citation overlays with coordinates (--page N)
  annotations-map       Annotations with PDF coordinates (--page N)
  viewport              Scroll position and visible pages
  item <key>            Item metadata, notes, attachments
  graph                 Related items, tags, collections (--key K)
  collection            Items in collection (--key K, --source sidebar|reader)
  snapshot              Full state dump (--max-items N)
  ingest                Full paper text for ingestion

WRITE:
  navigate <page>       Jump to page (1-indexed)
  search --query '…'    Search PDF text, auto-navigates (--no-navigate to skip)
  annotate --text '…'   Add annotation (--comment '…' --page N)
  notify --message '…'  Show toast in Zotero (--headline '…')
  skill-done            Signal skill completion (--skill name --message '…')
  exec --code '…'       Execute JS in Zotero runtime

CONFIG:
  config                Get current button config
  config --set-buttons  Set buttons (reads JSON from stdin)

STREAM:
  watch                 Long-poll event stream (--wait N seconds)

All page numbers are 1-indexed (page 1 = first page of PDF).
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
      if (key === "no-navigate" || key === "force") { flags[key] = "true"; continue; }
      const next = argv[i + 1];
      if (next && !next.startsWith("--")) { flags[key] = next; i++; }
      else { flags[key] = "true"; }
    } else if (arg === "-h") { flags.help = "true"; }
    else { positional.push(arg); }
  }
  return { command, positional, flags };
}

interface EventData { type: string; timestamp: string; [k: string]: unknown; }

async function watchLongPoll(waitSec: number): Promise<void> {
  console.error(`Streaming events (wait=${waitSec}s, Ctrl+C to stop)...`);
  while (true) {
    try {
      const data = await get<{ events: EventData[] }>("/events", { wait: String(waitSec) });
      for (const ev of data.events) console.log(JSON.stringify(ev));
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

async function main() {
  const { command, positional, flags } = parseArgs(process.argv.slice(2));
  if (flags.help || !command) { usage(); process.exit(0); }

  try {
    switch (command) {
      case "status": out(await get("/status")); break;
      case "reader": out(await get("/reader")); break;

      case "snapshot": {
        const p: Record<string, string> = {};
        if (flags["max-items"]) p.maxItems = flags["max-items"];
        out(await get("/snapshot", p));
        break;
      }

      case "item": {
        const key = positional[0] || flags.key;
        if (!key) { console.error("Error: item key required."); process.exit(1); }
        out(await get("/item", { key }));
        break;
      }

      case "context": {
        const p: Record<string, string> = {};
        if (flags.chars) p.chars = flags.chars;
        out(await get("/context", p));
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
          const { image: _, ...rest } = result;
          out({ ...rest, saved: flags.save });
        } else {
          if (result.image && (result.image as string).length > 1000) {
            console.error(`Screenshot: ${(result.image as string).length} chars (use --save <path>)`);
            out({ ...result, image: (result.image as string).substring(0, 80) + "...[truncated]" });
          } else out(result);
        }
        break;
      }

      case "outline": out(await get("/outline")); break;

      case "pagetext": {
        const p: Record<string, string> = {};
        if (flags.page) p.page = flags.page;
        if (flags.detail) p.detail = flags.detail;
        out(await get("/pagetext", p));
        break;
      }

      case "citations": {
        const p: Record<string, string> = {};
        if (flags.page) p.page = flags.page;
        out(await get("/citations", p));
        break;
      }

      case "annotations-map": {
        const p: Record<string, string> = {};
        if (flags.page) p.page = flags.page;
        out(await get("/annotations-map", p));
        break;
      }

      case "viewport": out(await get("/viewport")); break;

      case "graph": {
        const p: Record<string, string> = {};
        if (flags.key) p.key = flags.key;
        out(await get("/graph", p));
        break;
      }

      case "collection": {
        const p: Record<string, string> = {};
        const key = positional[0] || flags.key;
        if (key) p.key = key;
        if (flags.source) p.source = flags.source;
        out(await get("/collection", p));
        break;
      }

      case "ingest": {
        const p: Record<string, string> = {};
        if (flags.key) p.key = flags.key;
        out(await get("/ingest", p));
        break;
      }

      case "ingest-write": {
        const chunks: string[] = [];
        for await (const chunk of process.stdin) chunks.push(chunk.toString());
        const body = JSON.parse(chunks.join(""));
        out(await post("/ingest-write", body));
        break;
      }

      case "config": {
        if (flags["set-buttons"]) {
          const chunks: string[] = [];
          for await (const chunk of process.stdin) chunks.push(chunk.toString());
          const buttons = JSON.parse(chunks.join(""));
          out(await post("/config", { buttons }));
        } else {
          out(await get("/config"));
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
        out(await post("/navigate", { page: int(pageStr, "page") }));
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
        out(await post("/annotate", body));
        break;
      }

      case "search": {
        const query = flags.query || positional.join(" ");
        if (!query) { console.error("Error: --query required."); process.exit(1); }
        out(await post("/search", {
          query,
          maxResults: int(flags["max-results"] || "50", "max-results"),
          navigate: !flags["no-navigate"],
        }));
        break;
      }

      case "notify": {
        const message = flags.message || positional.join(" ");
        if (!message) { console.error("Error: --message required."); process.exit(1); }
        out(await post("/notify", {
          message,
          headline: flags.headline || "Agent",
        }));
        break;
      }

      case "skill-done": {
        const message = flags.message || positional.join(" ") || "Done";
        out(await post("/skill-done", { message, skill: flags.skill || "" }));
        break;
      }

      case "exec": {
        const code = flags.code || positional.join(" ");
        if (!code) { console.error("Error: --code required."); process.exit(1); }
        out(await post("/exec", { code }));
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
