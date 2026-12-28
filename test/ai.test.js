// The AI prompts per kind (parity rows P-54, P-55, P-63, P-81). The audiobook
// prompts are snapshotted by test/contract-snapshots.test.js; these
// snapshot the ebook ones and check what each must and mustn't say.
import test from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { fetchRecommendations, autoRecommendQuery, inferImportMapping, repairImportRows } from "../src/lib/ai.js";
import { audienceInstruction } from "../src/lib/bookUtils.js";
import { kindConfig } from "../src/kinds/index.js";
import { matchSnapshot } from "./helpers/snapshot.js";

const EBOOK = kindConfig("ebook"), AUDIO = kindConfig("audiobook");
const DIR = fileURLToPath(new URL("./fixtures/ebook/", import.meta.url));
const LEAK = /\b(listen\w*|audiobooks?|narrat\w*|audible|AudioLib|hours?|runtime)\b/i;

function capture() {
  const calls = [];
  globalThis.fetch = async (url, init = {}) => {
    calls.push(JSON.parse(init.body));
    const body = JSON.stringify({ content: [{ type: "text", text: '{"recommendations":[],"mapping":{"title":"Title"},"rows":[]}' }] });
    return { ok: true, status: 200, headers: new Map(), text: async () => body, json: async () => JSON.parse(body) };
  };
  return calls;
}
const LIBRARY = [
  { title: "Piranesi", author: "Susanna Clarke", status: "read", rating: 5, loved: true, genre: "Fantasy" },
  { title: "The Martian", author: "Andy Weir", status: "reading" },
];

test("P-54 recommender prompt", async () => {
  const calls = capture();
  await fetchRecommendations({ books: LIBRARY, profileName: "Sam", ageGroup: "adult", query: "Something like Piranesi", config: EBOOK });
  const sys = calls[0].system;
  assert.match(sys, /ebook recommendation engine\. Recommend for the reader described below, who reads ebooks on Kindle and Libby\./);
  assert.match(sys, /=== Reader profile: "Sam" \(adult library/);
  assert.match(sys, /name only real books that exist as ebooks/);
  // Every pick is checked against the catalogue, so the prompt no longer has
  // to keep to famous books to stay accurate.
  assert.doesNotMatch(sys, /well-known/);
  assert.doesNotMatch(sys, LEAK);
  matchSnapshot(DIR, "prompt-recommend-adult", sys);
});

test("P-55 audience guidance", () => {
  for (const age of ["children", "teens"]) {
    const e = audienceInstruction(age, EBOOK), a = audienceInstruction(age, AUDIO);
    assert.ok(e && a && e !== a, age);
    assert.doesNotMatch(e, LEAK, age);
  }
  // Adults get nonfiction too; the rule only keeps children's books out.
  assert.match(EBOOK.prompts.audience.adult, /ebooks written for adults, fiction or nonfiction/);
  assert.equal(audienceInstruction("adult", EBOOK), null);
});

test("P-63 auto-recommender queries", () => {
  const args = { isEmpty: false, recGenres: [], excludeTitles: ["Piranesi"] };
  const q = autoRecommendQuery(args, EBOOK);
  // The profile is in the system prompt; the request only says "what fits".
  assert.match(q, /^No particular request: recommend the ebooks this reader is most likely to love next/);
  assert.match(autoRecommendQuery({ ...args, isEmpty: true }, EBOOK), /very highly rated books\./);
  assert.doesNotMatch(q + autoRecommendQuery({ ...args, isEmpty: true }, EBOOK), LEAK);
  matchSnapshot(DIR, "auto-recommend-query", q);
});

test("P-81 mapping and repair prompts", async () => {
  const calls = capture();
  await inferImportMapping({ header: ["Title", "Pages"], sampleRows: [["Dune", "688"]] }, EBOOK);
  const mapping = calls[0].system;
  assert.match(mapping, /page_count \(number of pages\)/);
  assert.doesNotMatch(mapping, /narrator|duration_minutes/);
  matchSnapshot(DIR, "prompt-import-mapping", mapping);
  await repairImportRows([{ title: "x", rating: 9 }], [{ index: 0, book: { title: "x", rating: 9 }, reasons: ["rating out of range"] }], EBOOK);
  assert.ok(calls[1].system.includes("You fix malformed book records"));
});

test("a recommendation cut off at max_tokens says so, and asks for room to think", async () => {
  const calls = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (_url, init) => {
    calls.push(JSON.parse(init.body));
    const body = JSON.stringify({ stop_reason: "max_tokens", content: [{ type: "text", text: '{"headline":"x","recommendations":[{"title":"A"' }] });
    return { ok: true, status: 200, headers: new Map(), text: async () => body, json: async () => JSON.parse(body) };
  };
  try {
    await assert.rejects(
      fetchRecommendations({ books: LIBRARY, profileName: "Sam", ageGroup: "adult", query: "anything" }),
      /cut off at max_tokens/,
    );
    // The model's reasoning is charged against max_tokens: 4000 was not enough.
    assert.ok(calls[0].max_tokens >= 16000);
  } finally { globalThis.fetch = realFetch; }
});
