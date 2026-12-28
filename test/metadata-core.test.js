import test from "node:test";
import assert from "node:assert/strict";
import { searchBooks, seriesVolumes, libbyAvailability, handleMetadataRequest, categoriesToGenre } from "../api/_lib/metadata-core.js";

function fakeReq(url) {
  return { url };
}
function fakeRes() {
  return {
    statusCode: 200,
    headers: {},
    body: null,
    setHeader(k, v) { this.headers[k] = v; },
    end(b) { this.body = b; },
    get json() { return JSON.parse(this.body); },
  };
}

// ---- searchBooks: Audible -> Open Library -> iTunes fallback chain ----

test("searchBooks maps an Audible hit, deriving genre/subgenre/rating and filtering non-English + titleless results", async () => {
  const realFetch = globalThis.fetch;
  try {
    globalThis.fetch = async (url) => {
      assert.ok(url.includes("api.audible.com"));
      return {
        ok: true,
        json: async () => ({
          products: [
            {
              asin: "B0001",
              title: "The Fellowship of the Ring",
              authors: [{ name: "J.R.R. Tolkien" }],
              narrators: [{ name: "Rob Inglis" }],
              runtime_length_min: 660,
              product_images: { 500: "https://img/cover.jpg" },
              release_date: "1954-07-29",
              language: "english",
              category_ladders: [
                { ladder: [{ name: "Science Fiction & Fantasy" }, { name: "Fantasy" }, { name: "Epic Fantasy" }] },
              ],
              rating: {
                overall_distribution: {
                  average_rating: 4.789,
                  num_ratings: 5000,
                  num_one_star_ratings: 50,
                  num_two_star_ratings: 50,
                },
              },
              series: [{ asin: "SERIES1", title: "The Lord of the Rings", sequence: "1" }],
              publisher_summary: "<p>A hobbit's journey.</p>",
            },
            { asin: "B0002", title: "Non-English Edition", language: "french" },
            { asin: "B0003", title: null }, // no title -> filtered before it even reaches normalization
          ],
        }),
      };
    };
    const { source, results } = await searchBooks("fellowship");
    assert.equal(source, "audible");
    assert.equal(results.length, 1);
    const r = results[0];
    assert.equal(r.title, "The Fellowship of the Ring");
    assert.equal(r.author, "J.R.R. Tolkien");
    assert.equal(r.narrator, "Rob Inglis");
    assert.equal(r.duration_minutes, 660);
    assert.equal(r.year, 1954);
    assert.equal(r.genre, "Fantasy");
    assert.equal(r.subgenre, "Epic Fantasy");
    assert.deepEqual(r.series, { asin: "SERIES1", title: "The Lord of the Rings", position: 1 });
    assert.equal(r.public_rating.average, 4.8);
    assert.equal(r.public_rating.count, 5000);
    assert.equal(r.public_rating.polarizing, false); // low-star share is only 2%
    assert.equal(r.description, "A hobbit's journey.");
  } finally {
    globalThis.fetch = realFetch;
  }
});

test("searchBooks flags a polarizing book when the low-star share is high on a large sample", async () => {
  const realFetch = globalThis.fetch;
  try {
    globalThis.fetch = async () => ({
      ok: true,
      json: async () => ({
        products: [{
          asin: "B0004", title: "Divisive Book", authors: [], narrators: [],
          rating: { overall_distribution: { average_rating: 3, num_ratings: 500, num_one_star_ratings: 40, num_two_star_ratings: 30 } },
        }],
      }),
    });
    const { results } = await searchBooks("divisive");
    assert.equal(results[0].public_rating.polarizing, true); // 70/500 = 14%
  } finally {
    globalThis.fetch = realFetch;
  }
});

test("searchBooks falls back to Open Library when Audible errors", async () => {
  const realFetch = globalThis.fetch;
  try {
    globalThis.fetch = async (url) => {
      if (url.includes("api.audible.com")) throw new Error("network down");
      if (url.includes("openlibrary.org")) {
        return {
          ok: true,
          json: async () => ({
            docs: [{ title: "Dune", author_name: ["Frank Herbert"], first_publish_year: 1965, cover_i: 12345, isbn: ["9780441013593"] }],
          }),
        };
      }
      throw new Error(`unexpected fetch: ${url}`);
    };
    const { source, results } = await searchBooks("dune");
    assert.equal(source, "openlibrary");
    assert.equal(results.length, 1);
    assert.equal(results[0].title, "Dune");
    assert.equal(results[0].author, "Frank Herbert");
    assert.equal(results[0].cover_url, "https://covers.openlibrary.org/b/id/12345-L.jpg");
    assert.equal(results[0].narrator, null);
  } finally {
    globalThis.fetch = realFetch;
  }
});

test("searchBooks falls through to Open Library on an empty Audible result, then to iTunes when that's also empty", async () => {
  const realFetch = globalThis.fetch;
  try {
    globalThis.fetch = async (url) => {
      if (url.includes("api.audible.com")) return { ok: true, json: async () => ({ products: [] }) };
      if (url.includes("openlibrary.org")) return { ok: true, json: async () => ({ docs: [] }) };
      if (url.includes("itunes.apple.com")) {
        return {
          ok: true,
          json: async () => ({
            results: [{
              collectionName: "Recursion", artistName: "Blake Crouch",
              artworkUrl100: "https://art/100x100bb.jpg", releaseDate: "2019-06-11",
              description: "Memory is a weapon.",
            }],
          }),
        };
      }
      throw new Error(`unexpected fetch: ${url}`);
    };
    const { source, results } = await searchBooks("recursion");
    assert.equal(source, "itunes");
    assert.equal(results[0].title, "Recursion");
    assert.equal(results[0].author, "Blake Crouch");
    assert.equal(results[0].cover_url, "https://art/600x600bb.jpg");
    assert.equal(results[0].year, 2019);
  } finally {
    globalThis.fetch = realFetch;
  }
});

test("searchBooks returns source none when every catalog fails", async () => {
  const realFetch = globalThis.fetch;
  try {
    globalThis.fetch = async () => { throw new Error("all catalogs down"); };
    const { source, results } = await searchBooks("anything");
    assert.equal(source, "none");
    assert.deepEqual(results, []);
  } finally {
    globalThis.fetch = realFetch;
  }
});

// ---- seriesVolumes: position dedup ----

test("seriesVolumes numbers volumes by Audible's sequence, not their place in the list", async () => {
  // Shape taken from the real Murderbot Diaries response (B07CJMTVQC): the
  // novella Rapport is sort 3 but sequence "2.5", which pushes every later
  // volume's sort one past its printed number.
  const realFetch = globalThis.fetch;
  try {
    globalThis.fetch = async (url) => {
      if (url.includes("/catalog/products/MURDERBOT?")) {
        return { ok: true, json: async () => ({ product: { title: "Murderbot Diaries", relationships: [
          { relationship_type: "series", relationship_to_product: "child", asin: "R3", sort: "4", sequence: "3" },
          { relationship_type: "series", relationship_to_product: "child", asin: "R1", sort: "1", sequence: "1" },
          { relationship_type: "series", relationship_to_product: "child", asin: "R25", sort: "3", sequence: "2.5" },
          { relationship_type: "series", relationship_to_product: "child", asin: "R2", sort: "2", sequence: "2" },
          { relationship_type: "series", relationship_to_product: "child", asin: "OMNI", sort: "5", sequence: "1-3" },
        ] } }) };
      }
      if (url.includes("?asins=")) {
        return { ok: true, json: async () => ({ products: [
          { asin: "R1", title: "All Systems Red", language: "english" },
          { asin: "R2", title: "Artificial Condition", language: "english" },
          { asin: "R25", title: "Rapport", language: "english" },
          { asin: "R3", title: "Rogue Protocol", language: "english" },
          { asin: "OMNI", title: "Omnibus", language: "english" },
        ] }) };
      }
      throw new Error(`unexpected fetch: ${url}`);
    };
    const { volumes } = await seriesVolumes("MURDERBOT");
    assert.deepEqual(
      volumes.map((v) => [v.title, v.position]),
      [["All Systems Red", 1], ["Artificial Condition", 2], ["Rapport", 2.5], ["Rogue Protocol", 3], ["Omnibus", null]],
    );
    assert.ok(volumes.every((v) => !("_sort" in v)));
  } finally {
    globalThis.fetch = realFetch;
  }
});

test("seriesVolumes leaves a volume Audible doesn't number unnumbered", async () => {
  // Threshold Universe (seen live): Dead Moon and The Fold carry an empty
  // sequence. Their sort (1, 2) is only a list place, not a book number.
  const realFetch = globalThis.fetch;
  try {
    globalThis.fetch = async (url) => {
      if (url.includes("/catalog/products/THRESHOLD?")) {
        return { ok: true, json: async () => ({ product: { title: "Threshold Universe", relationships: [
          { relationship_type: "series", relationship_to_product: "child", asin: "T1", sort: "1", sequence: "" },
          { relationship_type: "series", relationship_to_product: "child", asin: "T2", sort: "2" },
        ] } }) };
      }
      if (url.includes("?asins=")) {
        return { ok: true, json: async () => ({ products: [
          { asin: "T1", title: "The Fold", language: "english" },
          { asin: "T2", title: "Dead Moon", language: "english" },
        ] }) };
      }
      throw new Error(`unexpected fetch: ${url}`);
    };
    const { volumes } = await seriesVolumes("THRESHOLD");
    assert.deepEqual(volumes.map((v) => [v.title, v.position]), [["The Fold", null], ["Dead Moon", null]]);
  } finally {
    globalThis.fetch = realFetch;
  }
});

test("seriesVolumes dedups per position, preferring English over a longer non-English runtime", async () => {
  const realFetch = globalThis.fetch;
  try {
    globalThis.fetch = async (url) => {
      if (url.includes("/catalog/products/SERIESX?")) {
        return {
          ok: true,
          json: async () => ({
            product: {
              title: "My Series",
              relationships: [
                { relationship_type: "series", relationship_to_product: "child", asin: "A1", sort: "1", sequence: "1" },
                { relationship_type: "series", relationship_to_product: "child", asin: "A2", sort: "1", sequence: "1" },
                { relationship_type: "series", relationship_to_product: "child", asin: "A3", sort: "2", sequence: "2" },
                { relationship_type: "other", relationship_to_product: "child", asin: "A4", sort: "3" },
              ],
            },
          }),
        };
      }
      if (url.includes("?asins=")) {
        return {
          ok: true,
          json: async () => ({
            products: [
              { asin: "A1", title: "Book One (French)", language: "french", runtime_length_min: 500 },
              { asin: "A2", title: "Book One", language: "english", runtime_length_min: 300 },
              { asin: "A3", title: "Book Two", language: "english", runtime_length_min: 400 },
            ],
          }),
        };
      }
      throw new Error(`unexpected fetch: ${url}`);
    };
    const { series, volumes } = await seriesVolumes("SERIESX");
    assert.equal(series, "My Series");
    assert.equal(volumes.length, 2);
    assert.equal(volumes[0].title, "Book One"); // English beat the longer French runtime
    assert.equal(volumes[0].position, 1);
    assert.equal(volumes[1].title, "Book Two");
    assert.equal(volumes[1].position, 2);
  } finally {
    globalThis.fetch = realFetch;
  }
});

test("seriesVolumes falls back to a volume's own series title when the series product lacks one", async () => {
  const realFetch = globalThis.fetch;
  try {
    globalThis.fetch = async (url) => {
      if (url.includes("/catalog/products/SERIESY?")) {
        return {
          ok: true,
          json: async () => ({
            product: {
              title: null,
              relationships: [{ relationship_type: "series", relationship_to_product: "child", asin: "B1", sort: "1" }],
            },
          }),
        };
      }
      if (url.includes("?asins=")) {
        return {
          ok: true,
          json: async () => ({
            products: [{
              asin: "B1", title: "Book One", language: "english", runtime_length_min: 300,
              series: [{ asin: "SERIESY", title: "The Real Series Name", sequence: "1" }],
            }],
          }),
        };
      }
      throw new Error(`unexpected fetch: ${url}`);
    };
    const { series } = await seriesVolumes("SERIESY");
    assert.equal(series, "The Real Series Name");
  } finally {
    globalThis.fetch = realFetch;
  }
});

test("seriesVolumes returns no volumes, and skips the batch lookup, when there are no series/child relationships", async () => {
  const realFetch = globalThis.fetch;
  try {
    globalThis.fetch = async (url) => {
      if (url.includes("/catalog/products/SOLO?")) {
        return { ok: true, json: async () => ({ product: { title: "Solo Book", relationships: [] } }) };
      }
      throw new Error(`unexpected fetch: ${url}`); // batch call must not happen
    };
    const { series, volumes } = await seriesVolumes("SOLO");
    assert.equal(series, "Solo Book");
    assert.deepEqual(volumes, []);
  } finally {
    globalThis.fetch = realFetch;
  }
});

// ---- libbyAvailability ----

test("libbyAvailability reports owned:false when nothing in the catalog matches", async () => {
  const realFetch = globalThis.fetch;
  try {
    globalThis.fetch = async () => ({ ok: true, json: async () => ({ items: [] }) });
    const res = await libbyAvailability("lapl", "Dune", "Frank Herbert");
    assert.deepEqual(res, { owned: false });
  } finally {
    globalThis.fetch = realFetch;
  }
});

test("libbyAvailability matches on a normalized title prefix", async () => {
  const realFetch = globalThis.fetch;
  try {
    globalThis.fetch = async () => ({
      ok: true,
      json: async () => ({
        items: [{ title: "Dune: Deluxe Edition", isOwned: true, isAvailable: true, estimatedWaitDays: null, holdsCount: 0, ownedCopies: 5 }],
      }),
    });
    const res = await libbyAvailability("lapl", "Dune");
    assert.equal(res.owned, true);
    assert.equal(res.available, true);
    assert.equal(res.copies, 5);
  } finally {
    globalThis.fetch = realFetch;
  }
});

// ---- handleMetadataRequest: routing + error shape ----

test("handleMetadataRequest routes ?q to searchBooks and returns 200 JSON", async () => {
  const realFetch = globalThis.fetch;
  try {
    globalThis.fetch = async (url) => {
      assert.ok(url.includes("api.audible.com"));
      return { ok: true, json: async () => ({ products: [{ asin: "X", title: "Dune", authors: [], narrators: [] }] }) };
    };
    const res = fakeRes();
    await handleMetadataRequest(fakeReq("/api/metadata?q=dune"), res);
    assert.equal(res.headers["Content-Type"], "application/json");
    assert.equal(res.json.source, "audible");
    assert.equal(res.json.results[0].title, "Dune");
  } finally {
    globalThis.fetch = realFetch;
  }
});

test("handleMetadataRequest routes ?libby&q to libbyAvailability", async () => {
  const realFetch = globalThis.fetch;
  try {
    globalThis.fetch = async (url) => {
      assert.ok(url.includes("thunder.api.overdrive.com"));
      return {
        ok: true,
        json: async () => ({ items: [{ title: "Dune", isOwned: true, isAvailable: false, estimatedWaitDays: 42, holdsCount: 10, ownedCopies: 3 }] }),
      };
    };
    const res = fakeRes();
    await handleMetadataRequest(fakeReq("/api/metadata?libby=lapl&q=Dune&author=Frank%20Herbert"), res);
    assert.equal(res.json.owned, true);
    assert.equal(res.json.waitDays, 42);
  } finally {
    globalThis.fetch = realFetch;
  }
});

test("handleMetadataRequest returns 400 when neither q nor series is given", async () => {
  const res = fakeRes();
  await handleMetadataRequest(fakeReq("/api/metadata"), res);
  assert.equal(res.statusCode, 400);
  assert.equal(res.json.error, "q or series required");
});

test("handleMetadataRequest returns 502 with the upstream error message when a lookup throws", async () => {
  const realFetch = globalThis.fetch;
  try {
    globalThis.fetch = async () => ({ ok: false, status: 503 });
    const res = fakeRes();
    await handleMetadataRequest(fakeReq("/api/metadata?series=SERIESX"), res);
    assert.equal(res.statusCode, 502);
    assert.ok(res.json.error.includes("503"));
  } finally {
    globalThis.fetch = realFetch;
  }
});

// ---- handleMetadataRequest: cache headers ----
// Availability must not carry the catalogue's long TTL. It did once, and the
// damage compounded: a deploy fixing the lookup could not invalidate the edge,
// and the client persisted whatever it received into its own 24h cache.
test("availability responses get a short TTL, catalogue responses a long one", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => ({
    ok: true, status: 200,
    json: async () => ({ items: [], products: [], docs: [], results: [] }),
  });
  try {
    const avail = fakeRes();
    await handleMetadataRequest(fakeReq("/api/metadata?libby=fairfax&q=Piranesi&author=Susanna%20Clarke"), avail);
    const ttl = Number(/max-age=(\d+)/.exec(avail.headers["Cache-Control"])?.[1]);
    assert.ok(ttl <= 300, `availability TTL should be minutes, not hours (got ${ttl}s)`);

    const search = fakeRes();
    await handleMetadataRequest(fakeReq("/api/metadata?q=dune"), search);
    assert.match(search.headers["Cache-Control"], /max-age=3600/);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("errors and bad requests are never cached", async () => {
  const bad = fakeRes();
  await handleMetadataRequest(fakeReq("/api/metadata"), bad);
  assert.equal(bad.statusCode, 400);
  assert.equal(bad.headers["Cache-Control"], "no-store");

  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => { throw new Error("upstream exploded"); };
  try {
    const boom = fakeRes();
    await handleMetadataRequest(fakeReq("/api/metadata?series=SERIESX"), boom);
    assert.equal(boom.statusCode, 502);
    assert.equal(boom.headers["Cache-Control"], "no-store", "a transient 502 must not be cached as an answer");
  } finally {
    globalThis.fetch = originalFetch;
  }
});

// ---- kind (plan R4-01) ----

test("an explicit kind=audiobook behaves exactly as no kind", async () => {
  const realFetch = globalThis.fetch;
  try {
    globalThis.fetch = async () => ({ ok: true, json: async () => ({ products: [{ asin: "X", title: "Dune", authors: [], narrators: [] }] }) });
    const a = fakeRes(), b = fakeRes();
    await handleMetadataRequest(fakeReq("/api/metadata?q=dune"), a);
    await handleMetadataRequest(fakeReq("/api/metadata?q=dune&kind=audiobook"), b);
    assert.deepEqual(b.json, a.json);
    assert.equal(b.headers["Cache-Control"], a.headers["Cache-Control"]);
  } finally {
    globalThis.fetch = realFetch;
  }
});

test("an unknown kind is a 400 and never reaches a catalogue", async () => {
  const realFetch = globalThis.fetch;
  let called = false;
  try {
    globalThis.fetch = async () => { called = true; return { ok: true, json: async () => ({}) }; };
    const res = fakeRes();
    await handleMetadataRequest(fakeReq("/api/metadata?q=dune&kind=vinyl"), res);
    assert.equal(res.statusCode, 400);
    assert.equal(res.headers["Cache-Control"], "no-store");
    assert.equal(called, false);
  } finally {
    globalThis.fetch = realFetch;
  }
});


// ---- ebook search: Google Books (plan R4-02, search part) ----

const GB_ITEM = (over = {}) => ({
  id: "gb1",
  volumeInfo: {
    title: "Dune", authors: ["Frank Herbert"], pageCount: 688, publishedDate: "1965-08-01",
    categories: ["Fiction / Science Fiction / General"], averageRating: 4.26, ratingsCount: 1234,
    imageLinks: { thumbnail: "http://books.google.com/x.jpg" },
    industryIdentifiers: [{ type: "ISBN_13", identifier: "9780441013593" }], language: "en",
    ...over,
  },
});

function withGoogle(handler, fn) {
  const realFetch = globalThis.fetch;
  const realKey = process.env.GOOGLE_BOOKS_API_KEY;
  process.env.GOOGLE_BOOKS_API_KEY = "SECRET-KEY-123";
  // Only Google Books goes to the test's handler; the Audible and Open Library
  // calls that ride along with an ebook search get an empty answer.
  globalThis.fetch = async (url, init) => (String(url).includes("googleapis.com")
    ? handler(url, init)
    : gbReply(String(url).includes("openlibrary") ? { docs: [] } : { products: [] }));
  return fn().finally(() => {
    globalThis.fetch = realFetch;
    if (realKey === undefined) delete process.env.GOOGLE_BOOKS_API_KEY; else process.env.GOOGLE_BOOKS_API_KEY = realKey;
  });
}
const gbReply = (body, status = 200, headers = {}) => ({
  ok: status < 400, status, headers: { get: (k) => headers[k.toLowerCase()] ?? null }, json: async () => body,
});

test("ebook search", async () => {
  const urls = [];
  await withGoogle(async (url) => { urls.push(String(url)); return gbReply({ items: [GB_ITEM()] }); }, async () => {
    const res = fakeRes();
    await handleMetadataRequest(fakeReq("/api/metadata?kind=ebook&title=Dune&author=Frank%20Herbert&limit=3"), res);
    assert.equal(res.statusCode, 200);
    assert.equal(res.headers["Cache-Control"], "public, max-age=3600");
    const r = res.json.results[0];
    assert.equal(res.json.source, "google_books");
    assert.equal(r.page_count, 688);
    assert.equal(r.asin, null);
    assert.equal(r.narrator, null);
    assert.equal(r.duration_minutes, null);
    assert.equal(r.genre, "Science Fiction");
    assert.equal(r.cover_url, "https://books.google.com/x.jpg");
    assert.deepEqual(r.public_rating, { average: 4.3, count: 1234, polarizing: false });
    const u = new URL(urls[0]);
    assert.equal(u.searchParams.get("q"), "intitle:Dune inauthor:Herbert");
    assert.equal(u.searchParams.get("maxResults"), "3");
  });
});

test("rating null under 10", async () => {
  await withGoogle(async () => gbReply({ items: [GB_ITEM({ ratingsCount: 9 })] }), async () => {
    const res = fakeRes();
    await handleMetadataRequest(fakeReq("/api/metadata?kind=ebook&q=dune"), res);
    assert.equal(res.json.results[0].public_rating, null);
  });
});

test("429 retried once", async () => {
  let calls = 0;
  await withGoogle(async () => (++calls === 1 ? gbReply({}, 429, { "retry-after": "0" }) : gbReply({ items: [GB_ITEM()] })), async () => {
    const res = fakeRes();
    await handleMetadataRequest(fakeReq("/api/metadata?kind=ebook&q=dune"), res);
    assert.equal(res.statusCode, 200);
    assert.equal(calls, 2);
  });
  calls = 0;
  await withGoogle(async () => { calls++; return gbReply({}, 429, { "retry-after": "0" }); }, async () => {
    const res = fakeRes();
    await handleMetadataRequest(fakeReq("/api/metadata?kind=ebook&q=dune"), res);
    assert.equal(res.statusCode, 502);
    assert.equal(calls, 2, "one retry, then a failure");
  });
});

test("upstream failure returns 502 no-store", async () => {
  await withGoogle(async () => gbReply({ error: "boom" }, 503), async () => {
    const res = fakeRes();
    await handleMetadataRequest(fakeReq("/api/metadata?kind=ebook&q=dune"), res);
    assert.equal(res.statusCode, 502);
    assert.equal(res.headers["Cache-Control"], "no-store");
  });
});

test("API key never returned", async () => {
  // Success, failure and a thrown network error: the key is in none of them.
  const bodies = [];
  for (const handler of [
    async () => gbReply({ items: [GB_ITEM()] }),
    async () => gbReply({}, 403),
    async (url) => { throw new Error(`network error fetching ${url}`); },
  ]) {
    await withGoogle(handler, async () => {
      const res = fakeRes();
      await handleMetadataRequest(fakeReq("/api/metadata?kind=ebook&q=dune"), res);
      bodies.push(res.body);
    });
  }
  for (const b of bodies) assert.ok(!b.includes("SECRET-KEY-123"), b);
});


// ---- ebook series, availability and enrichment (plan R4-02) ----

const rel = (asin, sort, sequence) => ({ relationship_type: "series", relationship_to_product: "child", asin, sort: String(sort), sequence });
const audibleProduct = (asin, title, author = "Martha Wells", over = {}) => ({ asin, title, authors: [{ name: author }], language: "english", ...over });

function ebookSeriesFetch({ products, relationships, google = () => ({ items: [] }) }) {
  const calls = [];
  globalThis.fetch = async (url) => {
    url = String(url); calls.push(url);
    if (url.includes("googleapis.com")) return gbReply(await google(url));
    if (url.includes("/catalog/products/SER?")) return gbReply({ product: { title: "Murderbot Diaries", relationships } });
    if (url.includes("?asins=")) return gbReply({ products });
    throw new Error(`unexpected ${url}`);
  };
  return calls;
}

test("ebook series", async () => {
  const realFetch = globalThis.fetch;
  try {
    ebookSeriesFetch({
      relationships: [rel("A1", 1, "1"), rel("A2", 2, "2")],
      products: [audibleProduct("A1", "All Systems Red"), audibleProduct("A2", "Artificial Condition")],
      google: (url) => ({ items: [GB_ITEM({ title: new URL(url).searchParams.get("q").includes("All Systems") ? "All Systems Red" : "Artificial Condition", authors: ["Martha Wells"], pageCount: 160 })] }),
    });
    const res = fakeRes();
    await handleMetadataRequest(fakeReq("/api/metadata?kind=ebook&series=SER"), res);
    assert.equal(res.statusCode, 200);
    const v = res.json.volumes;
    assert.deepEqual(v.map((x) => [x.id, x.asin, x.title, x.position, x.page_count]), [
      ["A1", null, "All Systems Red", 1, 160], ["A2", null, "Artificial Condition", 2, 160],
    ]);
  } finally { globalThis.fetch = realFetch; }
});

test("series drops box sets", async () => {
  const realFetch = globalThis.fetch;
  try {
    ebookSeriesFetch({
      relationships: [rel("A1", 1, "1"), rel("BOX", 2, "1-4"), rel("COL", 3, "5"), rel("DUP", 4, "6"), rel("UNT", 5, "7"), rel("NOSEQ", 6, undefined)],
      products: [
        audibleProduct("A1", "All Systems Red (Narrated by Kevin R. Free)"),
        audibleProduct("BOX", "The Murderbot Diaries Vol. 1"),
        audibleProduct("COL", "The Murderbot Collection"),
        audibleProduct("DUP", "All Systems Red: The Murderbot Diaries, Book 1"),
        audibleProduct("UNT", "Untitled Murderbot Novel"),
        audibleProduct("NOSEQ", "Murderbot Extras"),
      ],
    });
    const res = fakeRes();
    await handleMetadataRequest(fakeReq("/api/metadata?kind=ebook&series=SER"), res);
    // The range, the collection, the cleaned duplicate, the placeholder and the
    // entry without a number are all gone; the title lost its narrator label.
    assert.deepEqual(res.json.volumes.map((x) => x.title), ["All Systems Red"]);
  } finally { globalThis.fetch = realFetch; }
});

test("series numbers from sequence", async () => {
  const realFetch = globalThis.fetch;
  try {
    ebookSeriesFetch({
      relationships: [rel("R25", 3, "2.5"), rel("R3", 4, "3")],
      products: [audibleProduct("R25", "Rapport"), audibleProduct("R3", "Rogue Protocol")],
    });
    const res = fakeRes();
    await handleMetadataRequest(fakeReq("/api/metadata?kind=ebook&series=SER"), res);
    assert.deepEqual(res.json.volumes.map((x) => x.position), [2.5, 3]);
  } finally { globalThis.fetch = realFetch; }
});

test("series stops at 20 s", async () => {
  const realFetch = globalThis.fetch;
  try {
    const n = 12;
    ebookSeriesFetch({
      relationships: [...Array(n)].map((_, i) => rel(`V${i}`, i + 1, String(i + 1))),
      products: [...Array(n)].map((_, i) => audibleProduct(`V${i}`, `Volume Number ${i}`)),
      google: () => new Promise((r) => setTimeout(() => r({ items: [] }), 30)),
    });
    const { seriesEbookVolumes } = await import("../api/_lib/metadata-core.js");
    const t0 = Date.now();
    const out = await seriesEbookVolumes("SER", { budgetMs: 50 });
    assert.equal(out.volumes.length, n, "every volume returned");
    assert.ok(Date.now() - t0 < 400, "lookups stopped at the budget");
    assert.ok(out.volumes.some((v) => v.page_count === null));
  } finally { globalThis.fetch = realFetch; }
});

test("non-Latin author not written", async () => {
  const realFetch = globalThis.fetch;
  try {
    ebookSeriesFetch({
      relationships: [rel("T1", 1, "1")],
      products: [audibleProduct("T1", "Before the Coffee Gets Cold", "Toshikazu Kawaguchi")],
      google: () => ({ items: [GB_ITEM({ title: "Before the Coffee Gets Cold", authors: ["川口俊和"], pageCount: 272 })] }),
    });
    const res = fakeRes();
    await handleMetadataRequest(fakeReq("/api/metadata?kind=ebook&series=SER"), res);
    const v = res.json.volumes[0];
    assert.equal(v.author, "Toshikazu Kawaguchi");
    assert.equal(v.page_count, 272);
  } finally { globalThis.fetch = realFetch; }
});

test("ebook availability", async () => {
  const realFetch = globalThis.fetch;
  try {
    let seen = null;
    globalThis.fetch = async (url) => { seen = String(url); return gbReply({ items: [{ title: "Dune", isOwned: true, isAvailable: true, ownedCopies: 2 }] }); };
    const res = fakeRes();
    await handleMetadataRequest(fakeReq("/api/metadata?kind=ebook&libby=lapl&q=Dune&author=Frank%20Herbert"), res);
    assert.equal(res.statusCode, 200);
    assert.equal(res.json.owned, true);
    assert.equal(res.headers["Cache-Control"], "public, max-age=60");
    assert.match(seen, /format=ebook-overdrive,ebook-epub-adobe,ebook-kindle,ebook-epub-open,ebook-pdf-adobe,ebook-kobo&/);
  } finally { globalThis.fetch = realFetch; }
});

test("ebook format list pinned", async () => {
  const { LIBBY_FORMATS } = await import("../api/_lib/metadata-core.js");
  assert.equal(LIBBY_FORMATS.ebook, "ebook-overdrive,ebook-epub-adobe,ebook-kindle,ebook-epub-open,ebook-pdf-adobe,ebook-kobo");
  assert.equal(LIBBY_FORMATS.audiobook, "audiobook-overdrive,audiobook-mp3");
});

test("search attaches series by title and author", async () => {
  const realFetch = globalThis.fetch;
  try {
    globalThis.fetch = async (url) => {
      url = String(url);
      if (url.includes("googleapis.com")) return gbReply({ items: [GB_ITEM({ title: "All Systems Red", authors: ["Martha Wells"], ratingsCount: 3 }), GB_ITEM({ title: "All Systems Red", authors: ["Someone Else"] })] });
      if (url.includes("openlibrary.org")) return gbReply({ docs: [{ title: "All Systems Red", author_name: ["Martha Wells"], ratings_average: 4.12, ratings_count: 900 }] });
      return gbReply({ products: [audibleProduct("A1", "All Systems Red: The Murderbot Diaries, Book 1", "Martha Wells", {
        series: [{ asin: "SER", title: "The Murderbot Diaries", sequence: "1" }],
        category_ladders: [{ ladder: [{ name: "Science Fiction & Fantasy" }, { name: "Science Fiction" }] }],
      })] });
    };
    const res = fakeRes();
    await handleMetadataRequest(fakeReq("/api/metadata?kind=ebook&q=all%20systems%20red"), res);
    const [mine, other] = res.json.results;
    assert.deepEqual(mine.series, { asin: "SER", title: "The Murderbot Diaries", position: 1 });
    assert.equal(mine.genre, "Science Fiction");
    assert.deepEqual(mine.public_rating, { average: 4.1, count: 900, polarizing: false }, "ratings from Open Library");
    assert.equal(other.series, null, "a different author's book isn't given the series");
  } finally { globalThis.fetch = realFetch; }
});

test("series failure keeps results", async () => {
  const realFetch = globalThis.fetch;
  try {
    globalThis.fetch = async (url) => {
      url = String(url);
      if (url.includes("googleapis.com")) return gbReply({ items: [GB_ITEM()] });
      throw new Error("Audible and Open Library are down");
    };
    const res = fakeRes();
    await handleMetadataRequest(fakeReq("/api/metadata?kind=ebook&q=dune"), res);
    assert.equal(res.statusCode, 200);
    assert.equal(res.json.results[0].title, "Dune");
    assert.equal(res.json.results[0].series, null);
  } finally { globalThis.fetch = realFetch; }
});

test("Open Library is asked with StoryLib's contact address", async () => {
  const realFetch = globalThis.fetch;
  try {
    let ua = null;
    globalThis.fetch = async (url, init) => {
      if (String(url).includes("openlibrary.org")) ua = init?.headers?.["User-Agent"];
      return gbReply(String(url).includes("googleapis") ? { items: [] } : { docs: [], products: [] });
    };
    await handleMetadataRequest(fakeReq("/api/metadata?kind=ebook&q=dune"), fakeRes());
    assert.match(ua, /hello@storylib\.io/);
  } finally { globalThis.fetch = realFetch; }
});

test("series drops dramatized editions and names the series from its volumes", async () => {
  const realFetch = globalThis.fetch;
  try {
    const calls = [];
    globalThis.fetch = async (url) => {
      url = String(url); calls.push(url);
      if (url.includes("googleapis.com")) return gbReply({ items: [] });
      if (url.includes("/catalog/products/SER?")) return gbReply({ product: { relationships: [rel("D5", 6, "5"), rel("N5", 7, "5")] } });
      return gbReply({ products: [
        audibleProduct("D5", "Network Effect [Dramatized Adaptation]", "Martha Wells", { series: [{ asin: "SER", title: "Murderbot Diaries", sequence: "5" }] }),
        audibleProduct("N5", "Network Effect", "Martha Wells", { series: [{ asin: "SER", title: "Murderbot Diaries", sequence: "5" }] }),
      ] });
    };
    const res = fakeRes();
    await handleMetadataRequest(fakeReq("/api/metadata?kind=ebook&series=SER"), res);
    assert.equal(res.json.series, "Murderbot Diaries");
    assert.deepEqual(res.json.volumes.map((v) => [v.id, v.title]), [["N5", "Network Effect"]]);
  } finally { globalThis.fetch = realFetch; }
});

// Real ladders from Audible (2026-12-15). Audible lists them alphabetically, so
// the first one used to decide the genre (Thriller, Fantasy, Romance, Classics).
test("categoriesToGenre: the genre most ladders agree on wins", () => {
  const L = (...paths) => paths.map((p) => ({ ladder: p.split(" > ").map((name) => ({ name })) }));
  const cases = [
    ["Project Hail Mary", L(
      "Mystery, Thriller & Suspense > Thriller & Suspense > Suspense",
      "Science Fiction & Fantasy > Science Fiction > Adventure",
      "Science Fiction & Fantasy > Science Fiction > Hard Science Fiction",
      "Science Fiction & Fantasy > Science Fiction > Space Opera"), "Science Fiction", "Adventure"],
    ["All Systems Red", L(
      "Science Fiction & Fantasy > Fantasy",
      "Science Fiction & Fantasy > Science Fiction > Adventure",
      "Science Fiction & Fantasy > Science Fiction > Hard Science Fiction"), "Science Fiction", "Adventure"],
    ["Gideon the Ninth (tie → pattern order)", L(
      "LGBTQ+ > Romance",
      "Science Fiction & Fantasy > Fantasy",
      "Science Fiction & Fantasy > Fantasy > Epic",
      "Science Fiction & Fantasy > Science Fiction > Adventure",
      "Science Fiction & Fantasy > Science Fiction > Space Opera"), "Science Fiction", "Adventure"],
    ["The Night Circus", L(
      "Literature & Fiction > Genre Fiction > Literary Fiction",
      "Romance > Fantasy",
      "Science Fiction & Fantasy > Fantasy > Historical"), "Fantasy", "Historical"],
    ["Legends & Lattes", L(
      "Literature & Fiction > Classics",
      "Science Fiction & Fantasy > Fantasy > Action & Adventure",
      "Science Fiction & Fantasy > Fantasy > Gaslamp"), "Fantasy", "Gaslamp"],
  ];
  for (const [name, ladders, genre, subgenre] of cases) {
    assert.deepEqual(categoriesToGenre(ladders), { genre, subgenre }, name);
  }
  assert.deepEqual(categoriesToGenre([]), { genre: null, subgenre: null });
  assert.deepEqual(categoriesToGenre(undefined), { genre: null, subgenre: null });
});

// ---- store offer by ASIN (best way to get it) -------------------------------
test("offer=<ASIN> answers with the store's price and understood plans, and refuses anything else", async () => {
  const realFetch = globalThis.fetch;
  const urls = [];
  globalThis.fetch = async (url) => {
    urls.push(String(url));
    const body = { product: {
      asin: "B06WLMWF2S", is_buyable: true,
      price: { credit_price: 1, list_price: { base: 28.3799991607666, currency_code: "USD" } },
      plans: [{ plan_name: "US Minerva", start_date: "2020-07-02T00:00:00Z", end_date: "2099-12-31T00:00:00Z" }],
    } };
    return { ok: true, status: 200, json: async () => body };
  };
  try {
    const res = fakeRes();
    await handleMetadataRequest(fakeReq("/api/metadata?offer=B06WLMWF2S"), res);
    assert.equal(res.statusCode, 200);
    assert.deepEqual(res.json, { asin: "B06WLMWF2S", offer: { price: { amount: 28.38, currency: "USD" }, credit: true, included: ["audible_plus"] } });
    assert.match(urls[0], /\/catalog\/products\/B06WLMWF2S\?response_groups=price,product_plans/);

    const bad = fakeRes();
    await handleMetadataRequest(fakeReq("/api/metadata?offer=../../x"), bad);
    assert.equal(bad.statusCode, 400);
    assert.equal(urls.length, 1); // nothing was asked upstream
  } finally { globalThis.fetch = realFetch; }
});
