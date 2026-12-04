/**
 * Choosing the Python for `rag setup`. pymupdf4llm 2.1+ needs 3.11; on older interpreters pip silently installs an
 * empty 2.0 placeholder and reports success — which is exactly what broke the macOS and Windows CI runners.
 */
import { describe, it, expect } from "vitest";
import { MIN_PYTHON, findPython, pythonOk, systemPythonCommands, type PythonProbe } from "../src/rag/setup.js";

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
