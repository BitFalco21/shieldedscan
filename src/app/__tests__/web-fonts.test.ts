import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { brotliDecompressSync } from "node:zlib";
import { describe, expect, it } from "vitest";

/**
 * The webfonts are cut from fuller faces (`brand/subset-web-fonts.py`), so a character the site prints
 * can be missing from the file every page downloads. Read from the files themselves.
 */
const ROOT = process.cwd();
const WEIGHTS = ["Regular", "Bold", "ExtraBold"] as const;

/** Codepoints a woff2 file maps: its table directory, then the format 4 and 12 `cmap` subtables. */
function codepoints(path: string): Set<number> {
  const file = readFileSync(join(ROOT, path));
  let at = 48;
  const base128 = (): number => {
    let value = 0;
    for (;;) {
      const byte = file[at++]!;
      value = value * 128 + (byte & 0x7f);
      if ((byte & 0x80) === 0) return value;
    }
  };
  let cmapAt = -1;
  let offset = 0;
  for (let table = 0; table < file.readUInt16BE(12); table += 1) {
    const flags = file[at++]!;
    const index = flags & 0x3f;
    if (index === 0x3f) at += 4;
    const version = flags >> 6;
    let length = base128();
    // glyf (10) and loca (11) are stored transformed unless marked 3; any other table when not 0.
    if (index === 10 || index === 11 ? version !== 3 : version !== 0) length = base128();
    if (index === 0) cmapAt = offset;
    offset += length;
  }
  const tables = brotliDecompressSync(file.subarray(at, at + file.readUInt32BE(20)));
  const cmap = tables.subarray(cmapAt);
  const found = new Set<number>();
  for (let i = 0; i < cmap.readUInt16BE(2); i += 1) {
    const sub = cmap.subarray(cmap.readUInt32BE(4 + i * 8 + 4));
    if (sub.readUInt16BE(0) === 12) {
      for (let g = 0; g < sub.readUInt32BE(12); g += 1) {
        const [from, to] = [sub.readUInt32BE(16 + g * 12), sub.readUInt32BE(20 + g * 12)];
        for (let c = from; c <= to; c += 1) found.add(c);
      }
    } else if (sub.readUInt16BE(0) === 4) {
      const size = sub.readUInt16BE(6);
      for (let s = 0; s < size; s += 2) {
        const [from, to] = [sub.readUInt16BE(16 + size + s), sub.readUInt16BE(14 + s)];
        for (let c = from; c <= to && c !== 0xffff; c += 1) found.add(c);
      }
    }
  }
  return found;
}

const everyPage = (weight: string) => codepoints(`public/fonts/JetBrainsMono-${weight}.woff2`);
const more = (weight: string) => codepoints(`public/fonts/JetBrainsMono-${weight}-more.woff2`);
const full = (weight: string) => codepoints(`brand/fonts/JetBrainsMono-${weight}.woff2`);

/** Every character in the site's own source: copy, fixtures, content and stylesheets. */
function sourceCharacters(): Set<number> {
  const found = new Set<number>();
  for (const name of readdirSync(join(ROOT, "src"), { recursive: true, encoding: "utf8" })) {
    if (!/\.(?:tsx?|css|json)$/.test(name) || /__tests__|\.generated\./.test(name)) continue;
    for (const char of readFileSync(join(ROOT, "src", name), "utf8")) {
      const c = char.codePointAt(0)!;
      if (c >= 0x20) found.add(c);
    }
  }
  return found;
}

describe("the site's webfonts", () => {
  it.each(WEIGHTS)("%s: the file every page downloads draws every character we write", (weight) => {
    const drawn = everyPage(weight);
    const known = full(weight);
    const missing = [...sourceCharacters()].filter((c) => known.has(c) && !drawn.has(c));
    expect(missing.map((c) => String.fromCodePoint(c))).toEqual([]);
  });

  it.each(WEIGHTS)("%s: no character of the full face was dropped", (weight) => {
    const kept = new Set([...everyPage(weight), ...more(weight)]);
    expect(kept.size).toBeGreaterThan(1300);
    expect([...full(weight)].filter((c) => c >= 0x20 && !kept.has(c))).toEqual([]);
  });

  it("declares exactly the second file's characters as its unicode-range", () => {
    const layout = readFileSync(join(ROOT, "src/app/layout.tsx"), "utf8");
    const value = /prop: "unicode-range",\s*value:\s*"([^"]+)"/.exec(layout)?.[1] ?? "";
    const declared = new Set<number>();
    for (const range of value.split(", ")) {
      const [from = "", to = from] = range.replace("U+", "").split("-");
      for (let c = parseInt(from, 16); c <= parseInt(to, 16); c += 1) declared.add(c);
    }
    const inFiles = new Set(WEIGHTS.flatMap((weight) => [...more(weight)]));
    expect([...declared].sort((a, b) => a - b)).toEqual([...inFiles].sort((a, b) => a - b));
  });

  it("keeps the first download small", () => {
    const bytes = WEIGHTS.map((w) => statSync(join(ROOT, `public/fonts/JetBrainsMono-${w}.woff2`)));
    expect(bytes.reduce((sum, file) => sum + file.size, 0)).toBeLessThan(150_000);
  });
});
