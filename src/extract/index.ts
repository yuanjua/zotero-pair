/**
 * Offline PDF → Markdown extraction via pymupdf4llm (Python).
 *
 * Preserves:
 *   - Page boundaries with `<!-- PAGE n -->` markers
 *   - Tables as markdown pipes
 *   - Images extracted to a sibling directory
 *   - Formulas (best-effort Unicode rendering)
 *
 * Dual-track design: this module handles OFFLINE batch extraction.
 * The live PDF.js path (via Zotero reader DOM) remains for interactive use.
 */

import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, basename, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { ZPDB_DIR } from "../rag/constants.js";

export interface ExtractResult {
  itemKey?: string;
  pdfPath: string;
  totalPages: number;
  pages: PageResult[];
  images: ImageRef[];
  tableCount: number;
  charCount: number;
  markdown: string;
  durationMs: number;
}

export interface PageResult {
  page: number;
  text: string;
  charCount: number;
}

export interface ImageRef {
  page: number;
  filename: string;
  path: string;
  sizeKB: number;
}

// Embedded Python script for pymupdf4llm extraction.
// Kept inline to avoid shipping a separate .py file with the npm package.
const PYTHON_SCRIPT = `
import sys, json, time, os
pdf_path = sys.argv[1]
out_dir = sys.argv[2]

import pymupdf4llm

t0 = time.time()
img_dir = os.path.join(out_dir, "images")
os.makedirs(img_dir, exist_ok=True)

chunks = pymupdf4llm.to_markdown(
    pdf_path, page_chunks=True, write_images=True, image_path=img_dir
)

pages = []
images = []
table_count = 0
for i, c in enumerate(chunks):
    text = c.get("text", "")
    pnum = i + 1
    pages.append({"page": pnum, "text": text, "charCount": len(text)})
    table_count += text.count("\\n|")

if os.path.isdir(img_dir):
    for fn in sorted(os.listdir(img_dir)):
        fp = os.path.join(img_dir, fn)
        if not os.path.isfile(fp):
            continue
        if not fn.lower().endswith((".png", ".jpg", ".jpeg")):
            continue
        sz = os.path.getsize(fp)
        pg = 0
        for part in fn.split("-"):
            if part.isdigit() and len(part) == 4:
                pg = int(part) + 1
                break
        images.append({
            "page": pg, "filename": fn, "path": fp,
            "sizeKB": round(sz / 1024, 1),
        })

full_md = ""
for p in pages:
    full_md += f"<!-- PAGE {p['page']} -->\\n{p['text']}\\n\\n"

print(json.dumps({
    "totalPages": len(pages),
    "pages": pages,
    "images": images,
    "tableCount": table_count,
    "charCount": len(full_md),
    "durationMs": round((time.time() - t0) * 1000),
}))
`;

const IS_WIN = process.platform === "win32";

/** Interpreter inside a `.venv` under `base` (POSIX: bin/python3, Windows: Scripts/python.exe). */
export function venvPython(base: string): string {
  return IS_WIN ? join(base, ".venv", "Scripts", "python.exe") : join(base, ".venv", "bin", "python3");
}

/** Interpreters to try, in order: project venvs, then the Zotero Pair venv created by `zp rag setup`, then PATH. */
export function pythonCandidates(): string[] {
  const projectRoot = dirname(dirname(dirname(fileURLToPath(import.meta.url))));
  return [venvPython(process.cwd()), venvPython(projectRoot), venvPython(ZPDB_DIR), IS_WIN ? "python" : "python3"];
}

export function pythonHasModule(bin: string, mod: string): Promise<boolean> {
  return new Promise((resolve) => {
    execFile(bin, ["-c", `import ${mod}`], { timeout: 15_000 }, (err) => resolve(!err));
  });
}

let resolvedPython: string | null = null;

/**
 * First interpreter that can actually `import pymupdf4llm` (verified, not just present).
 * When none can, returns the PATH interpreter with `hasModule: false`.
 */
export async function resolvePython(): Promise<{ bin: string; hasModule: boolean }> {
  if (resolvedPython) return { bin: resolvedPython, hasModule: true };
  const candidates = pythonCandidates();
  for (const bin of candidates) {
    if (bin.includes("/") || bin.includes("\\")) { if (!existsSync(bin)) continue; }
    if (await pythonHasModule(bin, "pymupdf4llm")) return { bin: (resolvedPython = bin), hasModule: true };
  }
  return { bin: candidates[candidates.length - 1], hasModule: false };
}

/** Deterministic output directory for extracted content. */
function outputDir(pdfPath: string): string {
  const hash = createHash("md5").update(pdfPath).digest("hex").slice(0, 12);
  const shortName = basename(pdfPath, ".pdf").slice(0, 40).replace(/\s+/g, "_");
  const dir = join(ZPDB_DIR, "extracted", `${shortName}_${hash}`);
  mkdirSync(dir, { recursive: true });
  return dir;
}

/** Extract a PDF to structured markdown. Throws on failure. */
export async function extractPdf(
  pdfPath: string,
  opts: { itemKey?: string } = {},
): Promise<ExtractResult> {
  if (!existsSync(pdfPath)) throw new Error(`PDF not found: ${pdfPath}`);

  const { bin: python, hasModule } = await resolvePython();
  if (!hasModule) {
    throw new Error(
      "pymupdf4llm not installed. Run: zp rag setup  (creates ~/.zpdb/.venv and installs it; or: pip install pymupdf4llm)",
    );
  }
  const outDir = outputDir(pdfPath);
  // Write helper script to a content-hashed path once (concurrent-safe across parallel processes)
  const scriptsDir = join(ZPDB_DIR, "scripts");
  mkdirSync(scriptsDir, { recursive: true });
  const scriptHash = createHash("sha256").update(PYTHON_SCRIPT).digest("hex").slice(0, 12);
  const scriptPath = join(scriptsDir, `zp_extract_${scriptHash}.py`);
  if (!existsSync(scriptPath)) {
    writeFileSync(scriptPath, PYTHON_SCRIPT);
  }

  const t0 = Date.now();

  return new Promise((resolve, reject) => {
    execFile(
      python,
      [scriptPath, pdfPath, outDir],
      { maxBuffer: 50 * 1024 * 1024, timeout: 120_000 },
      (err, stdout, stderr) => {
        if (err) {
          const msg = stderr?.trim() || err.message;
          if (msg.includes("No module named")) {
            reject(new Error(
              "pymupdf4llm not installed. Run: zp rag setup  (or: pip install pymupdf4llm)",
            ));
          } else {
            reject(new Error(`PDF extraction failed: ${msg}`));
          }
          return;
        }

        try {
          // pymupdf4llm may print diagnostic lines before the JSON output
          const lines = stdout.trim().split("\n");
          const jsonLine = [...lines].reverse().find((l: string) => l.startsWith("{"));
          if (!jsonLine) throw new Error("No JSON output found");
          const data = JSON.parse(jsonLine);
          const pages: PageResult[] = data.pages;
          const fullMd = pages
            .map((p) => `<!-- PAGE ${p.page} -->\n${p.text}`)
            .join("\n\n");

          resolve({
            itemKey: opts.itemKey,
            pdfPath,
            totalPages: data.totalPages,
            pages,
            images: data.images ?? [],
            tableCount: data.tableCount ?? 0,
            charCount: fullMd.length,
            markdown: fullMd,
            durationMs: Date.now() - t0,
          });
        } catch (e) {
          reject(new Error(
            `Failed to parse extraction output: ${(e as Error).message}\n` +
            `stdout: ${stdout.slice(0, 500)}`,
          ));
        }
      },
    );
  });
}

/** Return a previously cached extraction, or null. */
export function getCachedExtraction(pdfPath: string): ExtractResult | null {
  const dir = outputDir(pdfPath);
  const mdPath = join(dir, "content.md");
  const metaPath = join(dir, "meta.json");
  if (!existsSync(mdPath) || !existsSync(metaPath)) return null;
  try {
    const meta = JSON.parse(readFileSync(metaPath, "utf-8"));
    const md = readFileSync(mdPath, "utf-8");
    return { ...meta, markdown: md, pdfPath };
  } catch {
    return null;
  }
}

/** Extract and cache. Skips extraction if a valid cache exists (unless force). */
export async function extractAndCache(
  pdfPath: string,
  opts: { itemKey?: string; force?: boolean } = {},
): Promise<ExtractResult> {
  if (!opts.force) {
    const cached = getCachedExtraction(pdfPath);
    if (cached) {
      console.error(`[extract] cache hit: ${basename(pdfPath)}`);
      return cached;
    }
  }

  console.error(`[extract] extracting ${basename(pdfPath)}...`);
  const result = await extractPdf(pdfPath, opts);

  // Persist cache
  const dir = outputDir(pdfPath);
  writeFileSync(join(dir, "content.md"), result.markdown);
  const { markdown: _discard, ...meta } = result;
  writeFileSync(join(dir, "meta.json"), JSON.stringify(meta, null, 2));
  console.error(
    `[extract] done: ${result.totalPages} pages, ` +
    `${result.images.length} images, ${result.tableCount} tables ` +
    `(${result.durationMs}ms)`,
  );

  return result;
}
