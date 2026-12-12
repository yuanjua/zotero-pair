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

/**
 * pymupdf4llm 2.1+ requires Python 3.11. Below that, pip does not fail: it quietly resolves to the empty 2.0
 * placeholder (no dependencies) and reports success — so the interpreter version must be checked up front.
 */
export const MIN_PYTHON: readonly [number, number] = [3, 11];

/**
 * Minor versions to try first, best first. pymupdf4llm pulls in onnxruntime and numpy, whose wheels trail new
 * Python releases by months: a brand-new interpreter (Windows `py -3` picks the newest one installed) makes
 * pip backtrack to an empty placeholder. 3.12/3.13 have wheels everywhere; anything newer is only a fallback.
 */
export const PREFERRED_MINORS: readonly number[] = [12, 13, 11, 14];

/** Interpreters to look for. Several, because the default one is often the wrong one (stale system Python, or too new). */
export function systemPythonCommands(platform: string = process.platform): string[][] {
  return platform === "win32"
    ? [["py", "-3"], ["python"], ["py", "-3.12"], ["py", "-3.13"], ["py", "-3.11"], ["py", "-3.14"], ["python3"]]
    : [["python3"], ["python3.12"], ["python3.13"], ["python3.11"], ["python3.14"], ["python"]];
}

/** Prints "X.Y.Z" for an interpreter command, or null if it is missing or broken. */
export type PythonProbe = (cmd: string[]) => Promise<string | null>;

export const probePython: PythonProbe = async (cmd) => {
  const r = await run(cmd[0], [...cmd.slice(1), "-c", "import sys; print('%d.%d.%d' % sys.version_info[:3])"], 15_000);
  const m = r.ok ? /(\d+\.\d+\.\d+)\s*$/.exec(r.out) : null;
  return m ? m[1] : null;
};

export function pythonOk(version: string): boolean {
  const [major, minor] = version.split(".").map(Number);
  return major > MIN_PYTHON[0] || (major === MIN_PYTHON[0] && minor >= MIN_PYTHON[1]);
}

/** Lower is better: the preferred minors in order, then newer releases oldest-first. */
export function pythonRank(version: string): number {
  const [major, minor] = version.split(".").map(Number);
  const i = major === 3 ? PREFERRED_MINORS.indexOf(minor) : -1;
  return i >= 0 ? i : 100 + major * 100 + minor;
}

export interface PythonCandidate { cmd: string[]; version: string }

/** Every usable interpreter (new enough), best first, one per exact version; plus what was seen if none qualifies. */
export async function findPythons(
  probe: PythonProbe = probePython,
  platform: string = process.platform,
): Promise<{ found: PythonCandidate[]; seen: string[] }> {
  const found: PythonCandidate[] = [];
  const seen: string[] = [];
  const versions = new Set<string>();
  for (const cmd of systemPythonCommands(platform)) {
    const version = await probe(cmd);
    if (!version) continue;
    if (!pythonOk(version)) { seen.push(`${cmd.join(" ")} = ${version}`); continue; }
    if (versions.has(version)) continue; // `python`, `python3` and `py -3.12` are often the same interpreter
    versions.add(version);
    found.push({ cmd, version });
  }
  found.sort((a, b) => pythonRank(a.version) - pythonRank(b.version)); // stable: ties keep search order
  return { found, seen };
}

/** The best interpreter, or null plus what was seen (for a useful error message). */
export async function findPython(
  probe: PythonProbe = probePython,
  platform: string = process.platform,
): Promise<{ cmd: string[]; version: string } | { cmd: null; seen: string[] }> {
  const { found, seen } = await findPythons(probe, platform);
  return found[0] ?? { cmd: null, seen };
}

/**
 * Runs `attempt` on each interpreter (best first, at most `max`) until one works. If none does, the failure
 * explains every attempt, so "Python 3.15 is too new" is visible instead of only the last error.
 */
export async function tryInterpreters(
  candidates: PythonCandidate[],
  attempt: (c: PythonCandidate) => Promise<SetupStep>,
  max = 3,
): Promise<SetupStep> {
  const failures: Array<{ c: PythonCandidate; step: SetupStep }> = [];
  for (const c of candidates.slice(0, max)) {
    const step = await attempt(c);
    if (step.ok) return step;
    failures.push({ c, step });
    log(`Python ${c.version} did not work${failures.length < Math.min(candidates.length, max) ? " — trying the next interpreter" : ""}`);
  }
  const last = failures[failures.length - 1].step;
  if (failures.length === 1) return last;
  return { ...last, detail: failures.map((f) => `Python ${f.c.version}: ${f.step.detail}`).join(" | ") };
}

/** One attempt: a private venv on this interpreter, `pip install pymupdf4llm`, then prove the import works. */
async function installInto(c: PythonCandidate, dir: string, base: { name: string; required: boolean }): Promise<SetupStep> {
  const { venvPython, pythonHasModule } = await import("../extract/index.js");
  log(`using Python ${c.version} (${c.cmd.join(" ")})`);
  const venvDir = join(dir, ".venv");
  const venvBin = venvPython(dir);
  mkdirSync(dir, { recursive: true });
  if (existsSync(venvBin)) {
    // Keep a venv only if it was built on this very Python line: any other one may be too old, too new or broken.
    const vv = await probePython([venvBin]);
    if (!vv || vv.split(".").slice(0, 2).join(".") !== c.version.split(".").slice(0, 2).join(".")) {
      log(`replacing the existing Python environment (${vv ? "Python " + vv : "unusable"}) ...`);
      rmSync(venvDir, { recursive: true, force: true });
    }
  }
  if (!existsSync(venvBin)) {
    log(`creating Python environment ${venvDir} ...`);
    const v = await run(c.cmd[0], [...c.cmd.slice(1), "-m", "venv", venvDir], 120_000);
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
  if (code !== 0) {
    return { ...base, ok: false, detail: `pip install failed: ${tail.slice(-2).join(" | ")}`, fix: `Run manually: ${venvBin} -m pip install pymupdf4llm` };
  }
  // pip can exit 0 yet leave nothing usable: on a Python that is too old or too new for the dependencies' wheels it
  // backtracks to the empty pymupdf4llm 2.0 placeholder and reports success.
  if (!(await pythonHasModule(venvBin, "pymupdf4llm")) || !(await pythonHasModule(venvBin, "pymupdf"))) {
    return {
      ...base, ok: false,
      detail: `pip finished but "import pymupdf4llm" fails (it likely fell back to an empty placeholder because a dependency has no wheel for this Python yet)`,
      fix: `Install Python 3.12 or 3.13 (python.org, \`brew install python@3.13\`, or \`sudo apt install python3.12 python3.12-venv\`), then re-run: zp rag setup`,
    };
  }
  return { ...base, ok: true, detail: `installed in ${venvDir} (Python ${c.version})` };
}

export async function installPython(opts: { dir?: string } = {}): Promise<SetupStep> {
  const dir = opts.dir ?? ZPDB_DIR;
  const base = { name: "pymupdf4llm", required: false };
  const { resolvePython } = await import("../extract/index.js");
  const have = await resolvePython();
  if (have.hasModule) return { ...base, ok: true, skipped: true, detail: `available (${have.bin})` };

  const { found, seen } = await findPythons();
  if (!found.length) {
    return {
      ...base, ok: false,
      detail: `Python ${MIN_PYTHON.join(".")}+ not found (${seen.length ? "saw " + seen.join(", ") : "no python on PATH"}) — full-paper indexing will use the live reader (only pages near the viewport)`,
      fix: `Install Python 3.12 or 3.13 (python.org, \`brew install python\`, or \`sudo apt install python3 python3-venv\`), then re-run: zp rag setup`,
    };
  }
  return tryInterpreters(found, (c) => installInto(c, dir, base));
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
