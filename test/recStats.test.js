// The recommender's report (src/lib/recStats.js).
import test from "node:test";
import assert from "node:assert/strict";
import { summariseRecommendations, summariseByVersion } from "../src/lib/recStats.js";

const ev = (outcome, extra = {}) => ({ outcome, verified: true, source: "search", model: "m1", prompt_version: "2026-12-27", books: null, ...extra });

test("an empty record has no percentages to show", () => {
  assert.deepEqual(summariseRecommendations([]), {
    shown: 0, added: 0, addedPct: null, finished: 0, finishedPct: null, rejected: 0, rejectedPct: null,
    unchecked: 0, ratedLater: 0, avgLaterRating: null, lovedLater: 0,
  });
});

test("outcomes are counted as shares of everything shown", () => {
  const rows = [
    ev("shown"), ev("shown"), ev("shown"), ev("shown"), ev("shown", { verified: false }),
    ev("added", { books: { rating: 5, status: "read" } }),
    ev("added", { books: { rating: 3, status: "read" } }),
    ev("added", { books: { rating: null, status: "wanttoread" } }),
    ev("finished", { books: { rating: 4, status: "read" } }),
    ev("rejected"),
  ];
  const s = summariseRecommendations(rows);
  assert.equal(s.shown, 10);
  assert.deepEqual([s.added, s.addedPct], [3, 30]);
  assert.deepEqual([s.finished, s.finishedPct], [1, 10]);
  assert.deepEqual([s.rejected, s.rejectedPct], [1, 10]);
  assert.equal(s.unchecked, 1);
  // Only added picks that were later rated count: 5 and 3. "Already finished"
  // was read before the pick was made, so its rating says nothing new.
  assert.deepEqual([s.ratedLater, s.avgLaterRating, s.lovedLater], [2, 4, 1]);
});

test("an added pick whose book was deleted still counts as added", () => {
  const s = summariseRecommendations([ev("added", { books: null })]);
  assert.deepEqual([s.added, s.ratedLater], [1, 0]);
});

test("one summary per prompt version and model, newest version first", () => {
  const rows = [
    ev("added", { prompt_version: "2026-12-27" }), ev("shown", { prompt_version: "2026-12-27" }),
    ev("rejected", { prompt_version: "2027-01-15" }),
    ev("shown", { prompt_version: "2026-12-27", model: "m2" }),
    ev("shown", { prompt_version: null, model: null }),
  ];
  const out = summariseByVersion(rows);
  assert.deepEqual(out.map((g) => [g.promptVersion, g.model, g.shown]), [
    ["—", "—", 1], ["2027-01-15", "m1", 1], ["2026-12-27", "m1", 2], ["2026-12-27", "m2", 1],
  ]);
  assert.equal(out[2].addedPct, 50);
});
