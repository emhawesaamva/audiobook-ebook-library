// The MCP server for an ebook library at storylib.io (plan R7). The audiobook
// server is snapshotted by test/contract-snapshots.test.js and
// test/mcp-core.test.js; this file snapshots the ebook surface into
// test/fixtures/ebook/, calls every tool on a seed ebook library, and checks
// the host and kind rules (R7-01, R7-03). Run: npm test
//
// Offline: globalThis.fetch is stubbed throughout.
import test from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { buildServer, brandFromHost, handleMcpRequest, hashToken } from "../api/_lib/mcp-core.js";
import { makeScope } from "../api/_lib/mcp-scope.js";
import { mcpSurface } from "../api/_lib/mcp-tools.js";
import { brandConfig } from "../src/brand/index.js";
import { matchSnapshot } from "./helpers/snapshot.js";

const DIR = fileURLToPath(new URL("./fixtures/ebook/", import.meta.url));
const snap = (name, value) => matchSnapshot(DIR, name, value);

const ENV = { supabaseUrl: "https://example.supabase.co", secretKey: "service-key" };
const PROFILE = "11111111-1111-4111-8111-111111111111";
const ACCOUNT = "33333333-3333-4333-8333-333333333333";
const SERIES = "55555555-5555-4555-8555-555555555555";
const STORYLIB = brandConfig("storylib");

// The R6-07 words: none may reach an ebook client.
const LEAK = /\b(listen\w*|audiobooks?|narrat\w*|audible|AudioLib|hours?|runtime|duration\w*)\b/i;
const leaks = (value) => [...new Set(JSON.stringify(value).match(new RegExp(LEAK.source, "gi")) ?? [])];

// ---- a seed ebook library ---------------------------------------------------

const id = (n) => `44444444-4444-4444-8444-${String(n).padStart(12, "0")}`;
const ROWS = [
  { id: id(1), title: "Piranesi", author: "Susanna Clarke", genre: "Fantasy", status: "read", rating: 5, loved: true,
    page_count: 272, date_finished: "2026-02-01", reread_count: 1, goodreads_rating: 4.2 },
  { id: id(2), title: "The Martian", author: "Andy Weir", genre: "Science Fiction", status: "reading", page_count: 384, progress_percent: 40 },
  { id: id(3), title: "Dune", author: "Frank Herbert", genre: "Science Fiction", status: "dnf", rating: 2, dnf_reason: "Slow", page_count: 688 },
  { id: SERIES, title: "The Murderbot Diaries", author: "Martha Wells", genre: "Science Fiction", is_series: true },
  { id: id(4), title: "All Systems Red", author: "Martha Wells", status: "read", rating: 4, parent_id: SERIES, series_position: 1,
    page_count: 160, date_finished: "2026-03-01", queue_position: null },
  { id: id(5), title: "Artificial Condition", author: "Martha Wells", status: "wanttoread", parent_id: SERIES, series_position: 2,
    page_count: 158, queue_position: 1 },
].map((b) => ({
  profile_id: PROFILE, loved: false, is_series: false, parent_id: null, tags: [], reread_count: 0,
  created_at: "2026-01-01T00:00:00Z", narrator: null, duration_minutes: null, ...b,
}));

const GOOGLE_VOLUME = {
  id: "gbPiranesi", volumeInfo: {
    title: "Jonathan Strange & Mr Norrell", authors: ["Susanna Clarke"], publishedDate: "2004", pageCount: 1024,
    industryIdentifiers: [{ type: "ISBN_13", identifier: "9781582346038" }], averageRating: 4.1, ratingsCount: 300,
    description: "A novel of magic.", categories: ["Fiction / Fantasy"],
  },
};

// Answers PostgREST and every upstream the ebook tools call; records writes.
function stub() {
  const writes = [];
  globalThis.fetch = async (url, init = {}) => {
    const u = String(url);
    const method = init.method ?? "GET";
    if (method !== "GET" && u.includes("/rest/v1/")) writes.push({ url: u, method, body: init.body ? JSON.parse(init.body) : null });
    let reply = [];
    if (u.includes("/rest/v1/profiles")) reply = [{ id: PROFILE, name: "Sam's Shelf", age_group: "adult", account_id: ACCOUNT, kind: "ebook", shared: true, created_at: "2026-01-01T00:00:00Z" }];
    else if (u.includes("/rest/v1/books")) {
      if (method === "POST") reply = (JSON.parse(init.body)).map((r, i) => ({ id: id(100 + i), ...r }));
      else if (method === "PATCH") reply = [{ ...ROWS[0], ...JSON.parse(init.body) }];
      else if (/[?&]offset=(?!0\b)/.test(u)) reply = [];
      else if (/[?&]id=eq\./.test(u)) reply = ROWS.filter((b) => u.includes(`id=eq.${b.id}`));
      else if (u.includes("queue_position=not.is.null")) reply = ROWS.filter((b) => b.queue_position != null);
      else reply = ROWS;
    } else if (u.includes("/rest/v1/user_settings")) reply = [{ settings: { libby_key: "lapl", kindle_unlimited_subscriber: true } }];
    else if (u.includes("/rest/v1/app_settings")) reply = [{ value: "storylib-20" }];
    else if (u.includes("/rest/v1/book_reads")) reply = [];
    else if (u.includes("googleapis.com")) reply = { items: [GOOGLE_VOLUME] };
    else if (u.includes("openlibrary.org")) reply = { docs: [] };
    else if (u.includes("audible.com")) reply = u.includes("relationships")
      ? { product: { title: "The Murderbot Diaries", relationships: [] } }
      : { products: [] };
    else if (u.includes("overdrive.com")) reply = { items: [{ title: "Piranesi", firstCreatorName: "Susanna Clarke", isOwned: true, isAvailable: false, ownedCopies: 3, holdsCount: 9, estimatedWaitDays: 21 }] };
    const body = JSON.stringify(reply);
    return { ok: true, status: 200, headers: new Map([["content-range", "0-0/0"]]), text: async () => body, json: async () => JSON.parse(body) };
  };
  return writes;
}

const ebookScope = (over = {}) =>
  makeScope({ ...ENV, brand: STORYLIB }, { accountId: ACCOUNT, profileId: PROFILE, tokenId: "tok", canWrite: true, kind: "ebook", ...over });

async function connected(scope, brand, fn) {
  const server = buildServer(scope, brand);
  const client = new Client({ name: "ebook-test", version: "0.0.0" });
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await server.connect(serverSide);
  await client.connect(clientSide);
  try { return await fn(client); } finally { await client.close(); await server.close(); }
}
const call = async (client, name, args = {}) => {
  const r = await client.callTool({ name, arguments: args });
  assert.ok(!r.isError, `${name}: ${r.content?.[0]?.text}`);
  return JSON.parse(r.content[0].text);
};

// ---- the surface -----------------------------------------------------------------

test("R7-02 the ebook MCP handshake, tools/list and prompts/list", async () => {
  stub();
  await connected(ebookScope(), STORYLIB, async (client) => {
    const surface = {
      initialize: { serverInfo: client.getServerVersion(), capabilities: client.getServerCapabilities() },
      instructions: client.getInstructions(),
      tools: await client.listTools(),
      prompts: await client.listPrompts(),
    };
    assert.equal(surface.initialize.serverInfo.name, "storylib");
    assert.equal(surface.initialize.serverInfo.websiteUrl, "https://storylib.io");
    assert.deepEqual(leaks(surface), []);
    // Tool names do not change.
    assert.deepEqual(surface.tools.tools.map((t) => t.name), mcpSurface().tools.map((t) => t.name));
    snap("mcp-initialize", surface.initialize);
    snap("mcp-instructions", surface.instructions);
    snap("mcp-tools-list", surface.tools);
    snap("mcp-prompts-list", surface.prompts);
  });
});

test("R7-02 ebook schemas come from the ebook field list", () => {
  const tools = new Map(mcpSurface({ kind: "ebook" }).tools.map((t) => [t.name, t.inputSchema]));
  const bookProps = tools.get("add_books").properties.books.items.properties;
  assert.ok("page_count" in bookProps && !("narrator" in bookProps) && !("duration_minutes" in bookProps));
  assert.deepEqual(bookProps.source.enum, ["goodreads", "libby", "storygraph", "other"]);
  assert.ok("series_id" in bookProps, "tool-specific properties are kept");
  assert.ok("page_count" in tools.get("update_books").properties.updates.items.properties.patch.properties);
  assert.ok("page_count" in tools.get("create_series").properties.volumes.items.properties);
  const list = tools.get("list_books").properties;
  assert.ok(!("narrator" in list));
  assert.ok(list.sort.enum.includes("length") && !list.sort.enum.includes("duration"));
  assert.ok("series_asin" in tools.get("get_series_volumes").properties, "the parameter name is kept");
});

// ---- every tool on the seed library ------------------------------------------------

test("R7-02 every read tool on an ebook library: ebook fields, Kindle links, no audiobook words", async () => {
  stub();
  await connected(ebookScope(), STORYLIB, async (client) => {
    const out = {};
    out.get_taste_profile = await call(client, "get_taste_profile");
    out.get_library = await call(client, "get_library");
    out.list_books = await call(client, "list_books", { sort: "length", limit: 3 });
    out.get_book = await call(client, "get_book", { book_id: id(1) });
    out.list_series = await call(client, "list_series");
    out.get_up_next = await call(client, "get_up_next");
    out.get_stats = await call(client, "get_stats", { year: 2026 });
    out.get_shelves = await call(client, "get_shelves");
    out.search_catalog = await call(client, "search_catalog", { query: "Jonathan Strange Susanna Clarke", limit: 1 });
    out.check_availability = await call(client, "check_availability", { books: [{ title: "Piranesi", author: "Susanna Clarke" }] });
    out.prompt = await client.getPrompt({ name: "recommend_from_my_library", arguments: { count: "3" } });

    const block = out.get_taste_profile.prompt_block;
    assert.match(block, /^=== Reader profile: "Sam's Shelf"/);
    assert.match(block, /\nREADING NOW: The Martian — Andy Weir \(40%\)/);
    assert.match(block, /Present each pick with its Kindle link/);
    assert.equal("top_narrators" in out.get_taste_profile.data, false);
    // Finished books, each counted once (the same rule as AudioLib's hours).
    assert.equal(out.get_taste_profile.data.counts.pages_read, 272 + 160);

    assert.deepEqual(out.get_library.settings, { libby_key: "lapl", kindle_unlimited_subscriber: true, note: "Libby settings are account-wide, not per library." });
    // The seed library is shared; a private one has no URL (mcp-core.test.js).
    assert.equal(out.get_library.shared, true);
    assert.equal(out.get_library.share_url, `https://storylib.io/share/${PROFILE}`);

    assert.deepEqual(out.list_books.items.map((b) => b.title), ["Dune", "The Martian", "Piranesi"]);
    assert.equal(out.list_books.items[0].page_count, 688);

    assert.equal(out.get_stats.pages_ever, 272 + 160);
    assert.deepEqual(out.get_stats.longest, { title: "Piranesi", pages: 272 });
    assert.equal("top_narrators" in out.get_stats || "hours_ever" in out.get_stats, false);

    const pick = out.search_catalog.results[0];
    assert.equal(out.search_catalog.source, "google_books");
    assert.match(pick.kindle_url, /^https:\/\/www\.amazon\.com\/s\?k=.*&i=digital-text&tag=storylib-20$/);
    assert.match(pick.libby_url, /\/search\/lapl\/search\/scope-auto\/books\//);
    assert.equal("audible_url" in pick, false);

    // Authors only, from the ebook catalogue, with Kindle links.
    assert.ok(out.get_shelves.shelves.length > 0);
    for (const s of out.get_shelves.shelves) {
      assert.equal(s.by, "author");
      for (const b of s.books) assert.ok("page_count" in b && b.kindle_url && !("narrator" in b) && !("audible_url" in b));
    }

    const avail = out.check_availability.results[0];
    assert.equal(avail.library_owns, true);
    assert.match(avail.kindle_url, /i=digital-text/);
    assert.match(out.check_availability.next_step, /^Present each with its links and wait/);

    assert.match(out.prompt.messages[0].content.text, /suggest 3 ebooks I'd love\..*Kindle and Libby links\.$/s);

    for (const [k, v] of Object.entries(out)) assert.deepEqual(leaks(v), [], k);
    snap("mcp-get-taste-profile", out.get_taste_profile);
    snap("mcp-get-stats-2026", out.get_stats);
    snap("mcp-search-catalog", out.search_catalog);
  });
});

test("R7-02 ebook writes keep page_count, drop audiobook fields and never stamp audible", async () => {
  const writes = stub();
  await connected(ebookScope(), STORYLIB, async (client) => {
    await call(client, "add_books", { books: [{ title: "Babel", author: "R. F. Kuang", page_count: 560, narrator: "X", duration_minutes: 900, status: "wanttoread" }] });
    await call(client, "update_books", { updates: [{ book_id: id(1), patch: { page_count: 300, narrator: "Y" } }] });
    await call(client, "add_books", { books: [{ title: "Jonathan Strange & Mr Norrell" }], enrich: true });
    const reread = await call(client, "log_reread", { book_id: id(1) });
    // Piranesi (272 pages) had one re-read; this makes two, so three reads.
    assert.equal(reread.pages_read, 272 * 3);
    assert.equal("listened_minutes" in reread, false);
    const borrowed = await call(client, "mark_borrowed", { book_id: id(2), today: "2026-12-14" });
    assert.equal(borrowed.next_step, "The hold is cleared and it's marked as being read.");
  });
  const [added, patched, enriched] = writes;
  assert.equal(added.body[0].page_count, 560);
  assert.equal("narrator" in added.body[0] || "duration_minutes" in added.body[0], false);
  assert.deepEqual(patched.body, { page_count: 300 });
  assert.equal(enriched.body[0].page_count, 1024, "enrich fills from the ebook catalogue");
  assert.equal("source" in enriched.body[0], false, "and stamps no source");
});

test("R7-02 the ebook check_availability with no library code points to Kindle links", async () => {
  stub();
  globalThis.fetch = ((inner) => async (url, init) => (String(url).includes("user_settings")
    ? { ok: true, status: 200, headers: new Map(), text: async () => "[]", json: async () => [] }
    : inner(url, init)))(globalThis.fetch);
  await connected(ebookScope(), STORYLIB, async (client) => {
    const out = await call(client, "check_availability", { books: [{ title: "Piranesi" }] });
    assert.equal(out.needs, "library_key");
    assert.match(out.next_step, /present the Kindle links on their own\.$/);
    assert.deepEqual(leaks(out), []);
  });
});

// ---- host and kind (R7-01, R7-03) ------------------------------------------------

test("R7-01 the brand comes from the host", () => {
  assert.equal(brandFromHost("storylib.io").id, "storylib");
  assert.equal(brandFromHost("www.storylib.io").id, "storylib");
  assert.equal(brandFromHost("audiolib.io").id, "audiolib");
  assert.equal(brandFromHost("library-git-x-emhost.vercel.app").id, "audiolib");
  assert.equal(brandFromHost(undefined).id, "audiolib");
});

function fakeReq(headers = {}) {
  return { method: "POST", headers, body: { jsonrpc: "2.0", id: 1, method: "ping" }, on() {}, [Symbol.asyncIterator]: async function* () {} };
}
function fakeRes() {
  return {
    statusCode: 200, headers: {}, body: "",
    setHeader(k, v) { this.headers[k.toLowerCase()] = v; },
    getHeader(k) { return this.headers[k.toLowerCase()]; },
    writeHead(code) { this.statusCode = code; return this; },
    write(c) { this.body += c; return true; },
    end(c) { if (c) this.body += c; },
    on() {},
  };
}
const RAW = `alib_${"b".repeat(43)}`;
function stubToken(kind) {
  const calls = [];
  globalThis.fetch = async (url, init = {}) => {
    calls.push({ url: String(url), headers: init.headers ?? {} });
    const u = String(url);
    const reply = u.includes("mcp_tokens")
      ? [{ id: "tok", account_id: ACCOUNT, profile_id: PROFILE, token_hash: hashToken(RAW), can_write: true }]
      : u.includes("profiles")
        ? [{ id: PROFILE, name: "Shelf", age_group: "adult", account_id: ACCOUNT, kind }]
        : [];
    const body = JSON.stringify(reply);
    return { ok: true, status: 200, headers: new Map(), text: async () => body, json: async () => JSON.parse(body) };
  };
  return calls;
}

test("P-104 kind mismatch", async () => {
  // An ebook token at audiolib.io: 401 naming StoryLib's endpoint.
  stubToken("ebook");
  const a = fakeRes();
  await handleMcpRequest(fakeReq({ host: "audiolib.io", authorization: `Bearer ${RAW}` }), a, ENV);
  assert.equal(a.statusCode, 401);
  assert.equal(JSON.parse(a.body).error, "This token belongs to a StoryLib library — connect it at https://storylib.io/api/mcp");
  assert.match(a.getHeader("www-authenticate"), /^Bearer realm="audiolib\.io", resource_metadata="[^"]+", error="invalid_token", error_description="This token belongs to a StoryLib library — connect it at https:\/\/storylib\.io\/api\/mcp"$/);

  // An audiobook token at storylib.io: 401 naming AudioLib's.
  stubToken(null);
  const b = fakeRes();
  await handleMcpRequest(fakeReq({ host: "storylib.io", authorization: `Bearer ${RAW}` }), b, ENV);
  assert.equal(b.statusCode, 401);
  assert.match(JSON.parse(b.body).error, /AudioLib library — connect it at https:\/\/audiolib\.io\/api\/mcp$/);
  assert.match(b.getHeader("www-authenticate"), /^Bearer realm="storylib\.io"/);
});

test("R7-01 storylib.io's challenge and User-Agent are StoryLib's", async () => {
  const calls = stubToken("ebook");
  const bare = fakeRes();
  await handleMcpRequest(fakeReq({ host: "storylib.io" }), bare, ENV);
  assert.equal(bare.getHeader("www-authenticate"), 'Bearer realm="storylib.io", resource_metadata="https://storylib.io/.well-known/oauth-protected-resource/api/mcp", scope="library"');
  const res = fakeRes();
  await handleMcpRequest(fakeReq({ host: "storylib.io", authorization: `Bearer ${RAW}` }), res, ENV);
  assert.notEqual(res.statusCode, 401, "a matching token is let through");
  assert.ok(calls.length && calls.every((c) => c.headers["User-Agent"] === "storylib.io/1.0 (+https://storylib.io)"));
});

// ---- the parity rows (docs/storylib/parity-checklist.md) -----------------------------------

const surfaceOf = (brand, scope) => connected(scope, brand, async (client) => ({
  serverInfo: client.getServerVersion(), instructions: client.getInstructions(),
  tools: (await client.listTools()).tools, prompts: (await client.listPrompts()).prompts,
}));

test("P-99 storylib identity", async () => {
  stub();
  const { serverInfo } = await surfaceOf(STORYLIB, ebookScope());
  assert.equal(serverInfo.name, "storylib");
  assert.equal(serverInfo.title, "StoryLib");
  assert.ok(serverInfo.icons.every((i) => i.src.startsWith("https://storylib.io/")));
});

test("P-100 ebook instructions", async () => {
  stub();
  const { instructions } = await surfaceOf(STORYLIB, ebookScope());
  assert.match(instructions, /^This server is one person's ebook library\./);
  assert.match(instructions, /present each pick with its Kindle and Libby links\./);
  assert.deepEqual(leaks(instructions), []);
});

test("P-101 tool and prompt names", async () => {
  stub();
  const e = await surfaceOf(STORYLIB, ebookScope());
  const a = await surfaceOf(brandConfig("audiolib"), makeScope(ENV, { accountId: ACCOUNT, profileId: PROFILE, tokenId: "tok", canWrite: true }));
  assert.equal(e.tools.length, 22);
  assert.deepEqual(e.tools.map((t) => t.name), a.tools.map((t) => t.name));
  assert.deepEqual(e.prompts.map((p) => p.name), a.prompts.map((p) => p.name));
});

test("P-102 ebook tools list", async () => {
  stub();
  const { tools } = await surfaceOf(STORYLIB, ebookScope());
  assert.deepEqual(leaks(tools), []);
  assert.match(tools.find((t) => t.name === "search_catalog").description, /^Look a book up in the ebook catalogue\./);
  snap("mcp-tools-list", { tools });
});

test("P-103 ebook enrichment", async () => {
  const writes = stub();
  await connected(ebookScope(), STORYLIB, (client) => call(client, "add_books", { books: [{ title: "Jonathan Strange & Mr Norrell" }], enrich: true }));
  const [row] = writes[0].body;
  assert.equal(row.page_count, 1024);
  assert.equal(row.year, 2004);
  assert.equal(row.goodreads_rating, 4.1);
  assert.equal("source" in row || "narrator" in row, false);
});
