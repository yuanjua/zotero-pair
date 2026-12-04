/**
 * Choosing the Python for `rag setup`. pymupdf4llm 2.x needs 3.11+ and pulls in onnxruntime/numpy, whose wheels lag
 * new Python releases. On a Python that is too old or too new pip silently installs an empty 2.0 placeholder and
 * reports success: that broke the macOS runner (system Python 3.9) and then the Windows one (`py -3` = 3.15).
 */
import { describe, it, expect } from "vitest";
import {
  MIN_PYTHON, findPython, findPythons, pythonOk, pythonRank, systemPythonCommands, tryInterpreters,
  type PythonProbe, type PythonCandidate,
} from "../src/rag/setup.js";
import type { SetupStep } from "../src/rag/setup.js";

/** A fake machine: maps "cmd args" → version (missing = not installed). */
const machine = (installed: Record<string, string>): PythonProbe => async (cmd) => installed[cmd.join(" ")] ?? null;

describe("pythonOk", () => {
  it("accepts 3.11 and newer only", () => {
    expect(MIN_PYTHON).toEqual([3, 11]);
    for (const v of ["3.11.0", "3.12.4", "3.14.7", "4.0.0"]) expect(pythonOk(v), v).toBe(true);
    for (const v of ["3.9.6", "3.10.14", "2.7.18", "3.8.0"]) expect(pythonOk(v), v).toBe(false);
  });
});

describe("findPython", () => {
  it("uses the default interpreter when it is new enough", async () => {
    const r = await findPython(machine({ python3: "3.12.4" }), "linux");
    expect(r).toEqual({ cmd: ["python3"], version: "3.12.4" });
  });

  it("skips a stale default and finds a newer versioned interpreter (macOS system Python 3.9 + Homebrew 3.13)", async () => {
    const r = await findPython(machine({ python3: "3.9.6", "python3.13": "3.13.1" }), "darwin");
    expect(r).toEqual({ cmd: ["python3.13"], version: "3.13.1" });
  });

  it("on Windows tries the py launcher, then python, then explicit versions", async () => {
    expect(systemPythonCommands("win32")[0]).toEqual(["py", "-3"]);
    const r = await findPython(machine({ "py -3": "3.10.11", python: "3.10.11", "py -3.12": "3.12.2" }), "win32");
    expect(r).toEqual({ cmd: ["py", "-3.12"], version: "3.12.2" });
  });

  it("reports what it saw when nothing is new enough, so the user knows what to fix", async () => {
    const r = await findPython(machine({ python3: "3.9.6", python: "3.9.6" }), "linux");
    expect(r.cmd).toBeNull();
    expect((r as { seen: string[] }).seen).toEqual(["python3 = 3.9.6", "python = 3.9.6"]);
  });

  it("reports an empty list when there is no Python at all", async () => {
    const r = await findPython(machine({}), "linux");
    expect(r).toEqual({ cmd: null, seen: [] });
  });
});

describe("pythonRank / findPythons", () => {
  it("prefers 3.12, 3.13, 3.11, 3.14 in that order, and tries anything newer only after them", () => {
    const order = ["3.12.9", "3.13.1", "3.11.9", "3.14.0", "3.15.2", "3.16.0"].map(pythonRank);
    expect(order).toEqual([...order].sort((a, b) => a - b));
    expect(new Set(order).size).toBe(order.length);
  });

  it("the Windows runner that failed: `py -3` is 3.15.2 but `python` is 3.12 → 3.12 comes first, 3.15 stays as a fallback", async () => {
    const { found } = await findPythons(machine({ "py -3": "3.15.2", python: "3.12.9" }), "win32");
    expect(found.map((c) => c.version)).toEqual(["3.12.9", "3.15.2"]);
    expect(found[0].cmd).toEqual(["python"]);
    expect(await findPython(machine({ "py -3": "3.15.2", python: "3.12.9" }), "win32")).toEqual({ cmd: ["python"], version: "3.12.9" });
  });

  it("a machine whose only Python is brand new still gets a candidate (it may work once wheels exist)", async () => {
    const { found } = await findPythons(machine({ python3: "3.15.2" }), "linux");
    expect(found.map((c) => c.version)).toEqual(["3.15.2"]);
  });

  it("lists one candidate per exact version, even when several commands are the same interpreter", async () => {
    const { found } = await findPythons(machine({ python3: "3.12.4", "python3.12": "3.12.4", python: "3.12.4", "python3.13": "3.13.0" }), "linux");
    expect(found.map((c) => [c.cmd.join(" "), c.version])).toEqual([["python3", "3.12.4"], ["python3.13", "3.13.0"]]);
  });

  it("keeps stale interpreters out of the candidates but remembers them for the error message", async () => {
    const r = await findPythons(machine({ python3: "3.9.6", "python3.12": "3.12.1" }), "darwin");
    expect(r.found.map((c) => c.version)).toEqual(["3.12.1"]);
    expect(r.seen).toEqual(["python3 = 3.9.6"]);
  });
});

describe("tryInterpreters", () => {
  const cand = (v: string): PythonCandidate => ({ cmd: ["py", v], version: v });
  const fail = (detail: string): SetupStep => ({ name: "pymupdf4llm", required: false, ok: false, detail, fix: "f" });
  const pass: SetupStep = { name: "pymupdf4llm", required: false, ok: true, detail: "installed" };

  it("falls through to the next interpreter when an install does not produce a working import", async () => {
    const tried: string[] = [];
    const r = await tryInterpreters([cand("3.15.2"), cand("3.12.9")], async (c) => {
      tried.push(c.version);
      return c.version.startsWith("3.12") ? pass : fail("import fails");
    });
    expect(tried).toEqual(["3.15.2", "3.12.9"]);
    expect(r.ok).toBe(true);
  });

  it("stops at the first interpreter that works", async () => {
    const tried: string[] = [];
    await tryInterpreters([cand("3.12.9"), cand("3.13.1")], async (c) => { tried.push(c.version); return pass; });
    expect(tried).toEqual(["3.12.9"]);
  });

  it("when nothing works, the failure names every attempt and keeps the last fix", async () => {
    const r = await tryInterpreters([cand("3.12.9"), cand("3.13.1")], async (c) => fail(`bad ${c.version}`));
    expect(r.ok).toBe(false);
    expect(r.detail).toBe("Python 3.12.9: bad 3.12.9 | Python 3.13.1: bad 3.13.1");
    expect(r.fix).toBe("f");
  });

  it("a single failed attempt is reported unchanged, and attempts are capped", async () => {
    expect((await tryInterpreters([cand("3.12.9")], async () => fail("only"))).detail).toBe("only");
    let n = 0;
    await tryInterpreters(["3.11.1", "3.12.1", "3.13.1", "3.14.1", "3.15.1"].map(cand), async () => { n++; return fail("x"); }, 3);
    expect(n).toBe(3);
  });
});
