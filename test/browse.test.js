// Browsing the catalogue by author or narrator (api/_lib/metadata-core.js):
// the data behind the Recommend tab's shelves, which use no model.
import test from "node:test";
import assert from "node:assert/strict";
import { browseBooks, browseEbooks, handleMetadataRequest } from "../api/_lib/metadata-core.js";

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
