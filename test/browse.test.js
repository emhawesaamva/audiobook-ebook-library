// Browsing the catalogue by author or narrator (api/_lib/metadata-core.js):
// the data behind the Recommend tab's shelves, which use no model.
import test from "node:test";
import assert from "node:assert/strict";
import { audienceFromLadders, browseBooks, browseEbooks, handleMetadataRequest } from "../api/_lib/metadata-core.js";

const product = (title, authors, narrators, extra = {}) => ({
  asin: `B0${title.replace(/\W/g, "").slice(0, 8)}`, title, language: "english",
  authors: authors.map((name) => ({ name })), narrators: narrators.map((name) => ({ name })),
  runtime_length_min: 600, release_date: "2021-05-04", ...extra,
});
function stub(reply) {
  const calls = [];
  const real = globalThis.fetch;
  globalThis.fetch = async (url) => { calls.push(String(url)); return { ok: true, json: async () => reply(String(url)) }; };
  return { calls, restore: () => { globalThis.fetch = real; } };
}
const res = () => ({ statusCode: 200, headers: {}, body: null, setHeader(k, v) { this.headers[k] = v; }, end(b) { this.body = b; }, get json() { return JSON.parse(this.body); } });

test("browseBooks lists an author's audiobooks: credited, English, one edition each", async () => {
  const s = stub(() => ({ products: [
    product("Project Hail Mary", ["Andy Weir"], ["Ray Porter"]),
    product("Seul sur Mars", ["Andy Weir", "Nenad Savic — Translator"], ["X"], { language: "french" }),
    product("Project Hail Mary (Dramatized)", ["Andy Weir"], ["Full Cast"]),
    product("Forward", ["Blake Crouch", "Andy Weir"], ["Various"]),
    product("Weir of Hermiston", ["Robert Louis Stevenson"], ["Y"]),
    { asin: "B0NOTITLE", authors: [{ name: "Andy Weir" }] },
  ] }));
  try {
    const out = await browseBooks("author", "Andy Weir");
    assert.equal(out.source, "audible");
    assert.deepEqual(out.results.map((r) => r.title), ["Project Hail Mary", "Forward"]);
    assert.match(s.calls[0], /[?&]author=Andy%20Weir&/);
    assert.match(s.calls[0], /products_sort_by=BestSellers/);
  } finally { s.restore(); }
});

test("browseBooks lists what a narrator has read, and honours the limit", async () => {
  const s = stub(() => ({ products: [
    product("Book One", ["A"], ["Ray Porter"]), product("Book Two", ["B"], ["Ray Porter", "Julia Whelan"]),
    product("Book Three", ["C"], ["Raymond Porterhouse"]), product("Book Four", ["D"], ["Ray Porter"]),
  ] }));
  try {
    const out = await browseBooks("narrator", "Ray Porter", 2);
    assert.deepEqual(out.results.map((r) => r.title), ["Book One", "Book Two"]);
    assert.match(s.calls[0], /[?&]narrator=Ray%20Porter&/);
  } finally { s.restore(); }
});

test("browseBooks refuses anything but author or narrator", async () => {
  await assert.rejects(browseBooks("publisher", "Tor"), /Unknown browse/);
});

test("browseEbooks lists an author's ebooks and has no narrators", async () => {
  const s = stub(() => ({ items: [
    { id: "g1", volumeInfo: { title: "Piranesi", authors: ["Susanna Clarke"], pageCount: 272 } },
    { id: "g2", volumeInfo: { title: "Piranesi", authors: ["Susanna Clarke"], pageCount: 250 } },
    { id: "g3", volumeInfo: { title: "A Study of Susanna Clarke", authors: ["Some Critic"] } },
  ] }));
  try {
    const out = await browseEbooks("author", "Susanna Clarke");
    assert.equal(out.source, "google_books");
    assert.deepEqual(out.results.map((r) => [r.title, r.page_count]), [["Piranesi", 272]]);
    assert.match(decodeURIComponent(s.calls[0]).replace(/\+/g, " "), /inauthor:"Susanna Clarke"/);
    await assert.rejects(browseEbooks("narrator", "Ray Porter"), /can't be browsed/);
  } finally { s.restore(); }
});

test("the metadata endpoint serves a browse, cached, and refuses a bad one", async () => {
  const s = stub(() => ({ products: [product("Artemis", ["Andy Weir"], ["Rosario Dawson"])] }));
  try {
    const ok = res();
    await handleMetadataRequest({ url: "/api/metadata?by=author&name=Andy%20Weir" }, ok);
    assert.equal(ok.statusCode, 200);
    assert.deepEqual(ok.json.results.map((r) => r.title), ["Artemis"]);
    assert.match(ok.headers["Cache-Control"], /max-age/);

    for (const url of ["/api/metadata?by=publisher&name=Tor", "/api/metadata?by=author", "/api/metadata?by=narrator&name=X&kind=ebook"]) {
      const bad = res();
      await handleMetadataRequest({ url }, bad);
      assert.equal(bad.statusCode, 400, url);
      assert.equal(bad.headers["Cache-Control"], "no-store");
    }
    assert.equal(s.calls.length, 1, "a refused browse never reaches the catalogue");
  } finally { s.restore(); }
});

import { categoryForGenre, crowdFavourites } from "../api/_lib/metadata-core.js";

test("a genre finds its Audible category: a second-level match before a top-level one", () => {
  const tree = [
    { id: "0", name: "Children's Audiobooks", children: [{ id: "01", name: "Science Fiction & Fantasy" }, { id: "02", name: "Mysteries & Detectives" }] },
    { id: "9", name: "LGBTQ+", children: [{ id: "91", name: "Mystery, Thriller & Suspense" }] },
    { id: "1", name: "Science Fiction & Fantasy", children: [{ id: "11", name: "Fantasy" }, { id: "12", name: "Science Fiction" }] },
    { id: "2", name: "Mystery, Thriller & Suspense", children: [{ id: "21", name: "Mystery" }, { id: "22", name: "Thriller & Suspense" }] },
    { id: "3", name: "History", children: [{ id: "31", name: "Africa" }] },
  ];
  assert.equal(categoryForGenre(tree, "Fantasy"), "11");
  assert.equal(categoryForGenre(tree, "Science Fiction"), "12");
  assert.equal(categoryForGenre(tree, "Mystery"), "21");
  assert.equal(categoryForGenre(tree, "Thriller"), "22");
  assert.equal(categoryForGenre(tree, "History"), "3");
  assert.equal(categoryForGenre(tree, "Westerns"), null);
});

test("crowd favourites: many ratings, a high average, the right genre, no later volumes", () => {
  const product = (title, n, avg, extra = {}) => ({
    asin: title, title, language: "english", authors: [{ name: "A B" }],
    category_ladders: [{ ladder: [{ name: "Science Fiction & Fantasy" }, { name: "Fantasy" }] }],
    rating: { overall_distribution: { num_ratings: n, average_rating: avg, num_one_star_ratings: 0, num_two_star_ratings: 0 } },
    ...extra,
  });
  const out = crowdFavourites([
    product("Loved", 5000, 4.8),
    product("Three ratings", 3, 5),
    product("Middling", 9000, 4.1),
    product("German", 5000, 4.8, { language: "german" }),
    product("Book Two", 5000, 4.8, { series: [{ asin: "S", title: "Saga", sequence: "2" }] }),
    product("Book One", 5000, 4.8, { series: [{ asin: "S", title: "Saga", sequence: "1" }] }),
    product("Other genre", 5000, 4.8, { category_ladders: [{ ladder: [{ name: "History" }] }] }),
    { asin: "x" },
  ], "Fantasy");
  assert.deepEqual(out.map((p) => p.title), ["Loved", "Book One"]);
});

const ladders = (...tops) => tops.map((name) => ({ ladder: [{ name }, { name: "Science Fiction & Fantasy" }] }));
test("who a book is for comes from the top of its category ladders", () => {
  assert.equal(audienceFromLadders(ladders("Children's Audiobooks", "Children's Audiobooks")), "children");
  assert.equal(audienceFromLadders(ladders("Children's Audiobooks", "Teen & Young Adult")), "teens");
  assert.equal(audienceFromLadders(ladders("Children's Audiobooks", "Literature & Fiction")), "teens");
  assert.equal(audienceFromLadders(ladders("Teen & Young Adult")), "teens");
  assert.equal(audienceFromLadders(ladders("Science Fiction & Fantasy")), null);
  assert.equal(audienceFromLadders(ladders("Teen & Young Adult"), true), null);
  assert.equal(audienceFromLadders(undefined), null);
});

test("an ebook's age comes from Audible's listing, else Google's word, which never says children", async () => {
  const volume = (id, title, categories, extra = {}) => ({ id, volumeInfo: { title, authors: ["Roald Dahl"], categories, ...extra } });
  const items = [
    volume("g1", "Matilda", ["Juvenile Fiction"]), volume("g2", "Switch Bitch", ["Juvenile Fiction"]),
    volume("g3", "The Twits", ["Juvenile Fiction"]), volume("g4", "Going Solo", ["Biography"]),
    volume("g5", "Odd One", ["Young Adult Fiction"], { maturityRating: "MATURE" }),
  ];
  let audibleUp = true;
  const s = stub((url) => {
    if (url.includes("googleapis")) return { items };
    if (!audibleUp) throw new Error("down");
    return { products: [
      product("Matilda", ["Roald Dahl"], ["X"], { category_ladders: ladders("Children's Audiobooks") }),
      product("Switch Bitch", ["Roald Dahl"], ["X"], { category_ladders: ladders("Literature & Fiction") }),
    ] };
  });
  const ages = async () => (await browseEbooks("author", "Roald Dahl")).results.map((r) => r.audience);
  try {
    assert.deepEqual(await ages(), ["children", null, "teens", null, null]);
    audibleUp = false;
    assert.deepEqual(await ages(), ["teens", "teens", "teens", null, null]);
  } finally { s.restore(); }
});
