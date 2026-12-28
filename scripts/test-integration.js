// Integration test against the live Supabase project using throwaway accounts.
// Verifies: signup trigger, profile/book CRUD through user JWTs, RLS isolation
// between accounts, admin self-promotion prevention, app_settings access.
// Cleans up its test users afterwards (cascade removes all their data).
//
// Usage: node scripts/test-integration.js
import { authAdmin, findUserByEmail, loadEnv, assertNotProduction, rest as serviceRest } from "./common.js";

const { url: BASE } = loadEnv();
assertNotProduction("test-integration.js");
const ANON = process.env.VITE_SUPABASE_PUBLISHABLE_KEY;

let failures = 0;
const check = (label, ok, detail = "") => {
  console.log(`${ok ? "PASS" : "FAIL"}  ${label}${detail ? ` — ${detail}` : ""}`);
  if (!ok) failures++;
};

const TEST_A = "test-a@library-integration.test";
const TEST_B = "test-b@library-integration.test";
const PASSWORD = "test-password-1234";

async function deleteIfExists(email) {
  const u = await findUserByEmail(email);
  if (u) await authAdmin(`users/${u.id}`, { method: "DELETE" });
}

// Sign in as a user via the password grant; returns an authed REST helper.
async function signIn(email) {
  const r = await fetch(`${BASE}/auth/v1/token?grant_type=password`, {
    method: "POST",
    headers: { apikey: ANON, "Content-Type": "application/json" },
    body: JSON.stringify({ email, password: PASSWORD }),
  });
  const data = await r.json();
  if (!r.ok) throw new Error(`sign-in ${email}: ${JSON.stringify(data).slice(0, 200)}`);
  const jwt = data.access_token;
  const rest = async (path, { method = "GET", body, headers = {} } = {}) => {
    const resp = await fetch(`${BASE}/rest/v1/${path}`, {
      method,
      headers: {
        apikey: ANON, Authorization: `Bearer ${jwt}`,
        "Content-Type": "application/json", Prefer: "return=representation", ...headers,
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await resp.text();
    const parsed = text ? JSON.parse(text) : null;
    return { status: resp.status, data: parsed };
  };
  return { jwt, rest, userId: data.user.id };
}

// ---- setup: fresh test users (admin API auto-confirms email) ----
await deleteIfExists(TEST_A);
await deleteIfExists(TEST_B);
await authAdmin("users", { method: "POST", body: { email: TEST_A, password: PASSWORD, email_confirm: true } });
await authAdmin("users", { method: "POST", body: { email: TEST_B, password: PASSWORD, email_confirm: true } });
console.log("Created test users A and B\n");

const a = await signIn(TEST_A);
const b = await signIn(TEST_B);

// 1. Signup trigger created accounts rows
const acctA = await a.rest(`accounts?select=*&id=eq.${a.userId}`);
check("signup trigger created account row", acctA.data?.[0]?.email === TEST_A);
check("new account is not admin", acctA.data?.[0]?.is_admin === false);

// 2. A cannot read B's account
const acctCross = await a.rest(`accounts?select=*&id=eq.${b.userId}`);
check("A cannot see B's account row", acctCross.data?.length === 0);

// 3. A cannot self-promote to admin
const promote = await a.rest(`accounts?id=eq.${a.userId}`, { method: "PATCH", body: { is_admin: true } });
const acctAfter = await a.rest(`accounts?select=is_admin&id=eq.${a.userId}`);
check("A cannot self-promote to admin", acctAfter.data?.[0]?.is_admin === false, `patch status ${promote.status}`);

// 4. Profile creation (account_id defaults to auth.uid())
const profA = await a.rest("profiles", { method: "POST", body: { name: "Test Library", kind: "audiobook" } });
check("A creates a profile", profA.status === 201 && profA.data?.[0]?.account_id === a.userId);
const profileId = profA.data?.[0]?.id;

// 5. Book CRUD through the profile
const bookA = await a.rest("books", {
  method: "POST",
  body: { profile_id: profileId, title: "Test Book", author: "Tester", status: "read", rating: 4.5 },
});
check("A creates a book (half-star rating)", bookA.status === 201 && Number(bookA.data?.[0]?.rating) === 4.5);
const bookId = bookA.data?.[0]?.id;

const upd = await a.rest(`books?id=eq.${bookId}`, { method: "PATCH", body: { status: "dnf", dnf_reason: "test" } });
check("A updates own book", upd.status === 200 && upd.data?.[0]?.status === "dnf");

// 6. RLS isolation: B sees nothing of A's
const crossProfiles = await b.rest("profiles?select=*");
check("B sees zero profiles", crossProfiles.data?.length === 0);
const crossBooks = await b.rest("books?select=*");
check("B sees zero books", crossBooks.data?.length === 0);
const crossPatch = await b.rest(`books?id=eq.${bookId}`, { method: "PATCH", body: { title: "hacked" } });
check("B cannot modify A's book", (crossPatch.data?.length ?? 0) === 0);
const crossInsert = await b.rest("books", {
  method: "POST", body: { profile_id: profileId, title: "intruder" },
});
check("B cannot insert into A's profile", crossInsert.status === 403 || crossInsert.status === 401 || crossInsert.status === 400, `status ${crossInsert.status}`);

// 7. Legacy table: check exposure through anon/user keys
const legacy = await a.rest("audiobook_library?select=id&limit=1");
check("legacy table NOT readable by users (pending lock)", legacy.data?.length === 0 || legacy.status >= 400,
  legacy.data?.length ? "STILL EXPOSED — public_access policy needs dropping" : "");

// 8. app_settings readable, not writable by non-admin
const settings = await a.rest("app_settings?select=*");
check("app_settings readable", settings.status === 200 && settings.data?.length >= 2);
const settingsWrite = await a.rest("app_settings", { method: "POST", body: { key: "hack", value: true } });
check("app_settings not writable by non-admin", settingsWrite.status === 403 || settingsWrite.status === 401, `status ${settingsWrite.status}`);

// 9. rejected_recommendations + snapshots + goals + book_reads round-trip
const rej = await a.rest("rejected_recommendations", { method: "POST", body: { profile_id: profileId, title: "Bad Book" } });
check("rejected insert", rej.status === 201);
const nar = await a.rest("blocked_narrators", { method: "POST", body: { profile_id: profileId, name: "Some Narrator" } });
check("blocked narrator insert", nar.status === 201);
check("blocked narrator: same name in another case is a duplicate",
  (await a.rest("blocked_narrators", { method: "POST", body: { profile_id: profileId, name: "some narrator" } })).status === 409);
check("blocked narrator: B can't read A's", (await b.rest(`blocked_narrators?profile_id=eq.${profileId}`)).data?.length === 0);
check("blocked narrator: B can't add to A's", (await b.rest("blocked_narrators", { method: "POST", body: { profile_id: profileId, name: "X" } })).status === 403);
const goal = await a.rest("reading_goals", { method: "POST", body: { profile_id: profileId, year: 2026, goal_type: "books", target: 12 } });
check("goal insert", goal.status === 201);
const read = await a.rest("book_reads", { method: "POST", body: { book_id: bookId, date_finished: "2026-01-15" } });
check("book_reads insert", read.status === 201);
const snap = await a.rest("library_snapshots", { method: "POST", body: { profile_id: profileId, data: [] } });
check("snapshot insert", snap.status === 201);

// 9b. a new account starts with both kinds of email on
{
  const fresh = (await b.rest(`user_settings?account_id=eq.${b.userId}&select=settings`)).data?.[0]?.settings;
  check("a new account has both emails on", fresh?.alerts === true && fresh?.new_books === true, JSON.stringify(fresh));
}

// 10. user_settings upsert
const us = await a.rest("user_settings", {
  method: "POST", headers: { Prefer: "resolution=merge-duplicates,return=representation" },
  body: { account_id: a.userId, theme: "light" },
});
check("user_settings upsert", us.status === 201 || us.status === 200);

// 10b. merge_user_settings: a stale tab's save keeps what changed elsewhere
const merge = (who, account, patch) => who.rest("rpc/merge_user_settings", { method: "POST", body: { p_account: account, p_patch: patch } });
const settingsOf = async (who) => (await who.rest(`user_settings?account_id=eq.${who.userId}&select=theme,settings`)).data?.[0];
await merge(a, a.userId, { alerts: true, view: "cards" });
await serviceRest("rpc/merge_user_settings", { method: "POST", body: { p_account: a.userId, p_patch: { alerts: false } } });
const staleSave = await merge(a, a.userId, { view: "list" });
const merged = await settingsOf(a);
check("settings merge: a later save doesn't turn alerts back on",
  staleSave.status < 300 && merged?.settings?.alerts === false && merged?.settings?.view === "list" && merged?.theme === "light",
  JSON.stringify(merged));
await merge(b, b.userId, { view: "covers" });
const bs = (await settingsOf(b))?.settings;
check("settings merge: keeps what a new account starts with", bs?.view === "covers" && bs?.new_books === true, JSON.stringify(bs));
const crossMerge = await merge(b, a.userId, { alerts: true });
check("settings merge: B cannot write A's settings", crossMerge.status >= 400 && (await settingsOf(a))?.settings?.alerts === false, `status ${crossMerge.status}`);
check("settings merge: a patch that isn't an object is refused", (await merge(a, a.userId, [1])).status === 400);

// 11. mcp_tokens: RLS, column grants, and the single-library scoping property
// This is the only test that exercises the MCP's service-role data path against
// a real database, so it matters more than the unit suite: mcp-scope.js bypasses
// RLS entirely, and these checks are what prove the code-level scoping holds.
const { createHash, randomBytes } = await import("node:crypto");
const mintToken = () => {
  const raw = `alib_${randomBytes(32).toString("base64url")}`;
  return { raw, hash: createHash("sha256").update(raw).digest("hex") };
};

// A second library under the same account — the case a per-library token must
// not be able to cross.
const p2 = await a.rest("profiles", {
  method: "POST", headers: { Prefer: "return=representation" },
  body: { account_id: a.userId, name: "Second Library", kind: "audiobook" },
});
const profile2Id = p2.data?.[0]?.id;
check("A can create a second library", !!profile2Id, `status ${p2.status}`);
const b2 = await a.rest("books", {
  method: "POST", headers: { Prefer: "return=representation" },
  body: { profile_id: profile2Id, title: "Only In Library Two" },
});
const book2Id = b2.data?.[0]?.id;

const tokenA = mintToken();
const mint = await a.rest("mcp_tokens", {
  method: "POST", headers: { Prefer: "return=representation" },
  body: { account_id: a.userId, profile_id: profileId, name: "integration", token_prefix: tokenA.raw.slice(0, 13), token_hash: tokenA.hash },
});
check("A can mint a token for their own library", mint.status === 201, `status ${mint.status}`);
const tokenRowId = mint.data?.[0]?.id;

// The insert policy's WITH CHECK proves ownership of the bound library, so a
// token cannot be pointed at somebody else's from the start.
const bTokenForA = await b.rest("mcp_tokens", {
  method: "POST",
  body: { account_id: b.userId, profile_id: profileId, name: "steal", token_prefix: "alib_x", token_hash: "c".repeat(64) },
});
check("B cannot mint a token bound to A's library", bTokenForA.status >= 400, `status ${bTokenForA.status}`);
const bTokenAsA = await b.rest("mcp_tokens", {
  method: "POST",
  body: { account_id: a.userId, profile_id: profileId, name: "steal", token_prefix: "alib_x", token_hash: "d".repeat(64) },
});
check("B cannot mint a token as A", bTokenAsA.status >= 400, `status ${bTokenAsA.status}`);

const bSees = await b.rest("mcp_tokens?select=id");
check("B cannot see A's tokens", (bSees.data ?? []).length === 0, `${bSees.data?.length ?? "?"} rows`);

// Nothing here is anon-readable: share pages go through two functions.
// Easy mistake to make given the default-privileges grant, so guard it loudly.
const anonResp = await fetch(`${BASE}/rest/v1/mcp_tokens?select=id`, { headers: { apikey: ANON } });
const anonRows = anonResp.ok ? await anonResp.json() : [];
check("the anon key cannot read mcp_tokens at all", anonRows.length === 0,
  anonRows.length ? "EXPOSED — check RLS on mcp_tokens" : "");

// Column grants, not policy: nothing may repoint a live token or swap its hash.
const rename = await a.rest(`mcp_tokens?id=eq.${tokenRowId}`, { method: "PATCH", body: { name: "renamed" } });
check("A can rename their own token", rename.status === 204 || rename.status === 200, `status ${rename.status}`);
const rebind = await a.rest(`mcp_tokens?id=eq.${tokenRowId}`, { method: "PATCH", body: { profile_id: profile2Id } });
check("nobody can repoint a token at another library", rebind.status >= 400, `status ${rebind.status}`);
const rehash = await a.rest(`mcp_tokens?id=eq.${tokenRowId}`, { method: "PATCH", body: { token_hash: "e".repeat(64) } });
check("nobody can swap a token's hash", rehash.status >= 400, `status ${rehash.status}`);

// ---- the service-role path: drive the real handler with the real token ----
const { handleMcpRequest } = await import("../api/_lib/mcp-core.js");
// Drive the handler over a real HTTP server rather than a stub req/res pair.
// The SDK's Node transport wraps @hono/node-server, which converts a genuine
// IncomingMessage/ServerResponse into a Web Standard Request — a hand-rolled
// fake does not satisfy it and every call comes back 400 with an empty body.
// Vercel and the Vite dev middleware both hand over real objects, so this
// matches production; anything less tests the wrong thing.
const { createServer } = await import("node:http");
const mcpServer = createServer((req, res) =>
  handleMcpRequest(req, res, { supabaseUrl: BASE, secretKey: process.env.SUPABASE_SECRET_KEY }));
await new Promise((r) => mcpServer.listen(0, "127.0.0.1", r));
const MCP_ORIGIN = `http://127.0.0.1:${mcpServer.address().port}`;

const mcp = async (body, token) => {
  const r = await fetch(MCP_ORIGIN, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify(body),
  });
  const text = await r.text();
  return { status: r.status, body: text ? JSON.parse(text) : null };
};
const tool = async (name, args, token = tokenA.raw) => {
  const r = await mcp({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args ?? {} } }, token);
  const text = r.body?.result?.content?.[0]?.text;
  return { status: r.status, isError: !!r.body?.result?.isError, payload: r.body?.result?.isError ? text : (text ? JSON.parse(text) : null) };
};

const listed = await tool("list_books", {});
const titles = (listed.payload?.items ?? []).map((x) => x.title);
check("the token reads its own library", titles.includes("Test Book"), titles.join(", ") || "no rows");
check("the token cannot see the account's OTHER library", !titles.includes("Only In Library Two"));

const taste = await tool("get_taste_profile", {});
check("the connector is told the library's blocked narrators",
  JSON.stringify(taste.payload?.data?.blocked_narrators) === '["Some Narrator"]', JSON.stringify(taste.payload?.data?.blocked_narrators ?? taste.payload));

check("the connector is told what the library turned down",
  JSON.stringify(taste.payload?.data?.rejected) === '[{"title":"Bad Book","reason":null}]', JSON.stringify(taste.payload?.data?.rejected ?? taste.payload));

// Alerts: recording is what decides who sends, so it must return only new rows.
{
  const { supabaseDb } = await import("../api/_lib/alerts-core.js");
  const alertsDb = supabaseDb(BASE, process.env.SUPABASE_SECRET_KEY);
  const row = { book_id: bookId, kind: "available" };
  check("alerts: a new record is claimed", (await alertsDb.claim([row])).length === 1);
  const again = await alertsDb.claim([row, { ...row, kind: "hold_ready" }]);
  check("alerts: only the new one of two is claimed", again.length === 1 && again[0].kind === "hold_ready", JSON.stringify(again));
  await alertsDb.release([row]);
  const left = await alertsDb.sent([bookId]);
  check("alerts: a release takes back only its own kind", left.length === 1 && left[0].kind === "hold_ready", JSON.stringify(left));
  check("alerts: a shorter wait can be recorded", (await alertsDb.claim([{ ...row, kind: "wait_drop" }])).length === 1);
  await alertsDb.forget(bookId, ["available", "hold_ready"]);
  const kept = await alertsDb.sent([bookId]);
  check("alerts: forgetting is per kind, and says when each was sent", kept.length === 1 && kept[0].kind === "wait_drop" && !!kept[0].sent_at, JSON.stringify(kept));
  await alertsDb.forget(bookId, ["wait_drop"]);

  // New books: told once a library, by title and author.
  const news = { profile_id: profileId, book_key: "a new book, vol 1|some writer" };
  check("new books: a record is claimed once", (await alertsDb.claimNew([news])).length === 1 && (await alertsDb.claimNew([news])).length === 0);
  await alertsDb.releaseNew([news]);
  check("new books: a released record can be claimed again", (await alertsDb.claimNew([news])).length === 1);
  await alertsDb.releaseNew([news]);
  const seen = await a.rest("new_book_alerts?select=book_key");
  check("new books: the table is the server's alone", seen.status >= 400, `status ${seen.status}`);
  const shelf = await alertsDb.library(profileId);
  check("new books: the run reads the shelf, turned-down picks and blocked narrators",
    shelf.rows.some((r) => r.id === bookId) && shelf.rejected.includes("Bad Book") && shelf.blockedNarrators.includes("Some Narrator"), JSON.stringify(shelf).slice(0, 300));
  await a.rest("rpc/merge_user_settings", { method: "POST", body: { p_account: a.userId, p_patch: { new_books: true } } });
  check("new books: opting in to them alone is enough to be looked at", (await alertsDb.optedIn()).some((r) => r.account_id === a.userId));
  await alertsDb.setAlerts(a.userId, false);
  check("new books: the email's off link turns them off too", !(await alertsDb.optedIn()).some((r) => r.account_id === a.userId));
}

const crossRead = await tool("get_book", { book_id: book2Id });
check("reading a book from another library fails", crossRead.isError && /No such book/.test(crossRead.payload), String(crossRead.payload));
const crossWrite = await tool("update_books", { updates: [{ book_id: book2Id, patch: { rating: 1 } }] });
check("writing a book in another library fails", crossWrite.isError && /No such book/.test(crossWrite.payload), String(crossWrite.payload));
// And confirm nothing actually changed over there.
const untouched = await a.rest(`books?id=eq.${book2Id}&select=rating`);
check("the other library's book is untouched", untouched.data?.[0]?.rating == null);

// Connecting by signing in, against the real tables: the swaps rely on what a
// DELETE or a filtered PATCH returns.
{
  const { handleOauth } = await import("../api/_lib/oauth-core.js");
  const { createHash } = await import("node:crypto");
  const oauth = async (step, body, session) => {
    const res = { setHeader() {}, end(b) { this.body = b; } };
    await handleOauth({ method: "POST", url: "/", headers: { host: "audiolib.io", ...(session ? { authorization: `Bearer ${session}` } : {}) }, body }, res, step,
      { supabaseUrl: BASE, secretKey: process.env.SUPABASE_SECRET_KEY });
    return { status: res.statusCode, data: JSON.parse(res.body) };
  };
  const redirect_uri = "https://claude.ai/api/mcp/auth_callback", code_verifier = "v".repeat(43);
  const { client_id } = (await oauth("register", { client_name: "Integration", redirect_uris: [redirect_uri] })).data;
  const request = { response_type: "code", client_id, redirect_uri, code_challenge: createHash("sha256").update(code_verifier).digest("base64url"), code_challenge_method: "S256" };
  const theirs = await oauth("authorize", { request, allow: true, profile_id: profile2Id }, b.jwt);
  check("sign-in: B cannot hand over A's library", theirs.status === 400, JSON.stringify(theirs.data));
  const yes = await oauth("authorize", { request, allow: true, profile_id: profile2Id }, a.jwt);
  const code = yes.data.redirect && new URL(yes.data.redirect).searchParams.get("code");
  check("sign-in: the owner gets a code", !!code, JSON.stringify(yes.data));
  const seen = await a.rest("mcp_oauth_codes?select=code_hash");
  check("sign-in: codes can't be read by anyone signed in", seen.status >= 400, `status ${seen.status}`);
  const grant = { grant_type: "authorization_code", client_id, code, redirect_uri, code_verifier };
  const both = await Promise.all([oauth("token", grant), oauth("token", grant)]);
  const won = both.filter((r) => r.status === 200);
  check("sign-in: a code used twice at once works once", won.length === 1, both.map((r) => r.status).join());
  const first = won[0]?.data ?? {};
  const reach = await tool("list_books", {}, first.access_token);
  check("sign-in: the connection reaches only the library chosen",
    JSON.stringify((reach.payload?.items ?? []).map((x) => x.title)) === '["Only In Library Two"]', JSON.stringify(reach.payload?.items?.map((x) => x.title) ?? reach));
  const next = await oauth("token", { grant_type: "refresh_token", client_id, refresh_token: first.refresh_token });
  check("sign-in: it renews", next.status === 200, JSON.stringify(next.data));
  const old = await mcp({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }, first.access_token);
  check("sign-in: renewing ends the old token", old.status === 401, `status ${old.status}`);
  const swapRefresh = await a.rest(`mcp_tokens?oauth_client_id=not.is.null`, { method: "PATCH", body: { refresh_hash: "e".repeat(64) } });
  check("sign-in: nobody can swap a refresh token's hash", swapRefresh.status >= 400, `status ${swapRefresh.status}`);
  await a.rest("mcp_tokens?oauth_client_id=not.is.null", { method: "PATCH", body: { revoked_at: new Date().toISOString() } });
  const ended = await oauth("token", { grant_type: "refresh_token", client_id, refresh_token: next.data.refresh_token });
  check("sign-in: revoked means it can't renew", ended.data.error === "invalid_grant", JSON.stringify(ended.data));
}

const revoked = await a.rest(`mcp_tokens?id=eq.${tokenRowId}`, { method: "PATCH", body: { revoked_at: new Date().toISOString() } });
check("A can revoke their token", revoked.status === 204 || revoked.status === 200);
const afterRevoke = await mcp({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }, tokenA.raw);
check("a revoked token is refused", afterRevoke.status === 401, `status ${afterRevoke.status}`);

// Deleting the bound library cascades its tokens away.
const tokenB2 = mintToken();
await a.rest("mcp_tokens", {
  method: "POST",
  body: { account_id: a.userId, profile_id: profile2Id, name: "cascade", token_prefix: tokenB2.raw.slice(0, 13), token_hash: tokenB2.hash },
});
await a.rest(`profiles?id=eq.${profile2Id}`, { method: "DELETE" });
const orphan = await a.rest(`mcp_tokens?token_hash=eq.${tokenB2.hash}&select=id`);
check("deleting a library destroys its tokens", (orphan.data ?? []).length === 0);
const afterCascade = await mcp({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }, tokenB2.raw);
check("a token whose library is gone is refused", afterCascade.status === 401, `status ${afterCascade.status}`);

mcpServer.close();

// 11b. Recommendation feedback (20261230000000_recommendation_feedback.sql):
// a reason on a turned-down pick, and the events table, owner-only.
{
  const rej = await a.rest("rejected_recommendations", { method: "POST", body: { profile_id: profileId, title: "Turned Down" } });
  check("A turns a recommendation down", rej.status === 201);
  const why = await a.rest(`rejected_recommendations?profile_id=eq.${profileId}&title=ilike.turned%20down`, { method: "PATCH", body: { reason: "Too long" } });
  check("A adds a reason afterwards, matched without regard to case", why.data?.[0]?.reason === "Too long");
  const tooLong = await a.rest(`rejected_recommendations?profile_id=eq.${profileId}`, { method: "PATCH", body: { reason: "x".repeat(201) } });
  check("a reason over 200 characters is refused", tooLong.status >= 400, `status ${tooLong.status}`);

  const searchId = "22222222-2222-4222-8222-222222222222";
  const logged = await a.rest("recommendation_events", { method: "POST", body: [
    { profile_id: profileId, search_id: searchId, source: "search", title: "Shown Pick", rank: 0, model: "m", prompt_version: "v" },
    { profile_id: profileId, search_id: searchId, source: "search", title: "Added Pick", rank: 1, model: "m", prompt_version: "v" },
  ] });
  check("A logs the picks shown", logged.status === 201 && logged.data?.length === 2 && logged.data[0].outcome === "shown" && logged.data[0].verified === true);
  const eventId = logged.data?.[1]?.id;
  const out = await a.rest(`recommendation_events?id=eq.${eventId}`, { method: "PATCH", body: { outcome: "added", book_id: bookId } });
  check("A records what became of a pick", out.data?.[0]?.outcome === "added" && out.data?.[0]?.book_id === bookId);
  const joined = await a.rest(`recommendation_events?id=eq.${eventId}&select=outcome,books(rating,status)`);
  check("an event reads with the book it became", joined.data?.[0]?.books && "rating" in joined.data[0].books, JSON.stringify(joined.data).slice(0, 120));
  const bad = await a.rest("recommendation_events", { method: "POST", body: { profile_id: profileId, search_id: searchId, source: "search", title: "x", outcome: "loved" } });
  check("an unknown outcome is refused", bad.status >= 400, `status ${bad.status}`);

  const crossRead = await b.rest("recommendation_events?select=id");
  check("B sees none of A's recommendation events", crossRead.data?.length === 0);
  const crossWrite = await b.rest("recommendation_events", { method: "POST", body: { profile_id: profileId, search_id: searchId, source: "search", title: "intruder" } });
  check("B cannot log events into A's library", crossWrite.status >= 400, `status ${crossWrite.status}`);
  const crossPatch = await b.rest(`recommendation_events?id=eq.${eventId}`, { method: "PATCH", body: { outcome: "rejected" } });
  check("B cannot change A's events", (crossPatch.data?.length ?? 0) === 0);
  const anonEvents = await fetch(`${BASE}/rest/v1/recommendation_events?select=id`, { headers: { apikey: ANON } });
  const anonEventRows = anonEvents.ok ? await anonEvents.json() : [];
  check("the anon key cannot read recommendation events", anonEventRows.length === 0);
}

// 11c. Saved searches (20261231000000_recommendation_searches.sql): owner-only.
{
  const id = "33333333-3333-4333-8333-333333333333";
  const saved = await a.rest("recommendation_searches", { method: "POST", body: {
    id, profile_id: profileId, query: "space opera", filters: { maxLength: 600 }, headline: "Go!",
    picks: [{ title: "Hyperion", author: "Dan Simmons", why: "epic", catalog: { title: "Hyperion", asin: "B0HYP" } }],
  } });
  check("A saves a search with its picks", saved.status === 201 && saved.data?.[0]?.picks?.[0]?.title === "Hyperion");
  const again = await a.rest("recommendation_searches?on_conflict=id", { method: "POST", headers: { Prefer: "return=representation,resolution=merge-duplicates" }, body: {
    id, profile_id: profileId, query: "space opera", filters: {}, headline: "Again", picks: [],
  } });
  check("saving the same search again replaces it", again.data?.[0]?.headline === "Again" && again.data?.[0]?.picks?.length === 0, `status ${again.status}`);
  const notArray = await a.rest("recommendation_searches", { method: "POST", body: { id: "44444444-4444-4444-8444-444444444444", profile_id: profileId, query: "x", picks: { nope: true } } });
  check("picks must be a list", notArray.status >= 400, `status ${notArray.status}`);
  const empty = await a.rest("recommendation_searches", { method: "POST", body: { id: "55555555-5555-4555-8555-555555555555", profile_id: profileId, query: "" } });
  check("an empty query is refused", empty.status >= 400, `status ${empty.status}`);

  const crossRead = await b.rest("recommendation_searches?select=id");
  check("B sees none of A's searches", crossRead.data?.length === 0);
  const crossWrite = await b.rest("recommendation_searches", { method: "POST", body: { id: "66666666-6666-4666-8666-666666666666", profile_id: profileId, query: "intruder" } });
  check("B cannot save a search into A's library", crossWrite.status >= 400, `status ${crossWrite.status}`);
  const crossDelete = await b.rest(`recommendation_searches?id=eq.${id}`, { method: "DELETE" });
  check("B cannot delete A's search", (crossDelete.data?.length ?? 0) === 0);
  const anonSearches = await fetch(`${BASE}/rest/v1/recommendation_searches?select=id`, { headers: { apikey: ANON } });
  const anonSearchRows = anonSearches.ok ? await anonSearches.json() : [];
  check("the anon key cannot read saved searches", anonSearchRows.length === 0);
  const gone = await a.rest(`recommendation_searches?id=eq.${id}`, { method: "DELETE" });
  check("A forgets a search", gone.data?.length === 1);
}

// 12. StoryLib schema (plan R5): additive columns, names unique per kind,
// feedback brand, and the same mechanisms on an ebook library.
{
  const before = await a.rest(`profiles?id=eq.${profileId}&select=kind`);
  check("an existing library is an audiobook library", before.data?.[0]?.kind === "audiobook");
  const pageless = await a.rest(`books?id=eq.${bookId}&select=page_count`);
  check("an existing book has no page count", pageless.data?.[0]?.page_count === null);

  // Sharing is opt-in (20261229000000_opt_in_sharing.sql): anon reads neither
  // table, and the share functions answer only for a shared library.
  const anonGet = (path) => fetch(`${BASE}/rest/v1/${path}`, { headers: { apikey: ANON } }).then(async (r) => ({ ok: r.ok, body: await r.json().catch(() => null) }));
  const anonRpc = (fn) => fetch(`${BASE}/rest/v1/rpc/${fn}`, {
    method: "POST", headers: { apikey: ANON, "Content-Type": "application/json" },
    body: JSON.stringify({ p_id: profileId }),
  }).then((r) => r.json());
  const noRows = (r) => !r.ok || (Array.isArray(r.body) && r.body.length === 0);
  const anonProfiles = await anonGet("profiles?select=id");
  check("anon cannot list profiles", noRows(anonProfiles), JSON.stringify(anonProfiles.body).slice(0, 120));
  const anonBooks = await anonGet("books?select=id");
  check("anon cannot list books", noRows(anonBooks), JSON.stringify(anonBooks.body).slice(0, 120));
  const anonOne = await anonGet(`books?profile_id=eq.${profileId}&select=id`);
  check("anon cannot read a library's books by id", noRows(anonOne), JSON.stringify(anonOne.body).slice(0, 120));

  check("a library starts private", (await a.rest(`profiles?id=eq.${profileId}&select=shared`)).data?.[0]?.shared === false);
  check("shared_library answers null for a private library", (await anonRpc("shared_library")) === null);
  check("shared_library_kind answers null for a private library", (await anonRpc("shared_library_kind")) === null);

  await a.rest(`profiles?id=eq.${profileId}`, { method: "PATCH", body: { shared: true } });
  const sharedLib = await anonRpc("shared_library");
  check("shared_library returns a shared library and its books",
    sharedLib?.profile?.id === profileId && Array.isArray(sharedLib?.books) && sharedLib.books.some((b) => b.id === bookId),
    JSON.stringify(sharedLib).slice(0, 160));
  check("shared_library leaves out the account id", sharedLib?.profile && !("account_id" in sharedLib.profile));
  check("shared_library_kind returns the kind of a shared library", (await anonRpc("shared_library_kind")) === "audiobook");
  const stillNone = await anonGet("profiles?select=id");
  check("a shared library still can't be listed", noRows(stillNone), JSON.stringify(stillNone.body).slice(0, 120));

  await a.rest(`profiles?id=eq.${profileId}`, { method: "PATCH", body: { shared: false } });
  check("turning sharing off closes the page again", (await anonRpc("shared_library")) === null);

  // P-112: library name unique per kind
  const mk = (kind) => a.rest("profiles", { method: "POST", body: { name: "My Library", ...(kind ? { kind } : {}) } });
  const audio1 = await mk("audiobook");
  const ebook1 = await mk("ebook");
  const ebook2 = await mk("ebook");
  check("library name unique per kind", audio1.status === 201 && ebook1.status === 201 && ebook2.status === 409,
    `statuses ${audio1.status}, ${ebook1.status}, ${ebook2.status}`);
  check("the duplicate keeps the constraint name the app and MCP map", /duplicate/.test(ebook2.data?.message ?? "") &&
    /profiles_account_id_name_key/.test(ebook2.data?.message ?? ""), ebook2.data?.message);
  const badKind = await a.rest("profiles", { method: "POST", body: { name: "Vinyl", kind: "vinyl" } });
  check("an unknown kind is refused", badKind.status >= 400, `status ${badKind.status}`);
  // R9-02: the default is gone, so a forgotten kind fails instead of quietly
  // becoming an audiobook library.
  const noKind = await mk();
  check("a profile insert without kind is refused (R9-02)", noKind.status >= 400, `status ${noKind.status}`);

  // P-33: feedback brand. Users may insert feedback but not read it, so the
  // insert asks for nothing back (as ContactModal's does; asking for the row
  // would be refused) and the check reads it back with the service key.
  const tag = `r5-${Date.now()}`;
  const send = (body) => a.rest("feedback", { method: "POST", body, headers: { Prefer: "return=minimal" } });
  const fbAudio = await send({ email: TEST_A, message: `${tag} audiolib` });
  const fbStory = await send({ email: TEST_A, message: `${tag} storylib`, brand: "storylib" });
  const fb = await serviceRest(`feedback?message=like.${encodeURIComponent(tag)}*&select=message,brand&order=message`);
  check("feedback brand", fbAudio.status === 201 && fbStory.status === 201 && fb.length === 2 && fb[0].brand === null && fb[1].brand === "storylib",
    `statuses ${fbAudio.status}, ${fbStory.status}; ${JSON.stringify(fb)}`);
  const badBrand = await send({ email: TEST_A, message: `${tag} x`, brand: "evil" });
  check("an unknown feedback brand is refused by the check constraint", badBrand.status === 400 && /feedback_brand_check/.test(badBrand.data?.message ?? ""),
    `status ${badBrand.status} ${badBrand.data?.message ?? ""}`);
  await serviceRest(`feedback?message=like.${encodeURIComponent(tag)}*`, { method: "DELETE" });

  // R5-04: the round trip again, on an ebook library
  const ebookId = ebook1.data?.[0]?.id;
  const eb = await a.rest("books", { method: "POST", body: { profile_id: ebookId, title: "Ebook Test", author: "Tester", status: "read", rating: 4, page_count: 320 } });
  check("ebook: book insert with page_count", eb.status === 201 && eb.data?.[0]?.page_count === 320);
  const ebBookId = eb.data?.[0]?.id;
  const ebUpd = await a.rest(`books?id=eq.${ebBookId}`, { method: "PATCH", body: { status: "dnf", dnf_reason: "test" } });
  check("ebook: book update", ebUpd.status === 200 && ebUpd.data?.[0]?.status === "dnf");
  const zeroPages = await a.rest("books", { method: "POST", body: { profile_id: ebookId, title: "No Pages", page_count: 0 } });
  check("ebook: page_count must be positive", zeroPages.status >= 400, `status ${zeroPages.status}`);
  check("ebook: rejected insert", (await a.rest("rejected_recommendations", { method: "POST", body: { profile_id: ebookId, title: "Bad Ebook" } })).status === 201);
  check("ebook: pages goal insert", (await a.rest("reading_goals", { method: "POST", body: { profile_id: ebookId, year: 2026, goal_type: "pages", target: 5000 } })).status === 201);
  check("ebook: book_reads insert", (await a.rest("book_reads", { method: "POST", body: { book_id: ebBookId, date_finished: "2026-02-01" } })).status === 201);
  check("ebook: snapshot insert", (await a.rest("library_snapshots", { method: "POST", body: { profile_id: ebookId, data: [] } })).status === 201);
  const crossEbook = await b.rest(`books?profile_id=eq.${ebookId}&select=id`);
  check("ebook: B sees none of A's ebooks", (crossEbook.data ?? []).length === 0);
}

// ---- cleanup ----
await deleteIfExists(TEST_A);
await deleteIfExists(TEST_B);
const gone = await findUserByEmail(TEST_A);
check("\ncleanup: test users deleted", gone === null);

console.log(failures ? `\n${failures} FAILURE(S)` : "\nAll integration checks passed.");
process.exit(failures ? 1 : 0);
