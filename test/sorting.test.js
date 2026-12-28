// Sort orders and section headings (plan R3-03, P-17).
import test from "node:test";
import assert from "node:assert/strict";
import { sortGroupLabel, compareEntries, crowdRating } from "../src/lib/sorting.js";
import { kindConfig } from "../src/kinds/index.js";

const AUDIO = kindConfig("audiobook");

test("P-17 sortGroupLabel", () => {
  // Every heading as App.jsx produced it before the move.
  assert.equal(sortGroupLabel("status", {}), null);
  assert.equal(sortGroupLabel("rating", {}), null);
  assert.equal(sortGroupLabel("crowd", { goodreads_rating: 4.26 }), "Crowd: 4.5");
  assert.equal(sortGroupLabel("crowd", { goodreads_rating: 4.1 }), "Crowd: 4");
  assert.equal(sortGroupLabel("crowd", {}), "Crowd: unrated");
  assert.equal(sortGroupLabel("crowd", { books: [{ goodreads_rating: 3.9 }, { goodreads_rating: 4.6 }] }), "Crowd: 4.5");
  assert.equal(sortGroupLabel("title", { title: " the hobbit" }), "Title: T");
  assert.equal(sortGroupLabel("title", { title: "1984" }), "Title: #");
  assert.equal(sortGroupLabel("author", { author: "le Guin" }), "Author: L");
  assert.equal(sortGroupLabel("recent", {}), "Added: unknown");
  const expected = new Date("2026-03-04T12:00:00Z").toLocaleDateString(undefined, { month: "long", year: "numeric" });
  assert.equal(sortGroupLabel("recent", { created_at: "2026-03-04T12:00:00Z" }), `Added: ${expected}`);
  const len = (m) => sortGroupLabel("duration", { duration_minutes: m }, AUDIO);
  assert.equal(sortGroupLabel("duration", { is_series: true }), "Length: series");
  assert.equal(len(null), "Length: unknown");
  assert.equal(len(299), "Length: under 5h");
  assert.equal(len(300), "Length: 5–10h");
  assert.equal(len(600), "Length: 10–15h");
  assert.equal(len(900), "Length: 15–20h");
  assert.equal(len(1200), "Length: 20h+");
});

test("headings are monotonic with their comparators, so none repeats", () => {
  const books = [120, 1300, null, 610, 280, 905, 330].map((m, i) => ({ id: i, title: `B${i}`, duration_minutes: m, status: "read" }));
  const sorted = [...books].sort(compareEntries("duration", AUDIO));
  const labels = sorted.map((b) => sortGroupLabel("duration", b, AUDIO));
  const runs = labels.filter((l, i) => i === 0 || l !== labels[i - 1]);
  assert.equal(new Set(runs).size, runs.length, labels.join(" | "));
  assert.deepEqual(sorted.map((b) => b.duration_minutes), [1300, 905, 610, 330, 280, 120, null]);
});

test("the status sort orders recommended, want, reading, read, dnf, then by rating", () => {
  const books = [
    { title: "d", status: "dnf" }, { title: "r", status: "read", rating: 3 }, { title: "r5", status: "read", rating: 5 },
    { title: "w", status: "wanttoread" }, { title: "now", status: "reading" }, { title: "rec", status: "recommended" },
  ];
  assert.deepEqual([...books].sort(compareEntries("status")).map((b) => b.title), ["rec", "w", "now", "r5", "r", "d"]);
});

test("crowdRating takes a series' best volume", () => {
  assert.equal(crowdRating({ goodreads_rating: "3.2", books: [{ goodreads_rating: 4.4 }] }), 4.4);
  assert.equal(crowdRating({}), 0);
});

test("grid views label the status and rating sorts, so each group starts a row", () => {
  const every = { every: true, statusLabel: (s) => ({ read: "Listened", wanttoread: "Want to Listen" })[s] };
  assert.equal(sortGroupLabel("rating", { rating: 5 }, undefined, every), "5 stars");
  assert.equal(sortGroupLabel("rating", { rating: 4.5 }, undefined, every), "4.5 stars");
  assert.equal(sortGroupLabel("rating", { rating: 1 }, undefined, every), "1 star");
  assert.equal(sortGroupLabel("rating", { status: "read" }, undefined, every), "Not rated");
  assert.equal(sortGroupLabel("status", { status: "wanttoread" }, undefined, every), "Want to Listen");
  // A series takes its status from its volumes, as its card does.
  assert.equal(sortGroupLabel("status", { is_series: true, books: [{ status: "read" }] }, undefined, every), "Listened");
  // Headings follow the sort: no label repeats once books are in rating order.
  const books = [{ rating: 4 }, { rating: 5 }, { rating: 4.5 }, {}, { rating: 4 }].sort(compareEntries("rating"));
  const labels = books.map((b) => sortGroupLabel("rating", b, undefined, every));
  assert.deepEqual(labels.filter((l, i) => l !== labels[i - 1]), ["5 stars", "4.5 stars", "4 stars", "Not rated"]);
});
