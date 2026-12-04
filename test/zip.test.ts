import { describe, expect, it } from "vitest";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { inflateRawSync } from "node:zlib";
// @ts-expect-error plain JS build helper (no types)
import { crc32, createZip, zipDirectory } from "../scripts/lib/zip.js";

/** Independent reader: walks the central directory like any unzip tool would. */
function readZip(buf: Buffer): Record<string, Buffer> {
  const eocd = buf.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  expect(eocd).toBeGreaterThan(-1);
  const count = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  const out: Record<string, Buffer> = {};
  for (let i = 0; i < count; i++) {
    expect(buf.readUInt32LE(p)).toBe(0x02014b50);
    const method = buf.readUInt16LE(p + 10), crc = buf.readUInt32LE(p + 16), csize = buf.readUInt32LE(p + 20), usize = buf.readUInt32LE(p + 24);
    const nlen = buf.readUInt16LE(p + 28), xlen = buf.readUInt16LE(p + 30), clen = buf.readUInt16LE(p + 32), lho = buf.readUInt32LE(p + 42);
    const name = buf.subarray(p + 46, p + 46 + nlen).toString("utf8");
    const dataAt = lho + 30 + buf.readUInt16LE(lho + 26) + buf.readUInt16LE(lho + 28);
    expect(method).toBe(8);
    const data = inflateRawSync(buf.subarray(dataAt, dataAt + csize));
    expect(data.length).toBe(usize);
    expect(crc32(data)).toBe(crc);
    out[name] = data;
    p += 46 + nlen + xlen + clen;
  }
  return out;
}

describe("zip writer (used to pack the .xpi on every OS)", () => {
  it("computes the standard CRC-32", () => {
    expect(crc32(Buffer.from("123456789"))).toBe(0xcbf43926);
    expect(crc32(Buffer.alloc(0))).toBe(0);
  });

  it("round-trips entries through an independent reader", () => {
    const zip = createZip([
      { name: "b.txt", data: Buffer.from("second ".repeat(500)) },
      { name: "a/é.json", data: Buffer.from('{"ok":true}') },
      { name: "empty", data: Buffer.alloc(0) },
    ]);
    const files = readZip(zip);
    expect(Object.keys(files)).toEqual(["a/é.json", "b.txt", "empty"]); // sorted, UTF-8 names intact
    expect(files["b.txt"].toString()).toBe("second ".repeat(500));
    expect(files["empty"].length).toBe(0);
  });

  it("is reproducible and skips hidden files; subfolders keep forward slashes", () => {
    const dir = mkdtempSync(join(tmpdir(), "zp-zip-"));
    try {
      mkdirSync(join(dir, "sub"));
      writeFileSync(join(dir, "root.js"), "1");
      writeFileSync(join(dir, "sub", "inner.css"), "2");
      writeFileSync(join(dir, ".DS_Store"), "junk");
      const one = zipDirectory(dir), two = zipDirectory(dir);
      expect(one.equals(two)).toBe(true);
      expect(Object.keys(readZip(one))).toEqual(["root.js", "sub/inner.css"]);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
});

describe("addon package is consistent with the release", () => {
  const root = join(__dirname, "..");
  const json = (f: string) => JSON.parse(readFileSync(join(root, f), "utf8"));
  const pkg = json("package.json"), manifest = json("addon/manifest.json"), updates = json("addon/update.json");
  const zotero = manifest.applications.zotero;
  const entry = updates.addons[zotero.id].updates.at(-1);

  it("manifest, update.json and package.json agree on the version", () => {
    expect(manifest.version).toBe(pkg.version);
    expect(entry.version).toBe(pkg.version);
    expect(entry.update_link).toContain(`/v${pkg.version}/zotero-pair.xpi`);
  });

  it("update.json offers the same Zotero range as the manifest", () => {
    expect(entry.applications.zotero.strict_min_version).toBe(zotero.strict_min_version);
    expect(entry.applications.zotero.strict_max_version).toBe(zotero.strict_max_version);
  });

  it("the addon directory holds exactly what the xpi needs at its root", () => {
    const names = Object.keys(readZip(zipDirectory(join(root, "addon"))));
    expect(names).toEqual(expect.arrayContaining(["bootstrap.js", "manifest.json", "zotero-pair.js"]));
    expect(names.every((n) => !n.includes("/") && !n.startsWith("."))).toBe(true);
  });
});
