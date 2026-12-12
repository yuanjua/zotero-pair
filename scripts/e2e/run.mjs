#!/usr/bin/env node
/**
 * End-to-end test: a real Zotero + the real built addon + the real CLI, with no mocks.
 *
 *   npm run build:all
 *   node scripts/e2e/install-zotero.mjs            # prints the Zotero executable (CI exports ZOTERO_BIN)
 *   ZOTERO_BIN=… node scripts/e2e/run.mjs          # Linux: wrap in `xvfb-run -a`
 *
 * What it proves, in order:
 *   1. the xpi installs into a fresh Zotero profile and its endpoints answer (version == package.json)
 *   2. a paper with a PDF can be created through Zotero's own connector API and found with `zp library search`
 *   3. `zp rag setup` works from scratch (sqlite-vector, private Python venv, default embedding model, self-test)
 *   4. a note is written into Zotero (`zp note create --index`) and read back
 *   5. `zp rag index` extracts every PDF page offline and the searches return the right page numbers
 *   6. with Zotero closed the CLI still reads the library; a write is queued and flushed on the next start
 *
 * Isolation: its own profile, data directory, HTTP port (E2E_PORT, otherwise Zotero's default 23119) and ZPDB_DIR — your real Zotero
 * library and ~/.zpdb are never read or written. Set E2E_PORT=23199 to run next to a Zotero you have open.
 *
 * Environment: ZOTERO_BIN (required) · E2E_PORT · E2E_DIR (work dir; default a temp dir) · ZPDB_DIR (default
 *              <E2E_DIR>/zpdb; CI points it at a cached folder to skip the model download) · E2E_KEEP=1 (keep the
 *              work dir) · E2E_SKIP_OFFLINE=1 · E2E_SETUP_TIMEOUT_MIN (limit for the `rag setup` step, default 15)
 */
import { spawn, spawnSync } from "node:child_process";
import { closeSync, existsSync, mkdirSync, mkdtempSync, openSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const CLI = join(ROOT, "dist", "cli.js");
const XPI = join(ROOT, "dist", "zotero-pair.xpi");
const PKG = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8"));
const ADDON_ID = JSON.parse(readFileSync(join(ROOT, "addon", "manifest.json"), "utf8")).applications.zotero.id;

const ZOTERO_BIN = process.env.ZOTERO_BIN;
const PORT = Number(process.env.E2E_PORT || 23119);
const BASE = `http://127.0.0.1:${PORT}`;
const WORK = process.env.E2E_DIR ? resolve(process.env.E2E_DIR) : mkdtempSync(join(tmpdir(), "zp-e2e-"));
const PROFILE = join(WORK, "profile");
const DATA = join(WORK, "zotero-data");
const ZPDB = process.env.ZPDB_DIR ? resolve(process.env.ZPDB_DIR) : join(WORK, "zpdb");
const CWD = join(WORK, "cwd"); // an empty cwd, so no stray .zotero-pair.json / .venv is picked up

const T0 = Date.now();
const log = (m) => console.log(`[e2e +${String(Math.round((Date.now() - T0) / 1000)).padStart(3)}s] ${m}`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];

function fail(msg) { throw new Error(msg); }
function assert(cond, msg) { if (!cond) fail(msg); }
function tail(s, n = 25) { return String(s ?? "").trim().split("\n").slice(-n).join("\n"); }

// ───────────────────────── fixture PDF ─────────────────────────
// Three one-paragraph pages on unrelated topics, so "which page?" has one right answer. Built by hand (no deps).

const PAGES = [
  { title: "1 Migration of arctic terns", text: "Arctic terns hold the record for the longest migration of any animal. Each year they fly from their breeding grounds in Greenland to the Weddell Sea in Antarctica and back, a round trip of roughly seventy thousand kilometres. Satellite tags show that the birds follow a winding route down the Atlantic coast of Africa, which lets them use favourable winds and abundant fish along the way." },
  { title: "2 Sourdough fermentation", text: "A sourdough starter is a living culture of wild yeast and lactic acid bacteria. When flour and water are mixed, the yeast consumes sugars and releases carbon dioxide, which forms bubbles that make the dough rise, while the bacteria produce acids that give the bread its tangy flavour. Feeding the starter every twelve hours keeps the culture active and the dough lively." },
  { title: "3 Zymurgy and brewing", text: "Zymurgy is the study of fermentation in brewing. The brewer controls the mash temperature, the hop schedule and the yeast strain to shape the final beer. Cold conditioning clarifies the beverage, and careful sanitation prevents spoilage organisms from ruining a batch before it reaches the glass." },
];

function wrap(text, width = 78) {
  const lines = []; let cur = "";
  for (const w of text.split(/\s+/)) { if ((cur + " " + w).trim().length > width) { lines.push(cur); cur = w; } else cur = (cur + " " + w).trim(); }
  if (cur) lines.push(cur);
  return lines;
}

function buildPdf(pages) {
  const esc = (s) => s.replace(/\\/g, "\\\\").replace(/\(/g, "\\(").replace(/\)/g, "\\)");
  const objs = [];
  const add = (body) => { objs.push(body); return objs.length; };
  const catalog = add(""), pagesObj = add(""), font = add("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>");
  const kids = [];
  for (const p of pages) {
    const content = ["BT", "/F1 18 Tf", "72 720 Td", `(${esc(p.title)}) Tj`, "/F1 11 Tf", "0 -34 Td", "15 TL", ...wrap(p.text).map((l) => `(${esc(l)}) Tj T*`), "ET"].join("\n");
    const cid = add(`<< /Length ${Buffer.byteLength(content)} >>\nstream\n${content}\nendstream`);
    kids.push(`${add(`<< /Type /Page /Parent ${pagesObj} 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 ${font} 0 R >> >> /Contents ${cid} 0 R >>`)} 0 R`);
  }
  objs[catalog - 1] = `<< /Type /Catalog /Pages ${pagesObj} 0 R >>`;
  objs[pagesObj - 1] = `<< /Type /Pages /Kids [${kids.join(" ")}] /Count ${kids.length} >>`;
  let out = "%PDF-1.4\n";
  const offsets = objs.map((b, i) => { const at = Buffer.byteLength(out); out += `${i + 1} 0 obj\n${b}\nendobj\n`; return at; });
  const xref = Buffer.byteLength(out);
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("")}`;
  out += `trailer\n<< /Size ${objs.length + 1} /Root ${catalog} 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, "latin1");
}

// ───────────────────────── Zotero process ─────────────────────────

const prefs = {
  "extensions.autoDisableScopes": 0, // accept the sideloaded xpi without the "enable this add-on?" prompt
  // Zotero's HTTP server is deliberately left at Zotero's own defaults (enabled, port 23119): the run then proves a
  // user has to change nothing. Only an explicit E2E_PORT moves it, to run next to a Zotero you have open.
  ...(process.env.E2E_PORT ? { "extensions.zotero.httpServer.port": PORT } : {}),
  "extensions.zotero.dataDir": DATA,
  "extensions.zotero.useDataDir": true,
  "extensions.zotero.firstRun.skipFirefoxProfileAccess": true,
  "extensions.zotero.firstRunGuidance": false,
  "extensions.zotero.firstRun2": false,
  "extensions.zotero.automaticScraperUpdates": false,
  "extensions.zotero.sync.autoSync": false,
  "extensions.zotero.debug.log": true,
  "app.update.enabled": false,
  "app.update.auto": false,
  "browser.shell.checkDefaultBrowser": false,
};

function prepareProfile() {
  rmSync(PROFILE, { recursive: true, force: true });
  mkdirSync(join(PROFILE, "extensions"), { recursive: true });
  mkdirSync(DATA, { recursive: true });
  writeFileSync(join(PROFILE, "user.js"), Object.entries(prefs).map(([k, v]) => `user_pref(${JSON.stringify(k)}, ${JSON.stringify(v)});`).join("\n") + "\n");
  writeFileSync(join(PROFILE, "extensions", `${ADDON_ID}.xpi`), readFileSync(XPI)); // sideload: <profile>/extensions/<id>.xpi
}

let zot = null, launches = 0;

/**
 * PIDs of every Zotero process that uses our profile. Zotero restarts itself on a fresh profile (to register the
 * sideloaded addon) — on macOS and Windows that is a *new* process and the one we spawned exits with code 0 — so
 * the PID we got from spawn() cannot be trusted; the profile path in the command line is unique to this run.
 */
function profilePids() {
  try {
    if (process.platform === "win32") {
      const ps = `Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -and $_.ProcessId -ne $PID -and $_.CommandLine.Contains('${PROFILE.replace(/'/g, "''")}') } | ForEach-Object { $_.ProcessId }`;
      const r = spawnSync("powershell", ["-NoProfile", "-NonInteractive", "-Command", ps], { encoding: "utf8" });
      return r.stdout.split(/\s+/).filter(Boolean).map(Number).filter((n) => n && n !== process.pid);
    }
    const r = spawnSync("ps", ["-eo", "pid=,args="], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
    return r.stdout.split("\n").filter((l) => l.includes(PROFILE)).map((l) => Number(l.trim().split(/\s+/)[0])).filter((n) => n && n !== process.pid);
  } catch { return []; }
}

function startZotero() {
  const logFile = join(WORK, `zotero-${++launches}.log`);
  const fd = openSync(logFile, "w");
  const args = ["-profile", PROFILE, "-no-remote", "-ZoteroDebugText"];
  log(`starting Zotero (${logFile})`);
  const child = spawn(ZOTERO_BIN, args, { stdio: ["ignore", fd, fd], detached: process.platform !== "win32" });
  closeSync(fd);
  zot = { child, logFile, exited: false, exitedAt: 0, exitInfo: "", code: null, announcedRelaunch: false };
  const done = (info, code) => { zot.exited = true; zot.exitedAt = Date.now(); zot.exitInfo = info; zot.code = code; };
  child.on("exit", (code, sig) => done(`code ${code} signal ${sig}`, code));
  child.on("error", (e) => done(`spawn error: ${e.message}`, -1));
}

function killPids(pids, signal) {
  for (const pid of pids) {
    try {
      if (process.platform === "win32") spawnSync("taskkill", ["/PID", String(pid), "/T", ...(signal === "SIGKILL" ? ["/F"] : [])], { stdio: "ignore" });
      else process.kill(pid, signal);
    } catch { /* already gone */ }
  }
}

async function stopZotero() {
  if (!zot) return;
  let pids = profilePids();
  if (!pids.length) return;
  log(`closing Zotero (pid ${pids.join(", ")}) …`);
  killPids(pids, "SIGTERM");
  for (let i = 0; i < 40 && profilePids().length; i++) await sleep(1000);
  pids = profilePids();
  if (pids.length) { log("Zotero did not quit in 40 s — killing it"); killPids(pids, "SIGKILL"); for (let i = 0; i < 10 && profilePids().length; i++) await sleep(500); }
  await sleep(1500); // let the OS release the sqlite file locks
}

async function waitFor(what, fn, { timeout = 120_000, every = 2000, logEvery = 15_000 } = {}) {
  const t0 = Date.now(); let lastLog = t0, last;
  for (;;) {
    try { last = await fn(); if (last) return last; } catch (e) { last = null; }
    if (zot?.exited) {
      const running = profilePids();
      if (running.length && !zot.announcedRelaunch) { zot.announcedRelaunch = true; log(`Zotero relaunched itself (now pid ${running.join(", ")}) — normal on a fresh profile`); }
      if (!running.length && (zot.code !== 0 || Date.now() - zot.exitedAt > 15_000)) fail(`Zotero exited while waiting for ${what} (${zot.exitInfo})`);
    }
    if (Date.now() - t0 > timeout) fail(`timed out after ${Math.round(timeout / 1000)} s waiting for ${what}`);
    if (Date.now() - lastLog >= logEvery) { log(`… still waiting for ${what} (${Math.round((Date.now() - t0) / 1000)} s)`); lastLog = Date.now(); }
    await sleep(every);
  }
}

async function http(path, init = {}) {
  const res = await fetch(`${BASE}${path}`, { ...init, signal: AbortSignal.timeout(30_000) });
  const text = await res.text();
  let json; try { json = JSON.parse(text); } catch { /* not JSON */ }
  return { status: res.status, text, json };
}

// ───────────────────────── CLI runner ─────────────────────────

const CLI_ENV = { ...process.env, ZOTERO_BASE_URL: BASE, ZPDB_DIR: ZPDB, ZOTERO_DATA_DIR: DATA };
delete CLI_ENV.ZOTERO_BRIDGE_TOKEN;

/** Run `zp …` (stdout JSON is parsed; logs stay on stderr). Throws on a non-zero exit unless allowFail. */
function zp(args, { timeout = 180_000, allowFail = false, json = true } = {}) {
  const a = [CLI, ...args, ...(json && !args.includes("--json") ? ["--json"] : [])];
  const r = spawnSync(process.execPath, a, { cwd: CWD, env: CLI_ENV, encoding: "utf8", timeout, maxBuffer: 64 * 1024 * 1024 });
  let data;
  const i = r.stdout.search(/[[{]/);
  if (json && i >= 0) { try { data = JSON.parse(r.stdout.slice(i)); } catch { /* leave undefined */ } }
  if (!allowFail && r.status !== 0) fail(`zp ${args.join(" ")} exited ${r.status ?? r.signal}\n--- stderr\n${tail(r.stderr)}\n--- stdout\n${tail(r.stdout)}`);
  return { code: r.status, data, stdout: r.stdout, stderr: r.stderr };
}

/** Long-running zp command with its progress streamed live (rag setup downloads and installs for minutes). */
function zpStream(args, timeout) {
  return new Promise((res) => {
    const child = spawn(process.execPath, [CLI, ...args], { cwd: CWD, env: CLI_ENV, stdio: "inherit" });
    const timer = setTimeout(() => { log(`zp ${args.join(" ")} exceeded ${timeout / 1000} s — killing`); child.kill("SIGKILL"); }, timeout);
    child.on("exit", (code) => { clearTimeout(timer); res(code); });
  });
}

// ───────────────────────── steps ─────────────────────────

async function step(name, fn) {
  const t = Date.now();
  log(`▶ ${name}`);
  try {
    const detail = await fn();
    results.push({ name, ok: true, ms: Date.now() - t, detail });
    log(`✓ ${name}${detail ? ` — ${detail}` : ""}`);
  } catch (e) {
    results.push({ name, ok: false, ms: Date.now() - t, detail: e.message });
    log(`✗ ${name}\n${e.message}`);
    throw e;
  }
}

const ctx = {};
const topKey = (hits) => hits[0]?.itemKey;
const pageOf = (hit) => hit?.pageRef == null ? null : String(hit.pageRef);
const hitsOf = (data) => data?.results ?? data ?? [];

async function main() {
  assert(ZOTERO_BIN && existsSync(ZOTERO_BIN), "ZOTERO_BIN is not set or missing — run scripts/e2e/install-zotero.mjs first");
  assert(existsSync(CLI) && existsSync(XPI), "dist/cli.js or dist/zotero-pair.xpi missing — run `npm run build:all` first");
  mkdirSync(CWD, { recursive: true });
  mkdirSync(ZPDB, { recursive: true });
  log(`work dir ${WORK} · ZPDB_DIR ${ZPDB}`);
  log(`Zotero HTTP server: ${process.env.E2E_PORT ? `port overridden to ${PORT}` : "left at Zotero's defaults (enabled, port 23119)"}`);

  const pdf = buildPdf(PAGES);

  await step("fresh profile + xpi install → Zotero starts with the addon", async () => {
    prepareProfile();
    startZotero();
    const status = await waitFor("the addon's /zotero-pair/status endpoint", async () => { const r = await http("/zotero-pair/status"); return r.status === 200 && r.json; }, { timeout: 240_000 });
    assert(status.plugin === "zotero-pair", `unexpected plugin name ${JSON.stringify(status)}`);
    assert(status.version === PKG.version, `addon version ${status.version} ≠ package.json ${PKG.version}`);
    ctx.zoteroVersion = status.zoteroVersion;
    return `addon v${status.version} in Zotero ${status.zoteroVersion}`;
  });

  await step("zp ping / status / tabs work with no paper open", async () => {
    const ping = zp(["ping"]);
    assert(ping.data?.connected === true, `ping: ${ping.stdout}`);
    zp(["status"], { json: false });
    zp(["tabs"], { json: false });
  });

  await step("create a paper with a PDF through Zotero's connector API", async () => {
    // Exactly what the browser connector does: save the item, then upload the PDF it downloaded as an attachment.
    const headers = { "X-Zotero-Connector-API-Version": "3" };
    const sessionID = `e2e-${Date.now()}`, itemId = "e2e-item-1", pdfUrl = "https://example.org/e2e-fixture.pdf";
    const saved = await http("/connector/saveItems", {
      method: "POST",
      headers: { ...headers, "Content-Type": "application/json" },
      body: JSON.stringify({
        sessionID,
        uri: "https://example.org/zotero-pair-e2e",
        items: [{
          id: itemId,
          itemType: "journalArticle",
          title: "Zotero Pair E2E Fixture: Terns, Sourdough and Zymurgy",
          creators: [{ firstName: "Eve", lastName: "Tester", creatorType: "author" }],
          date: "2026",
          attachments: [{ id: "e2e-att-1", title: "Full Text PDF", url: pdfUrl, mimeType: "application/pdf" }],
        }],
      }),
    });
    assert(saved.status === 201 || saved.status === 200, `connector saveItems → HTTP ${saved.status} ${saved.text.slice(0, 300)}`);
    const att = await http("/connector/saveAttachment", {
      method: "POST",
      headers: { ...headers, "Content-Type": "application/pdf", "X-Metadata": JSON.stringify({ sessionID, parentItemID: itemId, title: "Full Text PDF", url: pdfUrl }) },
      body: pdf,
    });
    assert(att.status === 201 || att.status === 200, `connector saveAttachment → HTTP ${att.status} ${att.text.slice(0, 300)}`);
    const found = await waitFor("the new item in `zp library search`", () => {
      const s = zp(["library", "search", "Zotero Pair E2E Fixture"], { allowFail: true });
      return s.data?.items?.[0];
    }, { timeout: 90_000 });
    ctx.key = found.key;
    const p = await waitFor("the PDF attachment to finish downloading", () => {
      const r2 = zp(["paper", "pdf-path", ctx.key], { allowFail: true });
      return r2.code === 0 && r2.data?.path && existsSync(r2.data.path) ? r2.data : null;
    }, { timeout: 90_000 });
    assert(p.contentType === "application/pdf", `attachment is ${p.contentType}`);
    assert(readFileSync(p.path).subarray(0, 5).toString() === "%PDF-", "stored file is not a PDF");
    return `item ${ctx.key}, ${p.path.split(/[\\/]/).pop()}`;
  });

  await step("zp rag setup (sqlite-vector, Python venv, embedding model, self-test)", async () => {
    // 15 min is ample for a CI runner; raise it on a slow connection (Python packages + a 124 MB model).
    const limitMin = Number(process.env.E2E_SETUP_TIMEOUT_MIN) || 15;
    const code = await zpStream(["rag", "setup"], limitMin * 60_000);
    assert(code === 0, `zp rag setup exited ${code}`);
    const d = zp(["doctor"]);
    const bad = (d.data?.checks ?? []).filter((c) => !c.ok);
    assert(d.code === 0 && !bad.length, `doctor reports problems: ${JSON.stringify(bad)}`);
    return d.data.checks.map((c) => c.name).join(", ");
  });

  await step("write a note into Zotero and read it back", async () => {
    const f = join(WORK, "note.md");
    writeFileSync(f, "## E2E summary\n\nThe arctic tern flies about seventy thousand kilometres a year. Codeword: quokka.\n");
    const w = zp(["note", "create", ctx.key, "--body-file", f, "--title", "E2E summary", "--index"], { timeout: 300_000 });
    assert(!w.data?.error, `note create: ${w.stdout}`);
    const list = zp(["note", "list", ctx.key]);
    assert(JSON.stringify(list.data).includes("quokka"), `the note is not listed: ${list.stdout.slice(0, 400)}`);
  });

  await step("rag index: every PDF page, offline, with exact page numbers", async () => {
    const r = zp(["rag", "index", ctx.key], { timeout: 600_000 });
    const st = zp(["rag", "stats", "--by-tab"]).data;
    const pt = (st?.byTab ?? []).find((t) => t.tab === "page_text");
    assert(pt && pt.chunks >= PAGES.length, `expected ≥ ${PAGES.length} page_text chunks (one per page), got ${JSON.stringify(st).slice(0, 400)}`);
    assert(st.staleChunks === 0, `${st.staleChunks} chunk(s) are stale right after indexing`);
    const pages = zp(["rag", "search", "arctic tern migration", "--paper", ctx.key, "--tab", "page_text", "--limit", "20"]).data;
    const found = new Set(hitsOf(pages).map(pageOf));
    for (const p of ["1", "2", "3"]) assert(found.has(p), `page ${p} has no indexed chunk (pages seen: ${[...found].join(",")})`);
    return `${pt.chunks} page chunks for ${PAGES.length} pages${r.code === 0 ? "" : ` (index exited ${r.code})`}`;
  });

  await step("searches return the right page", async () => {
    const q = (query, extra = []) => hitsOf(zp(["rag", "search", query, "--paper", ctx.key, "--tab", "page_text", "--limit", "5", ...extra]).data);
    const cases = [
      ["how far do arctic birds fly every year", [], "1"],
      ["what makes bread rise", [], "2"],
      ["zymurgy", ["--mode", "fts"], "3"],
      ["which animal travels the furthest distance between seasons", ["--mode", "vector"], "1"],
    ];
    const out = [];
    for (const [query, extra, want] of cases) {
      const hits = q(query, extra);
      assert(hits.length > 0, `"${query}" returned nothing`);
      assert(pageOf(hits[0]) === want, `"${query}" ${extra.join(" ")} → top hit page ${pageOf(hits[0])}, expected ${want} (pages: ${hits.map(pageOf).join(",")})`);
      out.push(`${want}✓`);
    }
    const notes = hitsOf(zp(["rag", "search", "quokka", "--mode", "fts", "--paper", ctx.key]).data);
    assert(notes.some((h) => h.sourceType !== "page_text"), "the note's codeword is not searchable");
    const other = hitsOf(zp(["rag", "search", "arctic tern", "--paper", "ZZZZZZZZ"], { allowFail: true }).data);
    assert(other.length === 0, "a --paper filter for another item still returned results");
    return `pages ${out.join(" ")}, note found, filters respected`;
  });

  // ── Notes written by an early release carry a "[ZP-Index] " title prefix. They must keep working: recognised by
  //    their tags, grouped with new versions, and superseded (not duplicated) in search. ──
  const post = async (path, body) => {
    const r = await http(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    assert(r.status === 200, `${path} → HTTP ${r.status} ${r.text.slice(0, 300)}`);
    return r.json;
  };
  const noteFile = (name, text) => { const f = join(WORK, name); writeFileSync(f, text); return f; };
  const titlesOf = (d) => (d?.notes ?? []).map((n) => n.title).sort();
  const hasAll = (have, want) => want.every((t) => have.includes(t));
  const ragFts = (q, extra = []) => hitsOf(zp(["rag", "search", q, "--mode", "fts", "--paper", ctx.key, ...extra]).data);

  await step("notes from an early release ([ZP-Index] titles) are still recognised", async () => {
    const w = await post("/zotero-pair/ingest-write", { parentKey: ctx.key, tag: "Agent-Summary", notes: [
      { html: "<h1>[ZP-Index] Catalogue</h1><p>legacy catalogue marker kestrel</p>", extraTags: ["ZP-Catalogue"] },
      { html: "<h1>[ZP-Index] Semantic Index</h1><h2>Old</h2><p>legacy semantic marker zebra about migration</p>", extraTags: ["ZP-SemanticIndex"] },
    ] });
    const t = w.created.map((c) => c.title);
    assert(JSON.stringify(t) === JSON.stringify(["[ZP-Index] Catalogue v1", "[ZP-Index] Semantic Index v1"]), `titles: ${t}`);
    return t.join(" | ");
  });

  await step("new notes carry no prefix and continue the old numbering", async () => {
    const sem = noteFile("semantic2.md", "## The Core Problem\n\nNew semantic marker ibis about satellite tags.\n");
    const exp = noteFile("experiments.md", "## Ablations\n\nThe unique word for this note is wombat.\n");
    const w = zp(["note", "create", ctx.key, "--tabs", `semantic_index=${sem},experiments=${exp}`], { timeout: 120_000 });
    const t = (w.data?.created ?? []).map((c) => c.title);
    assert(JSON.stringify(t) === JSON.stringify(["Semantic Index v2", "Experiments v1"]), `titles: ${JSON.stringify(w.data).slice(0, 300)}`);
    return t.join(" | ");
  });

  await step("note list groups old and new titles: latest of each, or every version with --all", async () => {
    const latest = titlesOf(zp(["note", "list", ctx.key]).data);
    assert(hasAll(latest, ["Experiments v1", "Semantic Index v2", "[ZP-Index] Catalogue v1"]), `latest: ${latest}`);
    assert(!latest.includes("[ZP-Index] Semantic Index v1"), "the superseded v1 is listed as latest");
    const all = titlesOf(zp(["note", "list", ctx.key, "--all"]).data);
    assert(all.includes("[ZP-Index] Semantic Index v1") && all.includes("Semantic Index v2"), `all: ${all}`);
    return `latest ${latest.length}, all ${all.length}`;
  });

  await step("rag index: only the newest version of a note is searchable; --tab filters", async () => {
    assert(zp(["rag", "index", ctx.key], { timeout: 600_000 }).code === 0, "rag index failed");
    assert(!ragFts("zebra").some((h) => h.sourceType !== "page_text"), "the superseded legacy v1 is still indexed");
    assert(ragFts("ibis").some((h) => h.sourceType === "semantic_index"), "the new v2 is not indexed as semantic_index");
    assert(ragFts("kestrel").some((h) => h.sourceType === "catalogue"), "the legacy catalogue (still the newest) is not indexed");
    const onlyExp = ragFts("wombat", ["--tab", "experiments"]);
    assert(onlyExp.length > 0 && onlyExp.every((h) => h.sourceType === "experiments"), `--tab experiments: ${JSON.stringify(onlyExp.map((h) => h.sourceType))}`);
    assert(ragFts("wombat", ["--tab", "catalogue"]).length === 0, "--tab catalogue returned an experiments note");
  });

  if (process.env.E2E_SKIP_OFFLINE !== "1") {
    await step("Zotero closed → library still readable, a note write is queued", async () => {
      await stopZotero();
      const s = zp(["library", "search", "Zotero Pair E2E Fixture"], { timeout: 60_000 });
      assert(s.data?.items?.[0]?.key === ctx.key, `offline library search: ${s.stdout.slice(0, 300)}`);
      const f = join(WORK, "queued.md");
      writeFileSync(f, "## Queued while closed\n\nWritten with Zotero not running. Codeword: wombat.\n");
      const w = zp(["note", "create", ctx.key, "--body-file", f, "--title", "Queued note"], { timeout: 60_000 });
      const queued = join(ZPDB, "pending-writes");
      assert(existsSync(queued) && readdirSync(queued).length > 0, `nothing queued in ${queued} (${w.stdout.slice(0, 300)})`);
      return `${readdirSync(queued).length} write(s) queued`;
    });

    await step("restart Zotero → `zp note sync` flushes the queue", async () => {
      startZotero();
      await waitFor("Zotero (restart)", async () => (await http("/zotero-pair/status")).status === 200, { timeout: 240_000 });
      zp(["note", "sync"], { timeout: 120_000 });
      const list = await waitFor("the queued note to appear", () => { const l = zp(["note", "list", ctx.key, "--all"], { allowFail: true }); return JSON.stringify(l.data).includes("wombat") ? l : null; }, { timeout: 60_000 });
      const queued = join(ZPDB, "pending-writes");
      assert(!existsSync(queued) || readdirSync(queued).filter((n) => !n.startsWith(".")).length === 0, "the queue was not emptied");
      return "queued note delivered";
    });
  }
}

let failed = false;
try {
  await main();
} catch {
  failed = true;
} finally {
  await stopZotero();
  console.log("\n──────── e2e summary ────────");
  for (const r of results) console.log(`${r.ok ? "✓" : "✗"} ${r.name} (${(r.ms / 1000).toFixed(1)} s)`);
  if (failed) {
    for (const f of readdirSync(WORK).filter((n) => /^zotero-\d+\.log$/.test(n))) {
      const body = tail(readFileSync(join(WORK, f), "utf8"), 60);
      console.log(`\n──────── tail of ${f} ────────\n${body || "(empty — Zotero relaunched itself, and the relaunched process's output is not captured)"}`);
    }
  }
  console.log(failed ? `\nE2E FAILED (work dir kept: ${WORK})` : `\nE2E PASSED in ${Math.round((Date.now() - T0) / 1000)} s${ctx.zoteroVersion ? ` (Zotero ${ctx.zoteroVersion})` : ""}`);
  if (!failed && !process.env.E2E_KEEP && !process.env.E2E_DIR) rmSync(WORK, { recursive: true, force: true });
  process.exit(failed ? 1 : 0);
}
