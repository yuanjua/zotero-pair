/**
 * Unified CLI output formatting, `--json=fields` projection, and structured errors.
 */

export type D = Record<string, unknown>;

/** Semantic exit codes so agents can react deterministically without parsing stderr. */
export const EXIT_CODES = {
  OK: 0,
  RUNTIME: 1,
  USAGE: 2,
  NOT_CONNECTED: 3,
  MISSING_DEP: 4,
  VALIDATION: 5,
} as const;

export type ExitCode = (typeof EXIT_CODES)[keyof typeof EXIT_CODES];

export class CliError extends Error {
  readonly code: string;
  readonly suggestion: string;
  readonly exitCode: ExitCode;

  constructor(code: string, message: string, suggestion: string, exitCode: ExitCode = EXIT_CODES.RUNTIME) {
    super(message);
    this.code = code;
    this.suggestion = suggestion;
    this.exitCode = exitCode;
  }
}

/** Project top-level fields from an object or array of objects (like `gh --json field1,field2`). */
export function projectFields(data: unknown, fields: string[] | null): unknown {
  if (!fields || !fields.length) return data;
  if (Array.isArray(data)) {
    return data.map((item) => projectFields(item, fields));
  }
  if (data && typeof data === "object") {
    const src = data as D;
    const out: D = {};
    for (const f of fields) {
      if (f in src) out[f] = src[f];
    }
    return out;
  }
  return data;
}

/** Emit structured JSON (with optional field projection) or compact natural-language output. */
export function emit(
  data: unknown,
  formatter: (d: D) => string,
  json: boolean,
  fields: string[] | null = null,
): void {
  if (json) {
    console.log(JSON.stringify(projectFields(data, fields), null, 2));
  } else {
    console.log(formatter(data as D));
  }
}

/** Structured error output — actionable for both agents and humans. */
export function emitError(
  code: string,
  message: string,
  suggestion: string,
  json: boolean,
  exitCode: ExitCode = EXIT_CODES.RUNTIME,
): void {
  if (json) {
    console.log(JSON.stringify({ error: code, message, suggestion, exitCode }, null, 2));
  } else {
    console.error(`Error [${code}]: ${message}`);
    console.error(`  → ${suggestion}`);
  }
  process.exitCode = exitCode;
}

/** Parse an integer CLI flag or throw a structured usage error. */
export function intFlag(s: string, label: string): number {
  const n = parseInt(s, 10);
  if (isNaN(n)) {
    throw new CliError(
      "invalid_param",
      `${label} must be a number, got "${s}"`,
      `Pass an integer value for --${label}.`,
      EXIT_CODES.USAGE,
    );
  }
  return n;
}

// ── Natural-Language Formatters ──

export function fmtPing(d: D): string {
  return `Connected: ${d.connected ? "yes" : "no"}, plugin ${d.plugin} v${d.version}, Zotero ${d.zoteroVersion}`;
}

export function fmtFocus(d: D): string {
  if (!d.active) return "No active reader.";
  const lines = [`Reading: "${d.title}" by ${d.creators}`];
  lines.push(`Page ${d.page}/${d.totalPages}, key=${d.itemKey}`);
  if (d.selectedText) lines.push(`Selected: "${d.selectedText}"`);
  if (d.annotationCount) lines.push(`Annotations: ${d.annotationCount}`);
  const tabs = d.openTabs as D[] | undefined;
  if (tabs && tabs.length) {
    lines.push(`Open tabs (${tabs.length}):`);
    for (const t of tabs) {
      const marker = t.selected ? "*" : " ";
      const suffix = t.unloaded ? " (unloaded)" : "";
      const key = t.itemKey ? ` key=${t.itemKey}` : "";
      lines.push(`  ${marker} #${t.index} "${t.title}"${key}${suffix}`);
    }
  }
  return lines.join("\n");
}

export function fmtTabs(d: D): string {
  if (!d.active) return "No active reader.";
  const tabs = d.openTabs as D[] | undefined;
  if (!tabs?.length) return "No reader tabs open.";
  const lines = [`${tabs.length} reader tab(s):`];
  for (const t of tabs) {
    const marker = t.selected ? "*" : " ";
    const suffix = t.unloaded ? " (unloaded)" : "";
    const key = t.itemKey ? ` key=${t.itemKey}` : "";
    lines.push(`${marker} #${t.index} "${t.title}"${key}${suffix}`);
  }
  return lines.join("\n");
}

export function fmtReadAround(d: D): string {
  if (!d.active) return "No active reader.";
  if (!d.context) return `No text for "${d.title}" — ${d.reason || "not indexed"}.`;
  const lines = [`"${d.title}" p.${d.page}/${d.totalPages}`];
  if (d.selectedText) lines.push(`Selected: "${d.selectedText}"`);
  lines.push("---");
  lines.push(d.context as string);
  return lines.join("\n");
}

export function fmtOverview(d: D): string {
  if (d.error) return d.error as string;
  const m = d.meta as D;
  const lines = [`Paper: "${m.title}"`];
  lines.push(`Authors: ${m.creators}, Date: ${m.date}, Key: ${m.key}`);
  if (m.abstract) lines.push(`Abstract: ${(m.abstract as string).substring(0, 300)}`);
  if (m.doi) lines.push(`DOI: ${m.doi}`);
  lines.push(`Pages: ${d.totalPages}, Tags: ${(m.tags as string[])?.join(", ") || "none"}`);
  const outline = d.outline as Array<{ title: string; page?: number; pageIndex?: number | null }> | undefined;
  if (outline?.length) {
    lines.push("Outline:");
    for (const e of outline) {
      const p = e.page ?? (e.pageIndex != null ? e.pageIndex + 1 : "?");
      lines.push(`  ${e.title} → p.${p}`);
    }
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

/** [1,2,3,7] → "1-3, 7" */
function fmtPageRanges(pages: number[]): string {
  const out: string[] = [];
  for (let i = 0; i < pages.length; ) {
    let j = i;
    while (j + 1 < pages.length && pages[j + 1] === pages[j] + 1) j++;
    out.push(j > i ? `${pages[i]}-${pages[j]}` : `${pages[i]}`);
    i = j + 1;
  }
  return out.join(", ");
}

export function fmtReadPages(d: D): string {
  if (d.error) return d.error as string;
  const pages = d.pages as Array<{ page: number; text: string }>;
  const lines = [`Pages ${d.from}–${d.to} of ${d.totalPages} (key=${d.itemKey})`];
  if (d.hasMore) lines.push(`More pages available after ${d.to}.`);
  const notLoaded = d.notLoaded as number[] | undefined;
  if (notLoaded?.length) {
    lines.push(
      `Not loaded in the reader: p.${fmtPageRanges(notLoaded)} (PDF.js only keeps pages near the viewport). ` +
        `Use 'zp paper read' for the full text without touching the viewport.`,
    );
  }
  for (const p of pages) { lines.push(`--- Page ${p.page} ---`); lines.push(p.text); }
  return lines.join("\n");
}

export function fmtOutline(d: D): string {
  if (!d.active) return "No active reader.";
  const items = d.outline as Array<{ title: string; page?: number; pageIndex?: number | null; depth: number }> | undefined;
  if (!items?.length) return `"${d.title}": no outline available.`;
  const lines = [`"${d.title}" outline (p.${d.currentPage}/${d.totalPages}):`];
  for (const e of items) {
    const p = e.page ?? (e.pageIndex != null ? e.pageIndex + 1 : "?");
    lines.push(`${"  ".repeat(e.depth)}${e.title} → p.${p}`);
  }
  return lines.join("\n");
}

export function fmtFind(d: D): string {
  if (!d.active) return "No active reader.";
  const matches = d.matches as Array<{ page: number; context: string }>;
  const lines = [`Search "${d.query}" in "${d.title}": ${d.matchCount} match(es)`];
  for (const m of matches.slice(0, 10)) lines.push(`  p.${m.page}: ...${m.context}...`);
  if (matches.length > 10) lines.push(`  ... and ${matches.length - 10} more`);
  return lines.join("\n");
}

export function fmtPage(d: D): string {
  if (!d.active) return "No active reader.";
  if (d.error) return `Page ${d.page}: ${d.error}`;
  const lines = [`Page ${d.page}/${d.totalPages} (${d.charCount} chars, ${d.lineCount} lines)`];
  lines.push("---"); lines.push(d.text as string);
  if (d.lines) {
    lines.push("---\nLines with boxes:");
    for (const l of d.lines as Array<{ text: string; y?: number; rect?: number[] }>) {
      const pos = l.y !== undefined ? `y=${l.y}` : l.rect ? `rect=[${l.rect.join(",")}]` : "";
      lines.push(`  ${pos}: ${l.text}`);
    }
  }
  return lines.join("\n");
}

export function fmtItem(d: D): string {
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

export function fmtCollection(d: D): string {
  if (d.error) return d.error as string;
  const items = d.items as D[];
  const lines = [`Collection "${d.collectionName}" (${d.itemCount} items, key=${d.collectionKey}, source: ${d.source}):`];
  for (const it of items) {
    const idx = it.hasIndex ? " [indexed]" : "";
    lines.push(`  ${it.key}: "${it.title}" — ${it.creators} (${it.date})${idx}`);
  }
  return lines.join("\n");
}

export function fmtCollectionsList(d: D): string {
  if (d.error) return d.error as string;
  const cols = d.collections as D[];
  if (!cols?.length) return "No collections found.";
  const lines = [`Collections (${cols.length}):`];
  for (const c of cols) {
    const parent = c.parentKey ? ` (parent=${c.parentKey})` : "";
    lines.push(`  ${c.key}  "${c.name}"  [${c.indexedCount}/${c.itemCount} indexed]${parent}  (${c.libraryName})`);
  }
  return lines.join("\n");
}

export function fmtLibrarySearch(d: D): string {
  if (d.error) return d.error as string;
  const items = d.items as D[];
  if (!items?.length) return `No matching items found${d.query ? ` for "${d.query}"` : ""}.`;
  const lines = [`Library search (${items.length} item(s)):`];
  for (const it of items) {
    const idx = it.hasIndex ? " [indexed]" : "";
    lines.push(`  ${it.key}: "${it.title}" — ${it.creators} (${it.date})${idx}`);
  }
  return lines.join("\n");
}

export function fmtGraph(d: D): string {
  if (d.error) return d.error as string;
  const lines = [`"${d.title}" (${d.itemKey})`];
  lines.push(`Tags: ${(d.tags as string[])?.join(", ") || "none"}`);
  const related = d.related as D[] | undefined;
  if (related?.length) { lines.push("Related:"); for (const r of related) lines.push(`  "${r.title}" (${r.key}) — ${r.creators}`); }
  const siblings = d.tagSiblings as D[] | undefined;
  if (siblings?.length) { lines.push("Tag siblings:"); for (const s of siblings) lines.push(`  "${s.title}" (${s.key}) shared: ${(s.sharedTags as string[])?.join(", ")}`); }
  return lines.join("\n");
}

export function fmtReadNote(d: D): string {
  if (d.error) return d.error as string;
  const notes = d.notes as Array<{ title: string; text: string; key: string; charCount: number; version?: number }> | undefined;
  if (!notes?.length) return `"${d.title}" (${d.itemKey}): no ${d.prefix || "[ZP-Index]"} notes found.`;
  const totalVersions = (d.totalVersions as number) || notes.length;
  const showing = notes.length === totalVersions ? `${notes.length} note(s)` : `${notes.length} latest of ${totalVersions} total`;
  const lines = [`"${d.title}" — ${showing}:`];
  for (const n of notes) { lines.push(`--- ${n.title}${n.version && !/\sv\d+$/.test(n.title) ? ` v${n.version}` : ""} (${n.key}, ${n.charCount} chars) ---`); lines.push(n.text); }
  return lines.join("\n");
}

export function fmtAnnotationsMap(d: D): string {
  if (!d.active) return "No active reader.";
  const annos = d.annotations as D[] | undefined;
  if (!annos?.length) return `No annotations on "${d.itemKey}".`;
  const lines = [`Annotations (${d.annotationCount}, current p.${d.currentPage}/${d.totalPages}):`];
  for (const a of annos) {
    const comment = a.comment ? ` — "${a.comment}"` : "";
    lines.push(`  [${a.type}] p.${a.page}: ${(a.text as string || "").substring(0, 100)}${comment}`);
  }
  return lines.join("\n");
}

export function fmtCitations(d: D): string {
  if (!d.active) return "No active reader.";
  const cits = d.citations as D[] | undefined;
  if (!cits?.length) return `No citation overlays found in "${d.title}".`;
  const lines = [`Citations in "${d.title}" (${d.citationCount}):`];
  for (const c of cits.slice(0, 30)) {
    lines.push(`  p.${c.page}: ${c.text}`);
  }
  if (cits.length > 30) lines.push(`  ... and ${cits.length - 30} more (use --json for full list)`);
  return lines.join("\n");
}

export function fmtViewport(d: D): string {
  if (!d.active) return "No active reader.";
  const scroll = d.scroll as D | null;
  const vis = d.visiblePages as Array<{ pageIndex: number; visiblePercent: number }> | undefined;
  const lines = [`Viewport: key=${d.itemKey}, page ${d.currentPage}/${d.totalPages}`];
  if (scroll) lines.push(`Scroll: ${scroll.scrollPercent}% (${scroll.scrollTop}/${scroll.scrollHeight})`);
  if (vis?.length) lines.push(`Visible pages: ${vis.map((v) => `p.${v.pageIndex + 1} (${v.visiblePercent}%)`).join(", ")}`);
  return lines.join("\n");
}

export function fmtOk(d: D): string {
  if (d.error) return `Error: ${d.error}`;
  const parts: string[] = [];
  if (d.ok) parts.push("OK");
  if (d.page) parts.push(`page ${d.page}`);
  if (d.key) parts.push(`key=${d.key}`);
  if (d.message) parts.push(d.message as string);
  if (d.created) {
    const c = d.created as Array<{ key: string; title: string }>;
    parts.push(`created ${c.length} note(s): ${c.map((n) => `${n.key} "${n.title}"`).join(", ")}`);
  }
  return parts.join(", ") || JSON.stringify(d);
}
