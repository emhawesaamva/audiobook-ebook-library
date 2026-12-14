// The AI prompts per kind (parity rows P-54, P-55, P-63, P-81). The audiobook
// prompts are pinned byte for byte by test/invariance.test.js (R0); these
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
  assert.match(sys, /ebook recommendation engine for Sam\. They read ebooks on Kindle and Libby\./);
  assert.match(sys, /real, well-known books available as ebooks/);
  assert.doesNotMatch(sys, LEAK);
  matchSnapshot(DIR, "prompt-recommend-adult", sys);
});

test("P-55 audience guidance", () => {
  for (const age of ["children", "teens"]) {
    const e = audienceInstruction(age, EBOOK), a = audienceInstruction(age, AUDIO);
    assert.ok(e && a && e !== a, age);
    assert.doesNotMatch(e, LEAK, age);
  }
  assert.match(EBOOK.prompts.audience.adult, /adult fiction ebooks only/);
  assert.equal(audienceInstruction("adult", EBOOK), null);
});

test("P-63 auto-recommender queries", () => {
  const args = { isEmpty: false, recGenres: [], lovedAuthors: ["Susanna Clarke"], excludeTitles: ["Piranesi"] };
  const q = autoRecommendQuery(args, EBOOK);
  assert.match(q, /^Find me an ebook similar to books by these loved authors: Susanna Clarke/);
  assert.match(autoRecommendQuery({ ...args, isEmpty: true }, EBOOK), /very highly rated book\./);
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
