// The field registry (plan R3-01, TEST-04b). For the audiobook config every
// derived list must equal the literal list it replaced; those literals live
// only here now.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { kindConfig } from "../src/kinds/index.js";
import { fieldList, fieldLabels, mappingFieldText, emptyForm, mcpProperties, copyFields } from "../src/kinds/fields.js";
import { BOOK_COLUMNS, cleanFields } from "../src/lib/bookUtils.js";
import { MAPPABLE_FIELDS, EXPORT_COLUMNS, booksToCSV, parseWithMapping } from "../src/lib/csv.js";
import { FILL_FIELDS } from "../src/lib/importBooks.js";
import { TOOLS_BY_NAME } from "../api/_lib/mcp-tools.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const AUDIO = kindConfig("audiobook");

// ---- each derived list equals today's literal ----
const BEFORE = {
  mappable: ["title", "author", "status", "rating", "date_finished", "date_started", "year", "isbn", "asin", "narrator", "duration_minutes", "series_title", "series_position", "notes", "tags", "read_count", "goodreads_rating"],
  export: ["title", "author", "narrator", "genre", "subgenre", "status", "rating", "loved", "year", "duration_minutes", "date_started", "date_finished", "series_title", "series_position", "notes", "recommended_by", "tags", "isbn", "asin", "goodreads_rating", "goodreads_url"],
  fill: ["date_started", "date_finished", "year", "narrator", "duration_minutes", "cover_url", "asin", "isbn", "goodreads_rating", "description"],
  summary: ["id", "title", "author", "narrator", "status", "rating", "loved", "genre", "series_position", "parent_id", "is_series", "queue_position", "duration_minutes"],
  mcp: ["title", "author", "narrator", "genre", "subgenre", "description", "notes", "cover_url", "isbn", "asin", "goodreads_url", "goodreads_rating", "recommended_by", "status", "rating", "loved", "year", "duration_minutes", "progress_percent", "dnf_reason", "series_position", "tags", "source", "date_started", "date_finished", "queue_position"],
  importEnrich: ["narrator", "duration_minutes", "cover_url", "asin", "year", "genre", "subgenre"],
  refresh: ["narrator", "duration_minutes", "year", "cover_url", "asin", "goodreads_rating"],
  catalogMcp: ["author", "narrator", "year", "duration_minutes", "cover_url", "asin", "genre", "subgenre", "goodreads_rating", "description", "source"],
  seriesCopy: ["title", "author", "narrator", "year", "duration_minutes", "cover_url", "asin", "description", "series_position", "genre", "subgenre", "goodreads_rating", "status", "source"],
  shareCopy: ["title", "author", "narrator", "genre", "subgenre", "cover_url", "duration_minutes", "year", "asin", "goodreads_rating", "goodreads_url"],
};
for (const [list, expected] of Object.entries(BEFORE)) {
  test(`audiobook "${list}" list equals the literal it replaced`, () => {
    assert.deepEqual(fieldList(AUDIO, list), expected);
  });
}

test("the modules' exported lists are the registry's", () => {
  assert.deepEqual(MAPPABLE_FIELDS, BEFORE.mappable);
  assert.deepEqual(EXPORT_COLUMNS, BEFORE.export);
  assert.deepEqual(FILL_FIELDS, BEFORE.fill);
});

test("import preview labels equal the literal map they replaced", () => {
  assert.deepEqual(fieldLabels(AUDIO), {
    title: "Title", author: "Author", status: "Status", rating: "Your rating",
    date_finished: "Date finished", date_started: "Date started", year: "Year",
    isbn: "ISBN", asin: "ASIN", narrator: "Narrator", duration_minutes: "Duration",
    series_title: "Series", series_position: "Series #", notes: "Notes/review",
    tags: "Tags", read_count: "Times read", goodreads_rating: "Avg rating",
  });
});

test("the mapping prompt's field text equals the sentence it replaced", () => {
  assert.equal(mappingFieldText(AUDIO),
    "title (required), author, status, rating (0-5 personal rating), date_finished, date_started, year (publication year), isbn, asin, narrator, duration_minutes, series_title, series_position, notes, tags, read_count (total times read), goodreads_rating (community/average rating)");
});

test("the form's empty state equals the literal it replaced, key order included", () => {
  const EMPTY = {
    title: "", author: "", narrator: "", genre: "Science Fiction", subgenre: "",
    status: "wanttoread", rating: null, loved: false, notes: "", year: null,
    duration_minutes: null, cover_url: null, asin: null, isbn: null, description: null,
    date_started: null, date_finished: null, dnf_reason: "", recommended_by: "",
    tags: [], is_series: false,
  };
  assert.deepEqual(Object.entries(emptyForm(AUDIO)), Object.entries(EMPTY));
  const a = emptyForm(AUDIO), b = emptyForm(AUDIO);
  assert.notEqual(a.tags, b.tags, "each form gets its own tags array");
});

// ---- TEST-04b ----
test("MCP schemas match the registry", () => {
  const props = mcpProperties(AUDIO, { STATUSES: ["read", "reading", "wanttoread", "recommended", "dnf"], SOURCES: ["audible", "goodreads", "libby", "storygraph", "other"] });
  const addBooks = TOOLS_BY_NAME.get("add_books").inputSchema.properties.books.items.properties;
  const updateBooks = TOOLS_BY_NAME.get("update_books").inputSchema.properties.updates.items.properties.patch.properties;
  const { series_id: _s, ...addProps } = addBooks;
  assert.deepEqual(addProps, props);
  assert.deepEqual(updateBooks, props);
  // Every MCP-writable property survives cleanFields (it's a real column).
  for (const k of Object.keys(props)) assert.ok(BOOK_COLUMNS.has(k), k);
  // The R0 snapshot of tools/list (test/contract-snapshots.test.js) covers the rest.
});

// ---- the plan's two named checks ----
test("one definition reaches every consumer", () => {
  // A new field on the kind config only, in every list a field can join.
  const field = { key: "spine_colour", type: "text", label: "Spine colour", mapHint: "the colour of the spine",
    in: { mappable: 99, export: 99, fill: 99, form: { at: 99, empty: "" } } };
  const config = { ...AUDIO, fields: [...AUDIO.fields, field] };

  // writable via cleanFields
  assert.equal(cleanFields({ title: "x", spine_colour: "red" }, config).spine_colour, "red");
  // mappable on import, and named in the AI mapping prompt
  assert.ok(fieldList(config, "mappable").includes("spine_colour"));
  assert.match(mappingFieldText(config), /spine_colour \(the colour of the spine\)$/);
  assert.match(config.prompts.mappingSystem(["read"], mappingFieldText(config)), /spine_colour \(the colour of the spine\)/);
  const parsed = parseWithMapping("Title,Spine\nDune,red\n", { mapping: { title: "Title", spine_colour: "Spine" }, statusMap: {} }, config);
  assert.equal(parsed.books[0].spine_colour, "red");
  // exported to CSV
  const csv = booksToCSV([{ title: "Dune", spine_colour: "red", is_series: false }], config);
  assert.match(csv.split("\r\n")[0], /,spine_colour$/);
  assert.match(csv.split("\r\n")[1], /,red$/);
  // merged on re-import
  assert.ok(fieldList(config, "fill").includes("spine_colour"));
  // in the form's empty state
  assert.equal(emptyForm(config).spine_colour, "");
});

function sourceFiles(dir) {
  return readdirSync(dir).flatMap((f) => {
    const p = path.join(dir, f);
    return statSync(p).isDirectory() ? sourceFiles(p) : /\.(js|jsx)$/.test(f) ? [p] : [];
  });
}

test("no other file declares a field list", () => {
  const offenders = [];
  for (const p of [...sourceFiles(path.join(ROOT, "src")), ...sourceFiles(path.join(ROOT, "api"))]) {
    if (p.includes(`${path.sep}src${path.sep}kinds${path.sep}`)) continue;
    const src = readFileSync(p, "utf8");
    // Every array literal (no nested brackets) holding both names.
    for (const m of src.matchAll(/\[[^\[\]]*\]/g)) {
      if (m[0].includes('"duration_minutes"') && m[0].includes('"narrator"')) offenders.push(path.relative(ROOT, p));
    }
  }
  assert.deepEqual(offenders, []);
});

test("copyFields copies in the list's order, with overrides and orNull", () => {
  const out = copyFields(AUDIO, "importEnrich", { narrator: "", duration_minutes: 60, cover_url: "c", asin: "a", year: 2000, genre: "g", subgenre: "s" }, { year: 1999 });
  assert.deepEqual(Object.entries(out), [["narrator", null], ["duration_minutes", 60], ["cover_url", "c"], ["asin", "a"], ["year", 1999], ["genre", "g"], ["subgenre", "s"]]);
});
