// Stats per kind (parity rows P-67, P-70, P-72).
import test from "node:test";
import assert from "node:assert/strict";
import { computeStats } from "../src/lib/stats.js";
import { kindConfig } from "../src/kinds/index.js";

const EBOOK = kindConfig("ebook"), AUDIO = kindConfig("audiobook");
const Y = 2026;
const shelf = [
  { title: "Dune", author: "Frank Herbert", status: "read", rating: 5, goodreads_rating: 3.8, page_count: 688, duration_minutes: 1260, date_finished: `${Y}-01-02` },
  { title: "Piranesi", author: "Susanna Clarke", status: "read", rating: 4, goodreads_rating: 4.2, page_count: 272, duration_minutes: 500, date_finished: `${Y}-02-02`, reread_count: 1 },
  { title: "Old", author: "Frank Herbert", status: "read", rating: 2, goodreads_rating: 3.9, page_count: 300, duration_minutes: 600 },
  { title: "Quit", author: "X", status: "dnf", page_count: 400 },
];

test("P-67 computeStats(ebook)", () => {
  const e = computeStats(shelf, Y, EBOOK);
  assert.equal(e.finishedThisYear, 2);
  assert.equal(e.effortYear, 960);            // pages read this year
  assert.equal(e.effortEver, 1260);
  assert.equal("minutesEver" in e, false);    // the minutes names are audiobook-only
  assert.equal(EBOOK.effort.totalValue(e.effortYear), "960");
  assert.equal(EBOOK.effort.totalShort(e.effortEver), "1,260 pages");
  const a = computeStats(shelf, Y, AUDIO);
  assert.equal(a.minutesYear, 1760);
  assert.equal(AUDIO.effort.totalValue(a.minutesYear), "29h");
});

test("P-70 superlatives", () => {
  const e = computeStats(shelf, Y, EBOOK);
  assert.equal(e.longest.title, "Dune");
  assert.equal(EBOOK.effort.short(e.longest), "688 pages");
  assert.equal(e.dnf, 1);
  assert.equal(e.rereads, 1);
  assert.equal(EBOOK.strings["stats.longest"], "Longest read: <strong>{title}</strong> ({length})");
  assert.equal(EBOOK.strings["stats.rereads"], "Re-reads: <strong>{n}</strong>");
  assert.match(EBOOK.strings["stats.noLengths"], /^Add page counts to books/);
});

test("P-72 hidden gems and contrarian takes", () => {
  // Relative thresholds are the same for both kinds, so the same shelf gives
  // the same gems and contrarians.
  const e = computeStats(shelf, Y, EBOOK), a = computeStats(shelf, Y, AUDIO);
  assert.deepEqual(e.gems.map((b) => b.title), ["Dune"]);
  assert.deepEqual(e.gems, a.gems);
  assert.deepEqual(e.contrarians, a.contrarians);
});
