// The kind config (plan R2, TEST-03 part 1).
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { kindConfig, kindT, KINDS } from "../src/kinds/index.js";
import { audibleSearchUrl, libbySearchUrl, STATUS_LABEL, GENRE_GROUPS, ADULT_AUDIENCE_GUIDANCE, audienceInstruction } from "../src/lib/bookUtils.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const strings = kindConfig("audiobook").strings;

function sourceFiles(dir) {
  return readdirSync(dir).flatMap((f) => {
    const p = path.join(dir, f);
    return statSync(p).isDirectory() ? sourceFiles(p) : /\.(js|jsx)$/.test(f) ? [p] : [];
  });
}
const SOURCES = [...sourceFiles(path.join(ROOT, "src")), ...sourceFiles(path.join(ROOT, "api"))]
  .filter((p) => !p.includes(`${path.sep}kinds${path.sep}audiobook.strings.js`))
  .map((p) => ({ p, src: readFileSync(p, "utf8") }));

// Keys built at run time, by family. Each family's members must all exist.
const DYNAMIC = {
  "status.": ["read", "reading", "wanttoread", "recommended", "dnf"],
  "statusShort.": ["read", "reading", "wanttoread", "recommended", "dnf"],
  "empty.": ["recommended", "loved", "read", "reading", "want", "dnf", "crowd"],
  "landing.feature.": ["mcp", "recommend", "track", "autofill", "stats", "share", "profiles"].flatMap((k) => [`${k}.title`, `${k}.body`]),
  "landing.step.": ["import", "organize", "discover"].flatMap((k) => [`${k}.title`, `${k}.body`]),
};

test("every t()/tRich() key used in src/ and api/ exists (TEST-03 part 1)", () => {
  const missing = [];
  for (const { p, src } of SOURCES) {
    for (const m of src.matchAll(/\b(?:t|tRich|kindT\(\))\(\s*"([^"]+)"/g)) {
      if (!(m[1] in strings)) missing.push(`${path.relative(ROOT, p)}: ${m[1]}`);
    }
  }
  assert.deepEqual(missing, []);
});

test("every dynamic key family is complete", () => {
  for (const [prefix, members] of Object.entries(DYNAMIC)) {
    for (const m of members) assert.ok(`${prefix}${m}` in strings, `${prefix}${m}`);
  }
});

test("every string in the file is used somewhere", () => {
  const used = new Set();
  for (const { src } of SOURCES) for (const m of src.matchAll(/"([a-zA-Z]+\.[a-zA-Z0-9.]+)"/g)) used.add(m[1]);
  for (const [prefix, members] of Object.entries(DYNAMIC)) for (const m of members) used.add(`${prefix}${m}`);
  const unused = Object.keys(strings).filter((k) => !used.has(k));
  assert.deepEqual(unused, []);
});

test("t fills placeholders and leaves unknown ones visible", () => {
  const t = kindT("audiobook");
  assert.equal(t("stats.effortInYear", { year: 2026 }), "Listened in 2026");
  assert.equal(t("stats.effortInYear"), "Listened in {year}");
});

test("kindConfig throws on an unknown kind", () => {
  assert.throws(() => kindConfig("vinyl"), /Unknown kind/);
  assert.deepEqual(Object.keys(KINDS), ["audiobook", "ebook"]);
});

test("the ebook strings have exactly the audiobook keys, none empty (TEST-03 part 2)", () => {
  const audio = kindConfig("audiobook").strings, ebook = kindConfig("ebook").strings;
  assert.deepEqual(Object.keys(ebook).sort(), Object.keys(audio).sort());
  for (const [k, v] of Object.entries(ebook)) assert.ok(typeof v === "string" && v.trim(), `empty: ${k}`);
  // Placeholders match, so the same t() call works for both.
  const holes = (s) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join();
  for (const k of Object.keys(audio)) assert.equal(holes(ebook[k]), holes(audio[k]), `placeholders differ: ${k}`);
});

test("both kinds have the same config shape", () => {
  const shape = (o, path = "") => Object.entries(o).flatMap(([k, v]) =>
    v && typeof v === "object" && !Array.isArray(v) && k !== "strings" && k !== "in" && k !== "schema" && k !== "landingCovers" ? shape(v, `${path}${k}.`) : [`${path}${k}`]);
  const without = (c) => shape({ ...c, fields: [] }).filter((k) => !k.startsWith("fields")).sort();
  assert.deepEqual(without(kindConfig("ebook")), without(kindConfig("audiobook")));
});

test("the audiobook config reproduces today's values", () => {
  assert.equal(STATUS_LABEL.wanttoread, "Want to Listen");
  assert.ok("Young Listeners" in GENRE_GROUPS);
  assert.equal(ADULT_AUDIENCE_GUIDANCE, kindConfig("audiobook").prompts.audience.adult);
  assert.match(audienceInstruction("teens"), /^AUDIENCE: This library belongs to a teenager/);
  assert.equal(audienceInstruction("adult"), null);
  const book = { title: "Project Hail Mary", author: "Andy Weir" };
  assert.equal(audibleSearchUrl(book, "t-20"), "https://www.audible.com/search?keywords=Project+Hail+Mary+Andy+Weir&tag=t-20");
  assert.equal(kindConfig("audiobook").links.store(book, "t-20"), audibleSearchUrl(book, "t-20"));
  assert.equal(libbySearchUrl(book, "lapl"), "https://libbyapp.com/search/lapl/search/scope-auto/audiobooks/query-Project%20Hail%20Mary%20Andy%20Weir/language-en/page-1");
});
