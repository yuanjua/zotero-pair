import { describe, expect, it } from "vitest";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

const ROOT = join(__dirname, "..");
const WF_DIR = join(ROOT, ".github", "workflows");
const pkg = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8"));
const workflows = Object.fromEntries(readdirSync(WF_DIR).filter((f) => /\.ya?ml$/.test(f)).map((f) => [f, readFileSync(join(WF_DIR, f), "utf8")]));

/** The text of one top-level job (from "  name:" to the next job). */
function job(text: string, name: string): string {
  const m = text.match(new RegExp(`^  ${name}:\\n([\\s\\S]*?)(?=^  [a-z][\\w-]*:\\n|(?![\\s\\S]))`, "m"));
  if (!m) throw new Error(`job ${name} not found`);
  return m[1];
}

describe("end-to-end test profile", () => {
  const e2e = readFileSync(join(ROOT, "scripts", "e2e", "run.mjs"), "utf8");
  const prefsBlock = e2e.match(/const prefs = \{[\s\S]*?\n\};/)?.[0] ?? "";

  it("leaves Zotero's HTTP server on its defaults, so passing proves users need no setting", () => {
    expect(prefsBlock).not.toBe("");
    // Zotero ships httpServer.enabled=true and port 23119. Forcing either here would hide a regression.
    expect(prefsBlock).not.toMatch(/^\s*"extensions\.zotero\.httpServer\.enabled"/m);
    expect(prefsBlock).not.toMatch(/^\s*"extensions\.zotero\.httpServer\.port"/m);
  });

  it("only moves the port when E2E_PORT is given", () => {
    expect(prefsBlock).toMatch(/process\.env\.E2E_PORT \? \{ "extensions\.zotero\.httpServer\.port": PORT \} : \{\}/);
  });
});

describe("CI workflows", () => {
  const ci = workflows["ci.yml"];

  it("run the unit tests and the Zotero end-to-end test on Linux, macOS and Windows", () => {
    for (const name of ["test", "e2e"]) {
      const body = job(ci, name);
      const matrix = body.match(/os: \[([^\]]+)\]/)?.[1] ?? "";
      for (const os of ["ubuntu", "macos", "windows"]) expect(matrix, `${name} matrix is missing ${os}`).toContain(os);
    }
  });

  it("do not stop the other operating systems when one fails", () => {
    for (const name of ["test", "e2e"]) expect(job(ci, name)).toMatch(/fail-fast: false/);
  });

  it("only call npm scripts that exist", () => {
    for (const [file, text] of Object.entries(workflows)) {
      for (const m of text.matchAll(/npm run ([\w:-]+)/g)) expect(pkg.scripts, `${file}: npm run ${m[1]}`).toHaveProperty(m[1]);
    }
  });

  it("only run scripts that exist", () => {
    for (const [file, text] of Object.entries(workflows)) {
      for (const m of text.matchAll(/node (scripts\/[\w./-]+)/g)) expect(existsSync(join(ROOT, m[1])), `${file}: ${m[1]}`).toBe(true);
    }
  });

  it("the e2e job installs Zotero, runs the harness, and keeps logs on failure", () => {
    const body = job(ci, "e2e");
    expect(body).toContain("scripts/e2e/install-zotero.mjs");
    expect(body).toContain("scripts/e2e/run.mjs");
    expect(body).toMatch(/xvfb-run/); // Zotero needs a display on Linux runners
    expect(body).toMatch(/if: failure\(\)/);
  });

  it("the unit-test job installs the real sqlite-vector so DB suites are not skipped", () => {
    expect(job(ci, "test")).toContain("scripts/ci-install-vector.mjs");
  });
});

describe("release workflow", () => {
  const release = workflows["release.yml"];
  it("builds the xpi (not just the CLI) and checks the tag against the package version", () => {
    expect(release).toContain("npm run build:all");
    expect(release).toContain("dist/zotero-pair.xpi");
    expect(release).toMatch(/GITHUB_REF_NAME/);
  });

  it("publishes exactly the two assets the installers download from releases/latest", () => {
    for (const asset of ["zotero-pair.xpi", "zotero-pair.tgz"]) {
      expect(release, asset).toContain(`dist/${asset}`);
      for (const installer of ["install.sh", "install.ps1"]) {
        expect(readFileSync(join(ROOT, "scripts", installer), "utf8"), `${installer} → ${asset}`).toContain(`releases/latest/download/${asset}`);
      }
    }
  });
});

describe("workflow hygiene", () => {
  it("pins every third-party action to a commit, so a moved tag cannot change what runs", () => {
    for (const [file, text] of Object.entries(workflows)) {
      for (const m of text.matchAll(/^\s*(?:- )?uses: (\S+)/gm)) expect(m[1], `${file}`).toMatch(/@[0-9a-f]{40}$/);
    }
  });
});

describe("installers", () => {
  it("both let Zotero enable the sideloaded addon (its default would leave it disabled)", () => {
    for (const installer of ["install.sh", "install.ps1"]) {
      expect(readFileSync(join(ROOT, "scripts", installer), "utf8"), installer).toMatch(/extensions\.autoDisableScopes[\\`]?", 14\)/); // sh escapes nothing, PowerShell escapes with a backtick
    }
  });
});
