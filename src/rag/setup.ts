/**
 * One-command RAG installation (`zp rag setup`) — identical on macOS, Linux and Windows.
 *
 *   1. sqlite-vector   prebuilt extension from github.com/sqliteai/sqlite-vector → <ZPDB_DIR>/vector.{dylib,so,dll}
 *   2. pymupdf4llm     private venv <ZPDB_DIR>/.venv (never touches the system Python) — full-paper PDF text
 *   3. embedding model downloaded once into <ZPDB_DIR>/models (HF_ENDPOINT mirror supported)
 *   4. self-test       a real index → search round trip in a throwaway database
 *
 * Every step is idempotent: re-running only does what is missing.
 *
 * Network: sqlite-vector is fetched with curl (honours HTTP(S)_PROXY; ZP_VECTOR_URL overrides the URL), the Python
 * package by pip (honours proxies), the model by transformers.js (Node fetch: no proxy support — use HF_ENDPOINT).
 */

import { execFile, spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { VECTOR_EXT_VERSION, ZPDB_DIR } from "./constants.js";

export interface SetupStep {
  name: string;
  /** Failure of a required step makes the whole setup fail (exit code 4). */
  required: boolean;
  ok: boolean;
  /** True when nothing needed doing. */
  skipped?: boolean;
  detail: string;
  fix?: string;
}

const log = (msg: string) => console.error(`[setup] ${msg}`);

// ── 1. sqlite-vector ──

export interface VectorAsset {
  suffix: string;
  ext: "dylib" | "so" | "dll";
}

/** Which prebuilt sqlite-vector asset matches this platform (null = none published). */
export function vectorAsset(platform: string = process.platform, arch: string = process.arch): VectorAsset | null {
  const table: Record<string, VectorAsset> = {
    "darwin-arm64": { suffix: "macos-arm64", ext: "dylib" },
    "darwin-x64": { suffix: "macos-x86_64", ext: "dylib" },
    "linux-x64": { suffix: "linux-x86_64", ext: "so" },
    "linux-arm64": { suffix: "linux-arm64", ext: "so" },
    "win32-x64": { suffix: "windows-x86_64", ext: "dll" },
  };
  return table[`${platform}-${arch}`] ?? null;
}

export function vectorAssetUrl(asset: VectorAsset, version: string = VECTOR_EXT_VERSION): string {
  return `https://github.com/sqliteai/sqlite-vector/releases/download/${version}/vector-${asset.suffix}-${version}.tar.gz`;
}

/** Path of an installed sqlite-vector extension in `dir`, or null. */
export function findInstalledVector(dir: string = ZPDB_DIR): string | null {
  for (const ext of ["dylib", "so", "dll"]) {
    const p = join(dir, `vector.${ext}`);
    if (existsSync(p)) return p;
  }
  return null;
}

function run(cmd: string, args: string[], timeout = 120_000, cwd?: string): Promise<{ ok: boolean; out: string }> {
  return new Promise((resolve) => {
    execFile(cmd, args, { timeout, cwd, maxBuffer: 10 * 1024 * 1024 }, (err, stdout, stderr) =>
      resolve({ ok: !err, out: `${stdout}${stderr}`.trim() }),
    );
  });
}

/**
 * Download `url` to `dest`. Uses curl first — it honours HTTP(S)_PROXY, which Node's fetch does not — and falls
 * back to fetch when curl is missing or fails (an injected `fetchImpl` is used exclusively, for tests).
 */
async function download(url: string, dest: string, fetchImpl?: typeof fetch): Promise<void> {
  if (!fetchImpl) {
    const c = await run("curl", ["-fsSL", "--retry", "2", "--connect-timeout", "20", "-o", dest, url], 300_000);
    if (c.ok && existsSync(dest)) return;
  }
  let res: Response;
  try {
    res = await (fetchImpl ?? fetch)(url, { redirect: "follow" });
  } catch (e) {
    const cause = (e as { cause?: { code?: string; message?: string } }).cause;
    throw new Error(`${cause?.code ?? cause?.message ?? (e instanceof Error ? e.message : e)} (${url})`);
  }
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
  writeFileSync(dest, Buffer.from(await res.arrayBuffer()));
}

export async function installVectorExtension(
  opts: { dir?: string; force?: boolean; fetchImpl?: typeof fetch; platform?: string; arch?: string } = {},
): Promise<SetupStep> {
  const dir = opts.dir ?? ZPDB_DIR;
  const base = { name: "sqlite-vector", required: true };
  const existing = findInstalledVector(dir);
  if (existing && !opts.force) return { ...base, ok: true, skipped: true, detail: `already installed (${existing})` };

  const asset = vectorAsset(opts.platform, opts.arch);
  if (!asset) {
    return {
      ...base, ok: false,
      detail: `no prebuilt sqlite-vector for ${opts.platform ?? process.platform}-${opts.arch ?? process.arch}`,
      fix: "Build it from https://github.com/sqliteai/sqlite-vector and copy vector.{dylib,so,dll} into " + dir,
    };
  }
  const url = process.env.ZP_VECTOR_URL || vectorAssetUrl(asset); // ZP_VECTOR_URL: a mirror, or a local file server
  mkdirSync(dir, { recursive: true });
  const tgz = join(dir, "vector.tar.gz");
  log(`downloading sqlite-vector ${VECTOR_EXT_VERSION} (${asset.suffix}) ...`);
  try {
    await download(url, tgz, opts.fetchImpl);
  } catch (e) {
    return {
      ...base, ok: false,
      detail: `download failed: ${e instanceof Error ? e.message : e}`,
      fix: `Download ${url} manually and extract it into ${dir}`,
    };
  }
  // Relative archive name + cwd: GNU tar (Git for Windows) reads C:\path as a remote host, bsdtar/BSD tar don't care.
  const x = await run("tar", ["-xzf", "vector.tar.gz"], 120_000, dir);
  rmSync(tgz, { force: true });
  const installed = join(dir, `vector.${asset.ext}`);
  if (!x.ok || !existsSync(installed)) {
    return { ...base, ok: false, detail: `extraction failed: ${x.out.split("\n")[0] || "vector." + asset.ext + " not in archive"}`, fix: `Extract the archive from ${url} into ${dir}` };
  }
  if ((opts.platform ?? process.platform) === "darwin") await run("xattr", ["-d", "com.apple.quarantine", installed]); // best effort
  return { ...base, ok: true, detail: `installed ${installed}` };
}

// ── 2. pymupdf4llm in a private venv ──

export async function installPython(opts: { dir?: string } = {}): Promise<SetupStep> {
  const dir = opts.dir ?? ZPDB_DIR;
  const base = { name: "pymupdf4llm", required: false };
  const { resolvePython, venvPython } = await import("../extract/index.js");
  const have = await resolvePython();
  if (have.hasModule) return { ...base, ok: true, skipped: true, detail: `available (${have.bin})` };

  const sysPy = process.platform === "win32" ? ["py", "python"] : ["python3", "python"];
  let py = "";
  for (const cand of sysPy) {
    const v = await run(cand, ["-c", "import sys; print(sys.version_info >= (3, 9))"], 15_000);
    if (v.ok && v.out.endsWith("True")) { py = cand; break; }
  }
  const noPython = {
    ...base, ok: false,
    detail: "Python 3.9+ not found — full-paper indexing will use the live reader (only pages near the viewport)",
    fix: "Install Python 3.9+ (python.org / brew install python), then re-run: zp rag setup",
  };
  if (!py) return noPython;

  const venvDir = join(dir, ".venv");
  const venvBin = venvPython(dir);
  mkdirSync(dir, { recursive: true });
  if (!existsSync(venvBin)) {
    log(`creating Python environment ${venvDir} ...`);
    const v = await run(py, ["-m", "venv", venvDir], 120_000);
    if (!v.ok || !existsSync(venvBin)) {
      const hint = /ensurepip/i.test(v.out) ? "On Debian/Ubuntu: sudo apt install python3-venv, then re-run: zp rag setup" : "Check the error above, then re-run: zp rag setup";
      return { ...base, ok: false, detail: `could not create venv: ${v.out.split("\n").slice(-1)[0]}`, fix: hint };
    }
  }
  log("installing pymupdf4llm into the private environment (≈30–60 s) ...");
  const tail: string[] = [];
  const code = await new Promise<number>((resolve) => {
    const child = spawn(venvBin, ["-m", "pip", "install", "--disable-pip-version-check", "pymupdf4llm"], { stdio: ["ignore", "pipe", "pipe"] });
    const onData = (buf: Buffer) => {
      for (const line of buf.toString().split(/\r?\n/)) {
        if (!line.trim()) continue;
        tail.push(line);
        if (tail.length > 15) tail.shift();
        if (/^(Collecting|Installing collected|Successfully)/.test(line)) log(`pip: ${line.slice(0, 100)}`);
      }
    };
    child.stdout.on("data", onData);
    child.stderr.on("data", onData);
    child.on("close", (c) => resolve(c ?? 1));
    child.on("error", () => resolve(1));
  });
  if (code !== 0 || !(await (await import("../extract/index.js")).pythonHasModule(venvBin, "pymupdf4llm"))) {
    return { ...base, ok: false, detail: `pip install failed: ${tail.slice(-2).join(" | ")}`, fix: `Run manually: ${venvBin} -m pip install pymupdf4llm` };
  }
  return { ...base, ok: true, detail: `installed in ${venvDir}` };
}

// ── 3. embedding model ──

export async function warmEmbeddingModel(): Promise<SetupStep> {
  const base = { name: "embedding-model", required: true };
  const { embedText, getModelInfo } = await import("./embed.js");
  const info = getModelInfo();
  const t0 = Date.now();
  try {
    const v = await embedText("warm-up");
    return { ...base, ok: true, detail: `${info.id} ready (${v.length}-dim, ${((Date.now() - t0) / 1000).toFixed(1)} s)` };
  } catch (e) {
    return { ...base, ok: false, detail: e instanceof Error ? e.message.split("\n")[0] : String(e), fix: "Check your network (or set HF_ENDPOINT to a mirror such as https://hf-mirror.com) and re-run: zp rag setup" };
  }
}

// ── 4. self-test ──

const SELFTEST_NOTES = [
  { key: "SELFTESTA", html: "<h1>Sparse autoencoders</h1><p>Dead latents never activate; a TopK activation keeps exactly k latents active and avoids the shrinkage caused by an L1 penalty. (p.3)</p>" },
  { key: "SELFTESTB", html: "<h1>Fresh pasta</h1><p>Knead the flour and eggs into a smooth dough, rest it for thirty minutes, then roll it thin and cut tagliatelle before boiling in salted water. (p.1)</p>" },
];

/** A real index → hybrid/vector/keyword/filtered search round trip in a throwaway DB. */
export async function selfTest(): Promise<SetupStep> {
  const base = { name: "self-test", required: true };
  const dir = mkdtempSync(join(tmpdir(), "zp-selftest-"));
  const t0 = Date.now();
  try {
    const { openRagDb } = await import("./db.js");
    const { indexNote, upsertPaper } = await import("./ingest.js");
    const { search } = await import("./query.js");
    const rag = openRagDb(join(dir, "selftest.db"));
    try {
      for (const n of SELFTEST_NOTES) {
        upsertPaper(rag.db, { itemKey: n.key, title: n.key, creators: "", date: "" });
        await indexNote(rag.db, { noteKey: `N${n.key}`, itemKey: n.key, noteType: "semantic_index", noteTitle: n.key, version: 1, html: n.html });
      }
      const top = async (q: string, opts: Parameters<typeof search>[2]) => (await search(rag.db, q, { limit: 1, ...opts }))[0]?.itemKey;
      const checks: Array<[string, string | undefined, string]> = [
        ["vector", await top("why do some latents never fire", { mode: "vector" }), "SELFTESTA"],
        ["vector", await top("how to roll and cut noodles", { mode: "vector" }), "SELFTESTB"],
        ["keyword", await top("TopK", { mode: "fts" }), "SELFTESTA"],
        ["hybrid", await top("tagliatelle dough", { mode: "hybrid" }), "SELFTESTB"],
        ["filter", await top("why do some latents never fire", { mode: "vector", itemKeys: ["SELFTESTB"] }), "SELFTESTB"],
      ];
      const bad = checks.filter(([, got, want]) => got !== want).map(([n, got, want]) => `${n}: got ${got}, want ${want}`);
      if (bad.length) return { ...base, ok: false, detail: `search returned wrong results (${bad.join("; ")})`, fix: "Run: zp doctor" };
    } finally {
      rag.close();
    }
    return { ...base, ok: true, detail: `index → vector/keyword/hybrid/filtered search OK (${((Date.now() - t0) / 1000).toFixed(1)} s)` };
  } catch (e) {
    return { ...base, ok: false, detail: e instanceof Error ? e.message.split("\n")[0] : String(e), fix: "Run: zp doctor" };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

// ── orchestration ──

export async function runSetup(opts: { skipPython?: boolean; force?: boolean } = {}): Promise<SetupStep[]> {
  const steps: SetupStep[] = [];
  const add = (s: SetupStep) => { steps.push(s); log(`${s.ok ? (s.skipped ? "·" : "✓") : "✗"} ${s.name}: ${s.detail}`); return s; };

  mkdirSync(ZPDB_DIR, { recursive: true });
  const vec = add(await installVectorExtension({ force: opts.force }));
  if (!opts.skipPython) add(await installPython());
  const model = add(await warmEmbeddingModel());
  if (vec.ok && model.ok) add(await selfTest());
  return steps;
}
