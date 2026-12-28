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

// ---- streamed recommendations ----------------------------------------------
import { partialRecommendations, partialHeadline } from "../src/lib/ai.js";

test("complete picks are read out of a partly written answer", () => {
  const text = '{"headline":"Say \\"hi\\"","recommendations":[{"title":"A {brace}","author":"B"},{"title":"C","author":"D"},{"title":"E","auth';
  assert.deepEqual(partialRecommendations(text), [{ title: "A {brace}", author: "B" }, { title: "C", author: "D" }]);
  assert.equal(partialHeadline(text), 'Say "hi"');
  assert.deepEqual(partialRecommendations('{"headline":"x'), []);
  assert.equal(partialHeadline('{"headline":"unfinis'), "");
  // Nothing after the array closes is taken for a pick.
  assert.equal(partialRecommendations('{"recommendations":[{"title":"A","author":"B"}],"note":"{x}"}').length, 1);
});

const sse = (events) => events.map((e) => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`).join("");
function streamFetch(payload, pieces = 7) {
  const size = Math.ceil(payload.length / pieces);
  const chunks = Array.from({ length: pieces }, (_, i) => payload.slice(i * size, (i + 1) * size));
  return async () => ({
    ok: true, status: 200, headers: new Map([["content-type", "text/event-stream"]]),
    body: new ReadableStream({ start(c) { chunks.forEach((x) => c.enqueue(new TextEncoder().encode(x))); c.close(); } }),
  });
}
const deltas = (text, n = 9) => {
  const size = Math.ceil(text.length / n);
  return Array.from({ length: n }, (_, i) => ({ type: "content_block_delta", index: 0, delta: { type: "text_delta", text: text.slice(i * size, (i + 1) * size) } }));
};
const ANSWER = '{"headline":"Three for you","recommendations":[{"title":"One","author":"A"},{"title":"Two","author":"B"},{"title":"No Author"},{"title":"Three","author":"C"}],"note":"n"}';

test("streamed picks are handed over one at a time, each once, in order", async () => {
  const realFetch = globalThis.fetch;
  globalThis.fetch = streamFetch(sse([{ type: "message_start" }, { type: "ping" }, ...deltas(ANSWER), { type: "message_delta", delta: { stop_reason: "end_turn" } }]));
  try {
    const picks = [], heads = [];
    const out = await fetchRecommendations({ books: LIBRARY, profileName: "Sam", query: "x", onPick: (p) => picks.push(p.title), onHeadline: (h) => heads.push(h) });
    assert.deepEqual(picks, ["One", "Two", "Three"]);
    assert.deepEqual(heads, ["Three for you"]);
    assert.deepEqual(out.recommendations.map((r) => r.title), ["One", "Two", "Three"]);
    assert.equal(out.note, "n");
  } finally { globalThis.fetch = realFetch; }
});

test("a stream that breaks off keeps the picks it delivered", async () => {
  const realFetch = globalThis.fetch;
  globalThis.fetch = streamFetch(sse([...deltas(ANSWER.slice(0, 110)), { type: "error", error: { type: "overloaded_error", message: "Overloaded" } }]));
  try {
    const picks = [];
    const out = await fetchRecommendations({ books: LIBRARY, profileName: "Sam", query: "x", onPick: (p) => picks.push(p.title) });
    assert.deepEqual(picks, ["One", "Two"]);
    assert.equal(out.cutOff, true);
    assert.deepEqual(out.recommendations.map((r) => r.title), ["One", "Two"]);
  } finally { globalThis.fetch = realFetch; }
});

test("an error before any text is still an error, and a one-piece reply still delivers every pick", async () => {
  const realFetch = globalThis.fetch;
  try {
    globalThis.fetch = streamFetch(sse([{ type: "error", error: { type: "overloaded_error", message: "Overloaded" } }]));
    await assert.rejects(fetchRecommendations({ books: LIBRARY, profileName: "Sam", query: "x", onPick() {} }), /Overloaded/);

    const body = JSON.stringify({ content: [{ type: "text", text: ANSWER }], stop_reason: "end_turn" });
    globalThis.fetch = async () => ({ ok: true, status: 200, headers: new Map([["content-type", "application/json"]]), text: async () => body });
    const picks = [];
    await fetchRecommendations({ books: LIBRARY, profileName: "Sam", query: "x", onPick: (p) => picks.push(p.title) });
    assert.deepEqual(picks, ["One", "Two", "Three"]);
  } finally { globalThis.fetch = realFetch; }
});

// ---- reasoning effort -------------------------------------------------------
import { takesEffort } from "../src/lib/ai.js";

test("a search asks for medium effort, an override is honoured, and old models are not sent the field", async () => {
  assert.ok(takesEffort("claude-sonnet-5"));
  assert.ok(takesEffort("claude-opus-4-8"));
  assert.ok(!takesEffort("claude-haiku-4-5-20251001"));
  assert.ok(!takesEffort("claude-sonnet-4-5"));

  const calls = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (_url, init) => {
    calls.push(JSON.parse(init.body));
    const body = JSON.stringify({ content: [{ type: "text", text: '{"headline":"x","recommendations":[]}' }] });
    return { ok: true, status: 200, headers: new Map(), text: async () => body, json: async () => JSON.parse(body) };
  };
  const ask = (extra) => fetchRecommendations({ books: LIBRARY, profileName: "Sam", ageGroup: "adult", query: "anything", ...extra });
  try {
    await ask({});
    await ask({ effort: "low" });
    await ask({ effort: "bogus" });
    await ask({ model: "claude-haiku-4-5-20251001" });
    assert.deepEqual(calls[0].output_config, { effort: "medium" });
    assert.deepEqual(calls[1].output_config, { effort: "low" });
    assert.deepEqual(calls[2].output_config, { effort: "medium" });
    assert.equal(calls[3].output_config, undefined);
  } finally { globalThis.fetch = realFetch; }
});
