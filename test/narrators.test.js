// Narrators never to suggest (src/lib/narrators.js), and everywhere they apply.
import test from "node:test";
import assert from "node:assert/strict";
import { makeNarratorBlock, creditNames } from "../src/lib/narrators.js";
import { makeExcluder, verifyPicks } from "../src/lib/recommend.js";
import { shelfCreators } from "../src/lib/shelves.js";
import { tasteBlockFor } from "../src/lib/ai.js";
import { kindConfig } from "../src/kinds/index.js";

const AUDIO = kindConfig("audiobook"), EBOOK = kindConfig("ebook");

test("a credit is blocked when anyone on it is, however the name is written", () => {
  const blocked = makeNarratorBlock(["Kevin R. Free", "Zoë Chao"]);
  assert.ok(blocked("kevin r free"));
  assert.ok(blocked("Kate Reading, Kevin R. Free"));
  assert.ok(blocked("Zoe Chao"));
  assert.ok(!blocked("Kevin Free")); // a different credit; names are not guessed at
  assert.ok(!blocked("Kate Reading"));
  assert.ok(!blocked(null));
  assert.ok(!makeNarratorBlock([])("Anyone"));
  assert.ok(!makeNarratorBlock([" "])(""));
  assert.deepEqual(creditNames("Kate Reading,  Michael Kramer"), ["Kate Reading", "Michael Kramer"]);
});

test("picks and shelf listings by a blocked narrator are excluded", () => {
  const excluded = makeExcluder({ blockedNarrators: ["Ray Porter"] });
  assert.ok(excluded({ title: "A", catalog: { title: "A", narrator: "Ray Porter" } }));
  assert.ok(!excluded({ title: "A", catalog: { title: "A", narrator: "Robin Miles" } }));
  assert.ok(!excluded({ title: "A" })); // no catalogue record yet
});

test("another edition of the book, read by someone else, still matches", async () => {
  const search = async () => ({ source: "audible", results: [
    { title: "Dune", author: "Frank Herbert", asin: "1", narrator: "Ray Porter" },
    { title: "Dune", author: "Frank Herbert", asin: "2", narrator: "Robin Miles" },
  ] });
  const run = (blockedNarrators) => verifyPicks([{ title: "Dune", author: "Frank Herbert" }], { search, kind: "audiobook", source: "audible", blockedNarrators });
  assert.equal((await run([])).picks[0].catalog.asin, "1");
  assert.equal((await run(["Ray Porter"])).picks[0].catalog.asin, "2");
  assert.deepEqual(await run(["Ray Porter", "Robin Miles"]), { checked: true, picks: [] });
});

test("a blocked narrator gets no shelf, and the model is told", () => {
  const books = [1, 2, 3].map((n) => ({ title: `B${n}`, author: "Someone", narrator: "Ray Porter", rating: 5, status: "read" }));
  assert.deepEqual(shelfCreators(books, AUDIO).narrators, ["Ray Porter"]);
  assert.deepEqual(shelfCreators(books, AUDIO, ["Ray Porter"]).narrators, []);
  const block = (config, blockedNarrators) => tasteBlockFor({ books, profileName: "P", config, blockedNarrators });
  assert.match(block(AUDIO, []), /NARRATORS THEY RETURN TO: Ray Porter/);
  assert.doesNotMatch(block(AUDIO, []), /NEVER WANT/);
  assert.match(block(AUDIO, ["Ray Porter"]), /NARRATORS THEY NEVER WANT.*: Ray Porter/);
  assert.doesNotMatch(block(AUDIO, ["Ray Porter"]), /RETURN TO/);
  assert.doesNotMatch(block(EBOOK, ["Ray Porter"]), /Ray Porter/);
});
