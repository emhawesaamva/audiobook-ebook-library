// Verified picks (src/lib/recommend.js): the model's candidates checked
// against the catalogue before any is shown.
import test from "node:test";
import assert from "node:assert/strict";
import { kindConfig } from "../src/kinds/index.js";
import { verifyPicks, matchPick, authorsAgree, makeExcluder, pickForSaving } from "../src/lib/recommend.js";

const hit = (title, author, extra = {}) => ({ title, author, asin: `B0${title.replace(/\W/g, "").slice(0, 8)}`, narrator: "Ray Porter", duration_minutes: 600, ...extra });
// A catalogue that has exactly these books, and answers anything else with
// near misses, the way a keyword search does.
const CATALOGUE = [
  hit("Project Hail Mary", "Andy Weir"),
  hit("Leviathan Wakes: The Expanse, Book 1", "James S. A. Corey"),
  hit("Run", "Blake Crouch"),
  hit("Artemis", "Andy Weir, Nenad Savic — Translator"),
];
const audible = async (q) => ({
  source: "audible",
  results: CATALOGUE.filter((b) => q.toLowerCase().includes(b.title.split(":")[0].toLowerCase())).concat(hit("Something Else Entirely", "Nobody")),
});
const opts = { search: audible, kind: "audiobook", source: "audible" };

test("authors agree on a shared surname, and a missing author never disagrees", () => {
  assert.ok(authorsAgree("Andy Weir", "Andy Weir"));
  assert.ok(authorsAgree("James Corey", "James S. A. Corey"));
  assert.ok(authorsAgree("Andy Weir", "Andy Weir, Nenad Savic — Translator"));
  assert.ok(authorsAgree("Daniel Abraham & Ty Franck", "Daniel Abraham"));
  assert.ok(authorsAgree("", "Andy Weir") && authorsAgree("Andy Weir", null));
  assert.ok(!authorsAgree("Blake Crouch", "Ann Patchett"));
});

test("a pick matches a catalogue book on title and author together", () => {
  assert.equal(matchPick({ title: "Leviathan Wakes", author: "James S.A. Corey" }, CATALOGUE)?.title, "Leviathan Wakes: The Expanse, Book 1");
  // The same short title by someone else is a different book.
  assert.equal(matchPick({ title: "Run", author: "Ann Patchett" }, CATALOGUE), null);
  assert.equal(matchPick({ title: "No Such Book", author: "Andy Weir" }, CATALOGUE), null);
  assert.equal(matchPick({ title: "Run", author: "Blake Crouch" }, undefined), null);
});

test("only picks the catalogue has are kept, with the catalogue's record, in the model's order", async () => {
  const picks = [
    { title: "An Invented Book", author: "Andy Weir", why: "made up" },
    { title: "Project Hail Mary", author: "Andy Weir", why: "the real one" },
    { title: "Leviathan Wakes", author: "James S. A. Corey", why: "space opera" },
  ];
  const out = await verifyPicks(picks, opts);
  assert.equal(out.checked, true);
  assert.deepEqual(out.picks.map((p) => p.title), ["Project Hail Mary", "Leviathan Wakes"]);
  assert.ok(out.picks.every((p) => p.verified));
  assert.equal(out.picks[0].why, "the real one");
  assert.equal(out.picks[1].catalog.title, "Leviathan Wakes: The Expanse, Book 1");
  assert.equal(out.picks[1].catalog.narrator, "Ray Porter");
});

test("two candidates that are the same catalogue book are shown once", async () => {
  const out = await verifyPicks([
    { title: "Leviathan Wakes", author: "James S. A. Corey" },
    { title: "Leviathan Wakes: The Expanse, Book 1", author: "James Corey" },
  ], opts);
  assert.equal(out.picks.length, 1);
});

test("a fallback source verifies nothing: with the catalogue up, that pick is dropped", async () => {
  const search = async (q) => (q.startsWith("Obscure")
    ? { source: "openlibrary", results: [hit("Obscure Thing", "Some Author")] }
    : audible(q));
  const out = await verifyPicks([
    { title: "Obscure Thing", author: "Some Author" },
    { title: "Project Hail Mary", author: "Andy Weir" },
  ], { ...opts, search });
  assert.deepEqual(out.picks.map((p) => p.title), ["Project Hail Mary"]);
});

test("with the catalogue unreachable every candidate comes back, marked unchecked", async () => {
  const picks = [{ title: "Project Hail Mary", author: "Andy Weir" }, { title: "An Invented Book", author: "X" }];
  for (const search of [
    async () => { throw new Error("Metadata search failed"); },
    async () => ({ source: "itunes", results: [hit("Project Hail Mary", "Andy Weir")] }),
    async () => ({ source: "none", results: [] }),
  ]) {
    const out = await verifyPicks(picks, { ...opts, search });
    assert.equal(out.checked, false);
    assert.deepEqual(out.picks.map((p) => [p.title, p.verified, p.catalog]), picks.map((p) => [p.title, false, null]));
  }
});

test("the lookups run a few at a time", async () => {
  let running = 0, peak = 0;
  const search = async (q) => {
    peak = Math.max(peak, ++running);
    await new Promise((r) => setTimeout(r, 5));
    running--;
    return audible(q);
  };
  await verifyPicks([...Array(12)].map((_, i) => ({ title: `Book ${i}`, author: "A" })), { ...opts, search, concurrency: 3 });
  assert.equal(peak, 3);
});

test("no candidates, no lookups", async () => {
  let calls = 0;
  const out = await verifyPicks([], { ...opts, search: async () => { calls++; return audible(""); } });
  assert.deepEqual(out, { checked: false, picks: [] });
  assert.equal(calls, 0);
});

test("owned and turned-down books are excluded by title, catalogue title and catalogue id", () => {
  const excluded = makeExcluder({
    owned: [{ title: "Project Hail Mary: A Novel", asin: "B0OWNED" }, { title: "The Expanse", asin: null }],
    rejected: ["Dune"],
  });
  assert.ok(excluded({ title: "Project Hail Mary" }));
  assert.ok(excluded({ title: "Dune" }));
  // The model's title is new, but the catalogue says it is a book they own.
  assert.ok(excluded({ title: "PHM", catalog: { title: "Project Hail Mary", asin: "B0OTHER" } }));
  assert.ok(excluded({ title: "Some Other Edition", catalog: { title: "Different Words", asin: "B0OWNED" } }));
  assert.ok(!excluded({ title: "Artemis", catalog: { title: "Artemis", asin: "B0ART" } }));
  assert.ok(!makeExcluder({})({ title: "Anything" }));
});

test("a saved pick keeps the reason and the catalogue fields a card needs, and nothing else", () => {
  const AUDIO = kindConfig("audiobook");
  const saved = pickForSaving({
    title: "Artemis", author: "Andy Weir", why: "the heist you asked for", similarity: "most like: The Martian", verified: true,
    catalog: { title: "Artemis", author: "Andy Weir", narrator: "Rosario Dawson", duration_minutes: 539, asin: "B0ART", cover_url: "https://x/c.jpg",
      series: null, language: "english", subtitle: null, public_rating: { average: 4.3, count: 9, polarizing: false }, internal: "dropped", page_count: 300 },
  }, AUDIO);
  assert.deepEqual(Object.keys(saved.catalog).sort(), ["asin", "author", "cover_url", "duration_minutes", "narrator", "public_rating", "title"]);
  assert.equal(saved.why, "the heist you asked for");
  assert.equal(saved.verified, true);
  // It round-trips through JSON and still counts as owned once the book is added.
  const back = JSON.parse(JSON.stringify(saved));
  assert.ok(makeExcluder({ owned: [{ title: "Artemis", asin: "B0ART" }] })(back));
  assert.equal(pickForSaving({ title: "Unchecked", verified: false, catalog: null }, AUDIO).catalog, null);
  // An ebook keeps its page count and has no narrator or runtime to keep.
  const ebook = pickForSaving({ title: "Piranesi", catalog: { title: "Piranesi", page_count: 272, narrator: "x", duration_minutes: 1 } }, kindConfig("ebook"));
  assert.deepEqual(ebook.catalog, { title: "Piranesi", page_count: 272 });
});

// ---- book one, and progress ------------------------------------------------
import { startAtBookOne } from "../src/lib/recommend.js";

const DISC = { asin: "S-DISC", title: "Discworld" };
const vol = (title, position, asin) => ({ title, author: "Terry Pratchett", asin, position, series: { ...DISC, position } });
const DISC_VOLUMES = { series: "Discworld", volumes: [vol("The Colour of Magic", 1, "A1"), vol("The Light Fantastic", 2, "A2"), vol("Mort", 4, "A4")] };
const mort = { title: "Mort", author: "Terry Pratchett", why: "funny", verified: true, catalog: vol("Mort", 4, "A4") };

test("a later volume of an unstarted series is swapped for book one", async () => {
  const asked = [];
  const out = await startAtBookOne([mort], { volumes: async (a) => { asked.push(a); return DISC_VOLUMES; }, owned: [] });
  assert.deepEqual(asked, ["S-DISC"]);
  assert.equal(out[0].title, "The Colour of Magic");
  assert.equal(out[0].catalog.asin, "A1");
  assert.equal(out[0].catalog.series.position, 1);
  assert.deepEqual(out[0].instead_of, { title: "Mort", position: 4 });
  assert.equal(out[0].why, "funny");
});

test("a series the reader has started keeps the later volume", async () => {
  const out = await startAtBookOne([mort], { volumes: async () => DISC_VOLUMES, owned: [{ title: "The Colour of Magic", asin: null }] });
  assert.equal(out[0].title, "Mort");
  assert.equal(out[0].instead_of, undefined);
});

test("standalones, first books and unlistable series are left alone", async () => {
  const solo = { title: "Piranesi", verified: true, catalog: { title: "Piranesi", asin: "P", series: null } };
  const first = { title: "The Colour of Magic", verified: true, catalog: vol("The Colour of Magic", 1, "A1") };
  let calls = 0;
  const out = await startAtBookOne([solo, first, mort], { volumes: async () => { calls++; throw new Error("down"); }, owned: [] });
  assert.equal(calls, 1);
  assert.deepEqual(out.map((p) => p.title), ["Piranesi", "The Colour of Magic", "Mort"]);
});

test("two later volumes, or a later volume beside book one, leave one book one", async () => {
  const fantastic = { title: "The Light Fantastic", verified: true, catalog: vol("The Light Fantastic", 2, "A2") };
  const first = { title: "The Colour of Magic", verified: true, catalog: vol("The Colour of Magic", 1, "A1") };
  let calls = 0;
  const volumes = async () => { calls++; return DISC_VOLUMES; };
  assert.deepEqual((await startAtBookOne([mort, fantastic], { volumes, owned: [] })).map((p) => p.catalog.asin), ["A1"]);
  assert.equal(calls, 1);
  const kept = await startAtBookOne([first, mort], { volumes, owned: [] });
  assert.equal(kept.length, 1);
  assert.equal(kept[0].instead_of, undefined);
});

test("verifyPicks reports each lookup as it comes back", async () => {
  const seen = [];
  const search = async (q) => ({ source: "audible", results: /Real/.test(q) ? [{ title: "Real Book", author: "A B", asin: "R" }] : [] });
  await verifyPicks([{ title: "Real Book", author: "A B" }, { title: "Made Up", author: "C D" }], {
    search, kind: "audiobook", source: "audible", concurrency: 1,
    onProgress: (p) => seen.push([p.done, p.total, p.pick.title, p.found]),
  });
  assert.deepEqual(seen, [[1, 2, "Real Book", true], [2, 2, "Made Up", false]]);
});

test("the owned check agrees with sameTitle, title by title", async () => {
  const { sameTitle } = await import("../src/lib/bookUtils.js");
  const owned = ["Dune", "The Long Way to a Small, Angry Planet", "Project Hail Mary: A Novel", "Run", "A Memory Called Empire", ""];
  const asked = ["dune", "Dune Messiah", "The Long Way", "Long Way to a Small Angry Planet (Unabridged)", "Project Hail Mary", "Running", "Run", "Memory Called Empire: Teixcalaan 1", "An Unrelated Book", "", null];
  const excluded = makeExcluder({ owned: owned.map((title) => ({ title })) });
  for (const title of asked) {
    assert.equal(excluded({ title }), owned.some((o) => sameTitle(o, title)), `"${title}"`);
  }
});
