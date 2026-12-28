// The Recommend tab's no-model shelves (src/lib/shelves.js).
import test from "node:test";
import assert from "node:assert/strict";
import { nextInSeries, shelfCreators, shelfPicks, ageOk, SHELF_CREATORS } from "../src/lib/shelves.js";
import { makeExcluder } from "../src/lib/recommend.js";
import { kindConfig } from "../src/kinds/index.js";

const AUDIO = kindConfig("audiobook"), EBOOK = kindConfig("ebook");
const series = (title, statuses) => ({ title, is_series: true, books: statuses.map((status, i) => ({ title: `${title} ${i + 1}`, status, series_position: i + 1 })) });

test("next in series: the first unread volume of each started series", () => {
  const books = [
    series("Started", ["read", "wanttoread", "wanttoread"]),
    series("Skipped One", ["read", "dnf", "recommended"]),
    series("Listening Now", ["read", "reading", "wanttoread"]),
    series("Unstarted", ["wanttoread", "wanttoread"]),
    series("Finished", ["read", "read"]),
    { title: "A Standalone", status: "read" },
  ];
  assert.deepEqual(nextInSeries(books).map((n) => [n.series, n.book.title]), [["Started", "Started 2"], ["Skipped One", "Skipped One 3"]]);
});

test("shelves go to the authors and narrators behind the most well-rated books", () => {
  const b = (author, narrator, rating, extra = {}) => ({ title: `${author}-${rating}-${Math.random()}`, author, narrator, rating, status: "read", ...extra });
  const books = [
    b("Andy Weir", "Ray Porter", 5), b("Andy Weir", "Rosario Dawson", 4), b("Andy Weir", "Ray Porter", 4.5),
    b("Martha Wells", "Kevin R. Free", 4), b("Martha Wells", "Kevin R. Free", 5),
    b("Susanna Clarke", "Chiwetel Ejiofor", 3, { loved: true }),
    b("Low Rated", "Ray Porter", 2), b("N. K. Jemisin, Co Author", "Robin Miles, Ray Porter", 4),
    { title: "S", is_series: true, books: [b("Ann Leckie", "Adjoa Andoh", 4)] },
  ];
  const { authors, narrators } = shelfCreators(books, AUDIO);
  assert.deepEqual(authors, ["Andy Weir", "Martha Wells", "Susanna Clarke"]);
  assert.equal(authors.length, SHELF_CREATORS);
  // Ray Porter: three well-rated books (the 2★ one doesn't count). One book is not a pattern.
  assert.deepEqual(narrators, ["Ray Porter", "Kevin R. Free"]);
  // Ebooks have no narrators to browse by.
  assert.deepEqual(shelfCreators(books, EBOOK).narrators, []);
  assert.deepEqual(shelfCreators([], AUDIO), { authors: [], narrators: [] });
});

test("a shelf shows what the catalogue lists, minus anything owned or turned down", () => {
  const excluded = makeExcluder({ owned: [{ title: "Project Hail Mary", asin: "B0PHM" }], rejected: ["Artemis"] });
  const results = [
    { title: "Project Hail Mary: A Novel", asin: "B0OTHER" }, { title: "The Martian", asin: "B0MARS" },
    { title: "Artemis", asin: "B0ART" }, { title: "Randomize", asin: "B0RND" }, { title: null },
    { title: "Cheshire Crossing", asin: "B0CC" },
  ];
  assert.deepEqual(shelfPicks(results, excluded, 2).map((r) => r.title), ["The Martian", "Randomize"]);
  assert.deepEqual(shelfPicks(undefined, excluded), []);
});

import { shelfGenres } from "../src/lib/shelves.js";
import { kindConfig as kc } from "../src/kinds/index.js";

test("genre shelves: the genres behind the most enjoyed books, two books at least, audiobooks only", () => {
  const books = [
    { title: "A", genre: "Science Fiction", rating: 5 }, { title: "B", genre: "Science Fiction", loved: true },
    { title: "C", genre: "Science Fiction", rating: 4 }, { title: "D", genre: "Mystery", rating: 4 },
    { title: "E", genre: "Mystery", rating: 5 }, { title: "F", genre: "Horror", rating: 5 },
    { title: "G", genre: "Fantasy", rating: 2 }, { title: "H", genre: "Fantasy", rating: 1 },
    { title: "I", rating: 5 }, { title: "J", rating: 5 },
  ];
  assert.deepEqual(shelfGenres(books, kc("audiobook")), ["Science Fiction", "Mystery"]);
  assert.deepEqual(shelfGenres(books, kc("ebook")), []);
});

test("a child's or teen's shelf holds only books shelved for that age", () => {
  const listed = [{ title: "Kids", audience: "children" }, { title: "Teen", audience: "teens" }, { title: "General", audience: null }, { title: "Unsaid" }];
  const titles = (age) => shelfPicks(listed, () => false, 10, age).map((b) => b.title);
  assert.deepEqual(titles("children"), ["Kids"]);
  assert.deepEqual(titles("teens"), ["Kids", "Teen"]);
  assert.deepEqual(titles("adult"), ["Kids", "Teen", "General", "Unsaid"]);
  assert.equal(ageOk(undefined, undefined), true);
});
