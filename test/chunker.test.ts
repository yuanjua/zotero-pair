import { describe, it, expect } from "vitest";
import { chunkMarkdown, htmlToText, estimateTokens, MAX_TOKENS } from "../src/rag/chunker.js";

describe("htmlToText", () => {
  it("strips tags and decodes entities", () => {
    const html = "<h1>Title</h1><p>Hello &amp; <b>world</b></p>";
    const text = htmlToText(html);
    expect(text).toContain("Title");
    expect(text).toContain("Hello & world");
    expect(text).not.toContain("<");
  });

  it("converts br to newlines", () => {
    const html = "line1<br/>line2<br>line3";
    expect(htmlToText(html)).toBe("line1\nline2\nline3");
  });

  it("preserves heading levels as markdown markers", () => {
    const html = "<h1>Title</h1><h2>Section</h2><p>Body</p><h3>Sub</h3><p>More</p>";
    const text = htmlToText(html);
    expect(text).toMatch(/^# Title/m);
    expect(text).toMatch(/^## Section/m);
    expect(text).toMatch(/^### Sub/m);
  });

  it("Cornell note HTML → chunker detects headings", () => {
    const html = '<h1>[ZP-Index] Semantic Index</h1><h2>The Core Problem</h2><p><b>↳ Why do SSMs fail?</b></p><p>Because they are time-invariant. Parameters are fixed regardless of content. See Section 3.1 (p.5).</p><p><i>Time-invariance is the bottleneck.</i></p>';
    const text = htmlToText(html);
    const chunks = chunkMarkdown(text);
    const coreChunk = chunks.find(c => c.heading === "The Core Problem");
    expect(coreChunk).toBeDefined();
    expect(coreChunk!.content).toContain("↳ Why do SSMs fail?");
    expect(coreChunk!.pageRef).toBe("5");
  });
});

describe("chunkMarkdown", () => {
  it("splits by headings", () => {
    const intro = "This is the introduction section. ".repeat(5);
    const methods = "This is the methods section text. ".repeat(5);
    const md = `# Introduction\n${intro}\n\n# Methods\n${methods}`;
    const chunks = chunkMarkdown(md);
    expect(chunks.length).toBe(2);
    expect(chunks[0].heading).toBe("Introduction");
    expect(chunks[1].heading).toBe("Methods");
  });

  it("splits long sections by paragraph", () => {
    const lines: string[] = ["# Long Section"];
    for (let i = 0; i < 20; i++) {
      lines.push(`\nParagraph ${i}: ${"word ".repeat(50)}`);
    }
    const chunks = chunkMarkdown(lines.join("\n"));
    expect(chunks.length).toBeGreaterThan(1);
    expect(chunks[0].heading).toBe("Long Section");
  });

  it("merges tiny sections into previous", () => {
    const md = `# First
A decent amount of text here to fill up the section with enough characters to pass the minimum threshold for chunk size.

# Tiny
Hi.`;
    const chunks = chunkMarkdown(md);
    // "Hi." is too small, should be merged into previous
    expect(chunks.length).toBe(1);
    expect(chunks[0].content).toContain("Hi.");
  });

  it("extracts page references", () => {
    const md = `# Results
The results on p.5 show significant improvement in the model performance metrics.`;
    const chunks = chunkMarkdown(md);
    expect(chunks[0].pageRef).toBe("5");
  });

  it("handles text without headings", () => {
    const md = "Plain text paragraph with enough content to pass the minimum character threshold for chunk creation.";
    const chunks = chunkMarkdown(md);
    expect(chunks.length).toBe(1);
    expect(chunks[0].heading).toBeNull();
  });
});

// ── Guarantees: size cap, no content loss, atomic blocks ──

const words = (t: string) => t.split(/\s+/).filter(Boolean);
function expectNoLoss(input: string, chunks: { content: string }[]) {
  const joined = chunks.map((c) => c.content).join("\n");
  const missing = words(input).filter((w) => !joined.includes(w));
  expect(missing.slice(0, 5)).toEqual([]);
}
const unique = (n: number) => Array.from({ length: n }, (_, i) => `w${i}.`).join(" ");

describe("chunkMarkdown — size cap and completeness", () => {
  it("splits one giant paragraph (typical raw PDF page text) instead of emitting a 4k-char chunk", () => {
    const text = unique(1500); // ~9k chars, no blank lines, no headings
    const chunks = chunkMarkdown(text);
    expect(chunks.length).toBeGreaterThan(5);
    for (const c of chunks) expect(estimateTokens(c.content)).toBeLessThanOrEqual(MAX_TOKENS);
    expectNoLoss(text, chunks);
  });

  it("hard-slices unpunctuated, space-free runs", () => {
    const text = "x".repeat(6000);
    const chunks = chunkMarkdown(text);
    for (const c of chunks) expect(estimateTokens(c.content)).toBeLessThanOrEqual(MAX_TOKENS);
    expect(chunks.map((c) => c.content).join("").length).toBe(6000);
  });

  it("budgets CJK by tokens (≈1 token/char), not characters", () => {
    const text = "稀疏自编码器随着计算量的增加而扩展。".repeat(150); // 2,700 CJK chars
    const chunks = chunkMarkdown(text);
    expect(chunks.length).toBeGreaterThan(5);
    for (const c of chunks) {
      expect(estimateTokens(c.content)).toBeLessThanOrEqual(MAX_TOKENS);
      expect(c.content.length).toBeLessThanOrEqual(MAX_TOKENS + 10); // a 1600-char chunk would blow the 512-token window
    }
    expect(chunks.map((c) => c.content).join("")).toBe(text);
  });

  it("keeps a small table whole and repeats the header when splitting a large one", () => {
    const small = "| a | b |\n|---|---|\n| 1 | 2 |\n| 3 | 4 |";
    expect(chunkMarkdown("## T\n\n" + small).map((c) => c.content)).toEqual([small]);

    const rows = Array.from({ length: 120 }, (_, i) => `| row${i} | value ${i} with some text |`);
    const big = ["| name | value |", "|------|-------|", ...rows].join("\n");
    const chunks = chunkMarkdown("## Results\n\n" + big);
    expect(chunks.length).toBeGreaterThan(1);
    for (const c of chunks) {
      expect(c.content.startsWith("| name | value |\n|------|-------|")).toBe(true);
      expect(estimateTokens(c.content)).toBeLessThanOrEqual(MAX_TOKENS);
    }
    const all = chunks.map((c) => c.content).join("\n");
    for (const r of rows) expect(all).toContain(r);
  });

  it("does not cut a fenced code block at its internal blank line", () => {
    const code = "```python\ndef f(x):\n    y = x + 1\n\n    return y\n```";
    const chunks = chunkMarkdown("## Code\n\nSome intro text that explains the snippet below in enough words to matter.\n\n" + code);
    expect(chunks.some((c) => c.content.includes(code))).toBe(true);
  });

  it("never exceeds the cap or drops words on mixed random documents", () => {
    let seed = 7;
    const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
    for (let doc = 0; doc < 25; doc++) {
      const parts: string[] = [];
      for (let i = 0; i < 12; i++) {
        const r = rnd();
        if (r < 0.2) parts.push(`## Section ${doc}-${i}`);
        else if (r < 0.35) parts.push("| h1 | h2 |\n|----|----|\n" + Array.from({ length: Math.floor(rnd() * 80) }, (_, k) => `| c${doc}_${i}_${k} | v |`).join("\n"));
        else if (r < 0.5) parts.push(Array.from({ length: Math.floor(rnd() * 400) }, () => "稀疏").join(" ") + ` k${doc}${i}`);
        else parts.push(Array.from({ length: Math.floor(rnd() * 300) + 1 }, (_, k) => `t${doc}_${i}_${k}${rnd() < 0.1 ? "." : ""}`).join(" "));
      }
      const text = parts.join("\n\n");
      const chunks = chunkMarkdown(text);
      for (const c of chunks) expect(estimateTokens(c.content)).toBeLessThanOrEqual(MAX_TOKENS + 5);
      expectNoLoss(text.replace(/^##? .*$/gm, ""), chunks);
    }
  });
});

describe("htmlToText — table cells and entities", () => {
  it("separates table cells instead of gluing them", () => {
    const t = htmlToText("<table><tr><th>Model</th><th>Params</th></tr><tr><td>GPT-2</td><td>124M</td></tr></table>");
    expect(t).toContain("Model | Params");
    expect(t).toContain("GPT-2 | 124M");
    expect(t).not.toContain("ModelParams");
  });

  it("decodes numeric, hex and named entities without double-decoding", () => {
    expect(htmlToText("<p>a &#8594; b &#x2192; c &rarr; d &mdash; e</p>")).toBe("a → b → c → d — e");
    expect(htmlToText("<p>&amp;lt; stays escaped, x &lt; y</p>")).toBe("&lt; stays escaped, x < y");
  });

  it("renders list items on their own lines", () => {
    expect(htmlToText("<ul><li>one</li><li>two</li></ul>")).toBe("- one\n- two");
  });
});
