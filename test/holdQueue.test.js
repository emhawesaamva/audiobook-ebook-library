import { test } from "node:test";
import assert from "node:assert/strict";
import { holdDaysLeft, holdLikelyReady, readingPace, bridgePicks, holdBudget } from "../src/lib/holdQueue.js";
import { kindConfig } from "../src/kinds/index.js";

const AUDIO = kindConfig("audiobook");
const NOW = new Date("2026-12-27T12:00:00").getTime();
const done = (title, date_finished, duration_minutes) => ({ title, status: "read", date_finished, duration_minutes });
// 1800 minutes finished in the last 90 days: 20 minutes a day.
const READ = [done("A", "2026-12-01", 900), done("B", "2026-11-01", 900), done("Old", "2025-01-01", 6000)];
const held = (title, hold_date, hold_weeks, extra = {}) => ({ title, status: "wanttoread", hold_date, hold_weeks, ...extra });
const want = (title, duration_minutes, libby_state, extra = {}) => ({ title, status: "wanttoread", duration_minutes, libby_state, ...extra });

test("a hold counts down in days from the wait that was typed", () => {
  assert.equal(holdDaysLeft(held("X", "2026-12-20", 2), NOW), 7);
  assert.equal(holdDaysLeft(held("X", "2026-11-01", 2), NOW), 0);
  assert.equal(holdDaysLeft({ title: "No hold" }, NOW), null);
});

test("copies on the shelf mean a hold has likely come through", () => {
  assert.equal(holdLikelyReady(held("X", "2026-12-20", 8, { libby_state: "available" })), true);
  assert.equal(holdLikelyReady(held("X", "2026-12-20", 8, { libby_state: "wait" })), false);
  assert.equal(holdLikelyReady(want("X", 100, "available")), false);
});

test("pace is what was finished over the window, and one book is not a pace", () => {
  const pace = readingPace(READ, AUDIO, NOW);
  assert.equal(pace.perDay, 20);
  assert.deepEqual([pace.books, pace.window], [2, 90]);
  // Nothing recent: fall back to the year.
  const year = readingPace([done("A", "2026-03-01", 3650), done("B", "2026-02-01", 3650)], AUDIO, NOW);
  assert.deepEqual([year.perDay, year.window], [20, 365]);
  assert.equal(readingPace([done("A", "2026-12-01", 900)], AUDIO, NOW), null);
  assert.equal(readingPace([done("A", "2026-12-01", null), done("B", "2026-12-02", 0)], AUDIO, NOW), null);
});

test("bridge picks are available now and finishable before the next hold", () => {
  const books = [
    ...READ,
    held("Soon", "2026-12-20", 3),            // 14 days out
    held("Later", "2026-12-20", 10),
    want("Fits", 240, "available"),           // 12 days at 20 a day
    want("Short", 60, "available"),           // 3 days
    want("Too long", 600, "available"),       // 30 days
    want("Not in", 60, "wait"),
    want("Unknown length", null, "available"),
    { title: "Saga", is_series: true, books: [want("Volume", 100, "available")] },
  ];
  const out = bridgePicks(books, AUDIO, NOW);
  assert.equal(out.horizon, 14);
  assert.equal(out.next.title, "Soon");
  assert.deepEqual(out.picks.map((p) => [p.book.title, p.days]), [["Fits", 12], ["Volume", 5], ["Short", 3]]);
});

test("no pending hold, or no pace, gives no bridge picks", () => {
  assert.deepEqual(bridgePicks([...READ, want("Fits", 240, "available")], AUDIO, NOW).picks, []);
  const noPace = bridgePicks([held("Soon", "2026-12-20", 3), want("Fits", 240, "available")], AUDIO, NOW);
  assert.equal(noPace.pace, null);
  assert.equal(noPace.horizon, 14);
  assert.deepEqual(noPace.picks, []);
  // A hold that has likely come through is not something to wait for.
  const ready = bridgePicks([...READ, held("Soon", "2026-12-20", 3, { libby_state: "available" }), want("Fits", 240, "available")], AUDIO, NOW);
  assert.equal(ready.next, null);
});

test("hold slots: used, left, and the longest queues first", () => {
  const books = [
    held("H1", "2026-12-20", 3), held("H2", "2026-12-20", 3),
    want("Long", 100, "wait", { libby_wait_days: 90 }),
    want("Short", 100, "wait", { libby_wait_days: 7 }),
    want("Mid", 100, "wait", { libby_wait_days: 30 }),
    want("Unknown", 100, "wait"),
    want("On shelf", 100, "available"),
  ];
  const open = holdBudget(books, null);
  assert.deepEqual([open.used, open.limit, open.left], [2, null, null]);
  assert.deepEqual(open.worth.map((b) => b.title), ["Long", "Mid", "Short"]);
  const tight = holdBudget(books, 3);
  assert.deepEqual([tight.limit, tight.left], [3, 1]);
  assert.deepEqual(tight.worth.map((b) => b.title), ["Long"]);
  assert.deepEqual(holdBudget(books, 2).worth, []);
  assert.equal(holdBudget(books, "abc").limit, null);
});
