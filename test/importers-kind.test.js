// Importers take the library's kind (plan R4-03). The audiobook config keeps
// today's behaviour; a stand-in ebook config (the real one arrives in R6)
// proves each setting is read.
import test from "node:test";
import assert from "node:assert/strict";
import { kindConfig } from "../src/kinds/index.js";
import { parseGoodreadsCSV, parseLibbyJSON } from "../src/lib/csv.js";
import { parseImportFile } from "../src/lib/importPipeline.js";
import { mergeBook } from "../src/lib/importBooks.js";

const AUDIO = kindConfig("audiobook");
const EBOOK = {
  ...AUDIO,
  kind: "ebook",
  fields: [{ key: "page_count", type: "integer", label: "Pages", in: { fill: 11 } }],
  libby: { ...AUDIO.libby, timelineFormat: "ebook", csvNeedsReview: true },
  import: { refuseFormats: ["audible", "audible-csv"], refuseMessage: "This looks like an Audible library export. StoryLib holds ebooks — import audiobooks into AudioLib at audiolib.io." },
};

const GOODREADS = [
  "Title,Author,My Rating,Exclusive Shelf,Number of Pages,Date Read",
  "Dune,Frank Herbert,5,read,688,2026/01/02",
].join("\n");

test("Goodreads page counts are read only for a kind that stores them", () => {
  assert.equal("page_count" in parseGoodreadsCSV(GOODREADS).books[0], false, "audiobook rows unchanged");
  assert.equal(parseGoodreadsCSV(GOODREADS, EBOOK).books[0].page_count, 688);
});

const LIBBY_JSON = JSON.stringify({ timeline: [
  { title: { text: "An Ebook" }, author: "A", activity: "Borrowed", timestamp: 1700000000000, cover: { format: "ebook" } },
  { title: { text: "An Audiobook" }, author: "B", activity: "Borrowed", timestamp: 1700000000000, cover: { format: "audiobook" } },
] });

test("Libby JSON keeps the kind's format and skips the rest", () => {
  const audio = parseLibbyJSON(LIBBY_JSON);
  assert.deepEqual(audio.books.map((b) => b.title), ["An Audiobook"]);
  assert.match(audio.note, /1 non-audiobook entries skipped/);
  const ebook = parseLibbyJSON(LIBBY_JSON, EBOOK);
  assert.deepEqual(ebook.books.map((b) => b.title), ["An Ebook"]);
});

const LIBBY_CSV = "cover,title,author,publisher,isbn,timestamp,activity,details,library\n,Dune,Frank Herbert,,,January 2 2026 10:00,Borrowed,,LAPL\n";

test("a Libby CSV goes through review only for a kind that can't tell its loans apart", async () => {
  const audio = await parseImportFile(LIBBY_CSV, "libby.csv");
  assert.equal(audio.format, "libby");
  assert.equal(audio.needsReview, false);
  assert.equal(audio.aiUsed, false);
  const ebook = await parseImportFile(LIBBY_CSV, "libby.csv", EBOOK);
  assert.equal(ebook.needsReview, true);
});

const AUDIBLE_CSV = "Title,Authors,Narrators,Length\nDune,Frank Herbert,Scott Brick,21 hrs\n";

test("an Audible export is refused under a kind that refuses it, with its message", async () => {
  const audio = await parseImportFile(AUDIBLE_CSV, "library.csv");
  assert.equal(audio.format, "audible-csv");
  assert.equal(audio.refused, undefined);
  assert.ok(audio.books.length >= 1, "AudioLib still imports it");
  const ebook = await parseImportFile(AUDIBLE_CSV, "library.csv", EBOOK);
  assert.equal(ebook.refused, true);
  assert.deepEqual(ebook.books, []);
  assert.match(ebook.errors[0], /StoryLib holds ebooks/);
});

test("re-import fills the kind's own fields", () => {
  const { patch } = mergeBook({ title: "Dune", status: "read" }, { title: "Dune", status: "read", page_count: 688 }, EBOOK);
  assert.equal(patch.page_count, 688);
  const audio = mergeBook({ title: "Dune", status: "read" }, { title: "Dune", status: "read", page_count: 688 });
  assert.equal("page_count" in audio.patch, false);
});

test("the audiobook config's import settings are today's behaviour", () => {
  assert.equal(AUDIO.libby.timelineFormat, "audiobook");
  assert.equal(AUDIO.libby.csvNeedsReview, false);
  assert.deepEqual(AUDIO.import.refuseFormats, []);
  assert.deepEqual(AUDIO.metadata, { source: "audible", refreshPaceMs: 180, importPaceMs: 0, refreshExtra: [] });
});
