// Crowd-rating thresholds come from the kind config (plan R3-05, P-113).
import test from "node:test";
import assert from "node:assert/strict";
import { kindConfig } from "../src/kinds/index.js";
import { computeStats } from "../src/lib/stats.js";

const AUDIO = kindConfig("audiobook");

test("P-113 crowd thresholds", () => {
  // Each is today's literal (BookCard lukewarm, App crowd pick and Crowd
  // filter, PublicProfile Crowd filter; stats.js agree, gems, contrarian;
  // SeriesModal's flat sparkline).
  assert.deepEqual(AUDIO.crowd, {
    absolute: { lukewarm: 3.8, pick: 4, filter: 4.5 },
    relative: { agree: 0.5, gem: 1, contrarian: 0.5, flat: 0.3 },
  });
});

test("computeStats uses the kind's relative thresholds", () => {
  const year = 2026;
  const row = (rating, crowd, author = "A") => ({ status: "read", rating, goodreads_rating: crowd, author, date_finished: `${year}-01-01` });
  const flat = [row(5, 4.4), row(4, 4.6), row(3, 4.1, "B"), row(4.5, 4.4, "B")];
  const base = computeStats(flat, year, AUDIO);
  // Your rating minus the crowd's: 0.6, -0.6, -1.1, 0.1. Only one is within 0.5.
  assert.equal(base.crowd.agreePct, 25);
  // Widening "agree" changes the result, so the threshold is really read.
  const wide = computeStats(flat, year, { ...AUDIO, crowd: { ...AUDIO.crowd, relative: { ...AUDIO.crowd.relative, agree: 2 } } });
  assert.equal(wide.crowd.agreePct, 100);
  const noGems = computeStats(flat, year, { ...AUDIO, crowd: { ...AUDIO.crowd, relative: { ...AUDIO.crowd.relative, gem: 5 } } });
  assert.equal(noGems.gems.length, 0);
});

test("computeStats keeps the minutes aliases for audiobooks, and has effort totals for every kind", () => {
  const flat = [{ status: "read", duration_minutes: 90, date_finished: "2026-02-02" }, { status: "read", duration_minutes: 30 }];
  const s = computeStats(flat, 2026, AUDIO);
  assert.equal(s.effortEver, 120); assert.equal(s.effortYear, 90);
  assert.equal(s.minutesEver, 120); assert.equal(s.minutesYear, 90);
  const pages = { ...AUDIO, fields: AUDIO.fields.filter((f) => f.key !== "narrator"),
    effort: { ...AUDIO.effort, column: "page_count", of: (b) => b.page_count } };
  const p = computeStats([{ status: "read", page_count: 300, narrator: "X" }], 2026, pages);
  assert.equal(p.effortEver, 300);
  assert.equal("minutesEver" in p, false);
  assert.deepEqual(p.topNarrators, [], "no secondary creator, nothing tallied");
});
