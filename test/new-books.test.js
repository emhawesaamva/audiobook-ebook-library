// Emails about new books: whom a library follows, what counts as a new book
// by them, and that each is told once.
import test from "node:test";
import assert from "node:assert/strict";
import { followed, pickNew, bookKey, MAX_AUTHORS, MAX_PER_AUTHOR } from "../api/_lib/new-books.js";
import { newReleases } from "../api/_lib/metadata-core.js";
import { runAlerts, supabaseDb } from "../api/_lib/alerts-core.js";

const read = (title, author, extra = {}) => ({ id: title, title, author, status: "read", ...extra });

test("a library follows authors it rated well and series it has started", () => {
  const rows = [
    read("A1", "Martha Wells", { rating: 5 }), read("A2", "Martha Wells", { rating: 4 }),
    read("B1", "Loved One, Second Author", { loved: true }),
    read("C1", "Middling", { rating: 3 }),
    { id: "s", is_series: true, title: "The Saga" }, read("S1", "Series Writer", { parent_id: "s" }), { ...read("S2", "Series Writer", { parent_id: "s" }), status: "wanttoread" },
    { id: "g", is_series: true, title: "Given Up" }, read("G1", "Dropped", { parent_id: "g" }), { ...read("G2", "Dropped", { parent_id: "g" }), status: "dnf" },
    { id: "u", is_series: true, title: "Unstarted" }, { ...read("U1", "Untried", { parent_id: "u" }), status: "wanttoread" },
  ];
  assert.deepEqual(followed(rows), [
    { name: "Martha Wells", all: true, series: [] },
    { name: "Loved One", all: true, series: [] },
    { name: "Series Writer", all: false, series: ["the saga"] },
  ]);
  const many = Array.from({ length: 20 }, (_, i) => read(`T${i}`, `Author ${String.fromCharCode(65 + i)}`, { rating: 5 }));
  assert.equal(followed(many).length, MAX_AUTHORS);
});

test("what is told: not owned, turned down, blocked or for another age; a series follower hears only of the series", () => {
  const rel = (title, extra = {}) => ({ title, author: "W", asin: `B-${title}`, audience: null, ...extra });
  const saga = (t, position) => rel(t, { series: { title: "Saga", position } });
  const all = { name: "W", all: true, series: [] };
  const only = { name: "W", all: false, series: ["the saga"] };
  const rows = [{ id: "h", is_series: true, title: "Saga" }, read("Saga: One", "W"), read("Owned", "W"), read("Other Title", "W", { asin: "B-Same Asin" })];
  const titles = (list, who, ctx = {}) => pickNew(list, who, { rows, ...ctx }).map((r) => r.title);
  // Another volume of an owned series is new; another edition of an owned book is not.
  assert.deepEqual(titles([saga("Saga: Two", 2), saga("Saga: One", 1), rel("Owned: A Novel"), rel("Same Asin")], all), ["Saga: Two"]);
  assert.deepEqual(titles([saga("Saga: Two", 2), rel("Standalone")], only), ["Saga: Two"]);
  assert.deepEqual(titles([rel("No"), rel("Blocked", { narrator: "X, Bad Voice" }), rel("Yes")], all, { rejected: ["No"], blockedNarrators: ["bad voice"] }), ["Yes"]);
  assert.deepEqual(titles([rel("Adult"), rel("Kid", { audience: "children" })], all, { ageGroup: "children" }), ["Kid"]);
  assert.equal(titles(["a", "b", "c", "d", "e"].map((t) => rel(`New ${t}`)), all).length, MAX_PER_AUTHOR);
  assert.equal(bookKey({ title: "Café: One", author: "Zoë W, X" }), bookKey({ title: "Cafe - one", author: "Zoe W" }));
});

const NOW = Date.parse("2026-12-28T15:00:00Z");
const product = (title, extra = {}) => ({
  asin: `B-${title}`, title, authors: [{ name: "Agatha Christie" }], narrators: [{ name: "N" }], language: "english",
  content_type: "Product", runtime_length_min: 500, release_date: "2026-12-20", ...extra,
});
async function withCatalogue({ fresh, older = [], google = [] }, fn) {
  const real = globalThis.fetch;
  globalThis.fetch = async (url) => {
    const u = String(url);
    const body = u.includes("googleapis") ? { items: google } : u.includes("openlibrary") ? { docs: [] }
      : u.includes("sort_by=-ReleaseDate") ? { products: fresh } : u.includes("?title=")
        // As Audible does: no titles unless product_desc or media is asked for.
        ? { products: /product_desc|media/.test(u) ? older : older.map(({ title, ...p }) => p) } : { products: [] };
    return { ok: true, status: 200, json: async () => body };
  };
  try { return await fn(); } finally { globalThis.fetch = real; }
}

test("a new release is a new book by exactly that author, not whatever was listed lately", async () => {
  const fresh = [
    product("Really New"),
    product("Really New", { asin: "B2" }),
    product("Preorder", { release_date: "2027-01-05" }), product("Last Month", { release_date: "2026-11-20" }),
    product("Namesake", { authors: [{ name: "Agatha R. Christie" }] }),
    product("Anthology", { authors: ["Agatha Christie", "A", "B", "C"].map((name) => ({ name })) }),
    product("A Podcast", { content_type: "Podcast", runtime_length_min: undefined }), product("Short", { runtime_length_min: 40 }),
    product("Neuf", { language: "french" }), product("New One [Dramatized Adaptation]"), product("Tales Box Set"),
    product("Old Classic"), product("Poirot: Two"),
  ];
  const older = [
    product("Old Classic: A Poirot Mystery", { asin: "O1", release_date: "2012-01-01" }),
    product("Poirot: One", { asin: "O2", release_date: "2012-01-01" }),
    product("Really New", { asin: "O3", release_date: "2026-12-10" }), // another edition, as new
  ];
  const out = await withCatalogue({ fresh, older }, () => newReleases("Agatha Christie", "audiobook", NOW));
  assert.deepEqual(out.map((r) => [r.title, r.release_date]), [["Really New", "2026-12-20"], ["Poirot: Two", "2026-12-20"]]);
});

test("a new ebook needs Google Books to have it, from this year", async () => {
  const volume = (title, publishedDate) => ({ id: `g-${title}`, volumeInfo: { title, authors: ["Agatha Christie"], publishedDate } });
  const run = (google) => withCatalogue({ fresh: [product("Really New"), product("Audio Only")], google }, () => newReleases("Agatha Christie", "ebook", NOW));
  const [hit, ...rest] = await run([volume("Really New", "2026-12-18")]);
  assert.equal(rest.length, 0);
  assert.equal(hit.google_id, "g-Really New");
  assert.equal(hit.narrator, null);
  assert.deepEqual(await run([volume("Really New", "1999")]), []);
});

const ACCOUNT = "11111111-1111-4111-8111-111111111111";
function world({ settings = { new_books: true }, failSend = false, failLibrary = false, failClaim = false, told = [], profiles = [{ id: "p1", kind: "audiobook", age_group: "adult" }], releases } = {}) {
  const log = { mails: [], claimed: [], released: [], asked: [] };
  return { log, deps: {
    secret: "s", now: () => new Date(NOW),
    db: {
      optedIn: async () => [{ account_id: ACCOUNT, settings }], email: async () => "reader@example.com", profiles: async () => profiles,
      books: async () => [{ id: "w", profile_id: "p1", title: "Wanted", author: "A", status: "wanttoread" }], sent: async () => [],
      patchBook: async () => {}, claim: async (rows) => rows, release: async () => {}, forget: async () => {},
      library: async () => {
        if (failLibrary) throw new Error("down");
        return { rows: [read("Good", "Martha Wells", { rating: 5 })], rejected: [], blockedNarrators: [] };
      },
      claimNew: async (rows) => {
        if (failClaim) throw new Error("down");
        const added = rows.filter((r) => !told.includes(r.book_key)); log.claimed.push(...added); return added;
      },
      releaseNew: async (rows) => { log.released.push(...rows); },
    },
    availability: async () => ({ owned: true, available: true }),
    newReleases: async (name, kind) => {
      log.asked.push(`${kind}:${name}`);
      return releases ?? [{ title: "Newest", author: "Martha Wells", asin: "B0NEW", series: { title: "Murderbot", position: 9 }, audience: null }];
    },
    send: async (m) => { if (failSend) throw new Error("refused"); log.mails.push(m); },
  } };
}
const KEY = "newest|martha wells";

test("a new book is emailed without a library card, once, with a link and what series it is in", async () => {
  const w = world();
  assert.deepEqual(await runAlerts(w.deps), { accounts: 1, checked: 0, emails: 1, alerts: 0, new_books: 1, failed: 0 });
  const [mail] = w.log.mails;
  assert.equal(mail.subject, "New from Martha Wells: Newest");
  assert.match(mail.text, /- Newest, Martha Wells \(Murderbot #9\)\n {2}https:\/\/www\.audible\.com\/pd\/B0NEW/);
  assert.doesNotMatch(mail.text, /Libraries are checked/);
  assert.deepEqual(w.log.claimed, [{ profile_id: "p1", book_key: KEY }]);

  const again = world({ told: [KEY] });
  assert.equal((await runAlerts(again.deps)).emails, 0);
});

test("new books share the library's email, and neither holds the other back", async () => {
  const settings = { new_books: true, alerts: true, libby_key: "spl" };
  const both = world({ settings });
  const out = await runAlerts(both.deps);
  assert.deepEqual([out.emails, out.alerts, out.new_books], [1, 1, 1]);
  assert.equal(both.log.mails[0].subject, "1 book you want can be borrowed, and 1 new book from authors you like");

  for (const trouble of [{ failLibrary: true }, { failClaim: true }]) {
    const w = world({ settings, ...trouble });
    const r = await runAlerts(w.deps);
    assert.deepEqual([r.emails, r.alerts, r.new_books, r.failed], [1, 1, 0, 1]);
  }
  // Switched off, nobody is asked about.
  const off = world({ settings: { alerts: true, libby_key: "spl" } });
  await runAlerts(off.deps);
  assert.deepEqual(off.log.asked, []);
});

test("an email that fails takes the record back; two libraries on one site get one line", async () => {
  const w = world({ failSend: true });
  assert.equal((await runAlerts(w.deps)).failed, 1);
  assert.deepEqual(w.log.released, [{ profile_id: "p1", book_key: KEY }]);

  const two = world({ profiles: [{ id: "p1", kind: "audiobook" }, { id: "p2", kind: "audiobook" }] });
  assert.equal((await runAlerts(two.deps)).new_books, 1);
  assert.equal(two.log.claimed.length, 2);
  assert.deepEqual(two.log.asked, ["audiobook:Martha Wells"]); // asked once
});

test("the whole shelf is read, however long, before anything is called new", async () => {
  const urls = [];
  const db = supabaseDb("https://x.supabase.co", "k", async (url) => {
    urls.push(String(url));
    const n = !url.includes("/books?") ? 0 : url.includes("offset=0") ? 1000 : 5;
    return { ok: true, status: 200, json: async () => Array.from({ length: n }, (_, i) => ({ id: i })) };
  });
  assert.equal((await db.library("p1")).rows.length, 1005);
  assert.match(urls[1], /offset=1000/);
});
