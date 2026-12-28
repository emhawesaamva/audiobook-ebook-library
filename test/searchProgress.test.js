import { test } from "node:test";
import assert from "node:assert/strict";
import { thinkingLines, lineAt, thinkingFraction, expectedMs, lastMs, rememberMs, DEFAULT_EXPECTED_MS } from "../src/lib/searchProgress.js";
import { kindConfig } from "../src/kinds/index.js";

const AUDIO = kindConfig("audiobook"), EBOOK = kindConfig("ebook");
const first = () => 0; // always the first of the pool
const LIBRARY = [
  { title: "Piranesi", author: "Susanna Clarke", status: "read", rating: 5, loved: true },
  { title: "Project Hail Mary", author: "Andy Weir", status: "read", rating: 5 },
  { title: "Dune", author: "Frank Herbert", status: "dnf", rating: 2 },
];

test("the waiting lines say what the model was handed, from the reader's own library", () => {
  const lines = thinkingLines({ books: LIBRARY, profileName: "Sam", rejected: ["X", "Y"], config: AUDIO, rng: first });
  assert.equal(lines[0], "Reading your request");
  assert.ok(lines.includes("Going through your 3 audiobooks"));
  assert.ok(lines.includes("Starting from favourites like Piranesi and Project Hail Mary"));
  assert.ok(lines.includes("Keeping Susanna Clarke and Andy Weir in mind"));
  // Rated low and abandoned: one book, named once.
  assert.ok(lines.includes("Steering away from the likes of Dune"));
  assert.ok(lines.includes("Leaving out the 2 you turned down"));
  assert.ok(lines.includes("Skipping the 3 you already have"));
  assert.equal(lines.at(-1), "Writing down why each one fits");
});

test("an empty library claims nothing about taste, and ebooks are called ebooks", () => {
  const lines = thinkingLines({ books: [], profileName: "Sam", config: EBOOK });
  assert.deepEqual(lines, [
    "Reading your request", "Your library is empty, so starting from widely loved ebooks",
    "Weighing the candidates against each other", "Writing down why each one fits",
  ]);
});

test("lines turn over and stop on the last", () => {
  const lines = ["a", "b", "c"];
  assert.equal(lineAt(lines, 0, 1000), "a");
  assert.equal(lineAt(lines, 1500, 1000), "b");
  assert.equal(lineAt(lines, 99000, 1000), "c");
});

test("the estimate rises, slows, and never reaches the end", () => {
  const at = (ms) => thinkingFraction(ms, 30000);
  assert.equal(at(0), 0);
  assert.ok(at(5000) < at(15000) && at(15000) < at(30000) && at(30000) < at(120000));
  assert.ok(at(30000) > 0.8 && at(600000) < 1);
});

test("pace comes from the last search on this device, when there was one", () => {
  const store = new Map();
  const storage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) };
  assert.equal(lastMs(storage), null);
  assert.equal(expectedMs(storage), DEFAULT_EXPECTED_MS);
  rememberMs(41234.6, storage);
  assert.equal(lastMs(storage), 41235);
  assert.equal(expectedMs(storage), 41235);
  rememberMs(5, storage); // nonsense is ignored
  assert.equal(expectedMs(storage), DEFAULT_EXPECTED_MS);
  assert.equal(expectedMs({ getItem() { throw new Error("blocked"); } }), DEFAULT_EXPECTED_MS);
});

import { waitingCovers } from "../src/lib/searchProgress.js";

test("the covers shown while waiting are the reader's own, favourites first", () => {
  const books = [
    { title: "Plain", status: "read", rating: 3, cover_url: "p.jpg" },
    { title: "No Cover", status: "read", rating: 5 },
    { title: "Suggested", status: "recommended", cover_url: "s.jpg" },
    { title: "Loved", status: "read", loved: true, cover_url: "l.jpg" },
    { title: "Saga", is_series: true, books: [{ title: "Volume One", status: "read", rating: 5, cover_url: "v.jpg" }] },
  ];
  const covers = waitingCovers(books, 7, first);
  assert.deepEqual(covers.map((c) => c.title), ["Loved", "Volume One", "Plain"]);
  assert.deepEqual(covers[0], { title: "Loved", cover_url: "l.jpg" });
  assert.equal(waitingCovers(books, 1, first).length, 1);
  assert.deepEqual(waitingCovers([]), []);
});
