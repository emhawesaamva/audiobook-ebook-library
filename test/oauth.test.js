// Connecting an assistant by signing in: who may be sent where, that a code
// and a refresh token each work once, and what a connection can reach.
import test, { beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import {
  handleOauth, checkRequest, makeClientId, readClientId, redirectAllowed, protectedResource, authorizationServer,
  CODE_TTL_MS, ACCESS_TTL_S, REFRESH_TTL_MS, REUSE_GRACE_MS,
} from "../api/_lib/oauth-core.js";
import { brandConfig } from "../src/brand/index.js";
import { rememberConnect, takeConnect } from "../src/lib/connect.js";

const SECRET = "service-secret";
const USER = "11111111-1111-4111-8111-111111111111";
const LIB = "22222222-2222-4222-8222-222222222222";
const EBOOKS = "33333333-3333-4333-8333-333333333333";
const THEIRS = "44444444-4444-4444-8444-444444444444";
const CLAUDE = "https://claude.ai/api/mcp/auth_callback";
const VERIFIER = "a".repeat(50);
const sha = (s, as = "hex") => createHash("sha256").update(s).digest(as);
const AUDIO = brandConfig("audiolib");

// A small stand-in for the two tables, answering the filters oauth-core uses.
let codes, tokens, clock, real, log;
beforeEach(() => {
  codes = []; tokens = []; clock = Date.parse("2026-12-28T12:00:00Z"); log = [];
  real = { fetch: globalThis.fetch, error: console.error };
  globalThis.fetch = async (url, init = {}) => {
    const u = new URL(url), method = init.method ?? "GET", body = init.body ? JSON.parse(init.body) : null;
    const json = (d, ok = true) => ({ ok, status: ok ? 200 : 401, json: async () => d });
    if (u.pathname === "/auth/v1/user") return init.headers.Authorization === "Bearer session" ? json({ id: USER }) : json({}, false);
    const table = u.pathname.split("/").pop();
    if (table === "profiles") {
      const all = [{ id: LIB, account_id: USER, kind: "audiobook" }, { id: EBOOKS, account_id: USER, kind: "ebook" }, { id: THEIRS, account_id: "x", kind: "audiobook" }];
      return json(all.filter((p) => u.searchParams.get("id") === `eq.${p.id}` && u.searchParams.get("account_id") === `eq.${p.account_id}`));
    }
    const rows = table === "mcp_oauth_codes" ? codes : tokens;
    if (method === "POST") { const row = { id: `t${rows.length + 1}`, revoked_at: null, ...body }; rows.push(row); return json([row]); }
    const hit = rows.filter((r) => [...u.searchParams].every(([k, v]) => {
      if (k === "select" || k === "limit") return true;
      if (k === "or") return v.slice(1, -1).split(",").some((c) => { const [f, , x] = c.split("."); return r[f] === x; });
      if (v === "is.null") return r[k] == null;
      if (v.startsWith("lt.")) return r[k] < v.slice(3);
      return r[k] === v.slice(3);
    }));
    if (method === "DELETE") { for (const r of hit) rows.splice(rows.indexOf(r), 1); return json(hit); }
    if (method === "PATCH") for (const r of hit) Object.assign(r, body);
    return json(hit.map((r) => ({ ...r })));
  };
  console.error = (m) => log.push(m);
});
afterEach(() => { globalThis.fetch = real.fetch; console.error = real.error; });

async function call(step, { method = "POST", body, form, query = "", host = "audiolib.io", session } = {}) {
  const res = { headers: {}, setHeader(k, v) { this.headers[k.toLowerCase()] = v; }, end(b) { this.body = b; } };
  const raw = form ? new URLSearchParams(form).toString() : JSON.stringify(body ?? {});
  const req = {
    method, url: `/x${query}`, headers: { host, "content-type": form ? "application/x-www-form-urlencoded" : "application/json", ...(session ? { authorization: `Bearer ${session}` } : {}) },
    async *[Symbol.asyncIterator]() { yield Buffer.from(raw); },
  };
  await handleOauth(req, res, step, { supabaseUrl: "https://db", secretKey: SECRET, now: () => clock });
  return { status: res.statusCode, headers: res.headers, data: res.body ? JSON.parse(res.body) : null };
}
const register = async (uris = [CLAUDE], name = "Claude") => (await call("register", { body: { client_name: name, redirect_uris: uris } })).data;
const request = (client_id, extra = {}) => ({
  response_type: "code", client_id, redirect_uri: CLAUDE, state: "st", code_challenge: sha(VERIFIER, "base64url"), code_challenge_method: "S256", resource: "https://audiolib.io/api/mcp", ...extra,
});
async function connect(extra = {}) {
  const { client_id } = await register();
  const yes = await call("authorize", { session: "session", body: { request: request(client_id), allow: true, profile_id: LIB, ...extra } });
  return { client_id, code: new URL(yes.data.redirect).searchParams.get("code"), redirect: new URL(yes.data.redirect) };
}
const swap = (client_id, code, extra = {}) => call("token", { form: { grant_type: "authorization_code", client_id, code, redirect_uri: CLAUDE, code_verifier: VERIFIER, ...extra } });
const renew = (client_id, refresh_token) => call("token", { form: { grant_type: "refresh_token", client_id, refresh_token } });

test("discovery names each site's own address, and what Claude needs to see", async () => {
  for (const id of ["audiolib", "storylib"]) {
    const b = brandConfig(id);
    const pr = protectedResource(b), as = authorizationServer(b);
    assert.equal(pr.resource, b.mcpUrl);
    assert.deepEqual(pr.authorization_servers, [as.issuer]);
    assert.deepEqual(as.code_challenge_methods_supported, ["S256"]);
    for (const k of ["authorization_endpoint", "token_endpoint", "registration_endpoint"]) assert.ok(as[k].startsWith(`https://${b.domain}/`), as[k]);
  }
  assert.equal((await call("protected-resource", { method: "GET", host: "storylib.io" })).data.resource, "https://storylib.io/api/mcp");
  // Every address given out is one vercel.json serves.
  const sources = JSON.parse(readFileSync(new URL("../vercel.json", import.meta.url))).rewrites.map((r) => r.source);
  for (const s of ["/.well-known/oauth-protected-resource/api/mcp", "/.well-known/oauth-authorization-server", "/api/oauth/:step(register|authorize|token)"]) assert.ok(sources.includes(s), s);
});

test("a client may register https, or this computer, and nothing else", async () => {
  assert.equal((await call("register", { body: { redirect_uris: [CLAUDE] } })).status, 201);
  for (const uri of ["http://evil.example/cb", "javascript:alert(1)", "data:text/html,x", "https://a.example/#f", "https://user:pw@a.example/", "nonsense", ""]) {
    assert.equal((await call("register", { body: { redirect_uris: [uri] } })).status, 400, uri);
  }
  assert.equal((await call("register", { body: {} })).status, 400);
  assert.equal((await register([CLAUDE], "Claude\n\u202Eevil")).client_name, "Claude evil");
});

test("a client id can't be made up or altered", () => {
  const id = makeClientId({ name: "Claude", uris: [CLAUDE] }, SECRET);
  assert.deepEqual(readClientId(id, SECRET), { name: "Claude", uris: [CLAUDE] });
  assert.equal(readClientId(makeClientId({ name: "Claude", uris: ["https://evil.example/"] }, "other"), SECRET), null);
  const [, sig] = id.split(".");
  const forged = `reg_${Buffer.from(JSON.stringify(["Claude", ["https://evil.example/"]])).toString("base64url")}.${sig}`;
  assert.equal(readClientId(forged, SECRET), null);
  assert.equal(readClientId(undefined, SECRET), null);
});

test("people are sent only to a registered address; a program here may change port", () => {
  assert.ok(redirectAllowed(CLAUDE, [CLAUDE]));
  assert.equal(redirectAllowed(`${CLAUDE}/x`, [CLAUDE]), null);
  assert.equal(redirectAllowed("https://claude.ai:444/api/mcp/auth_callback", [CLAUDE]), null);
  assert.ok(redirectAllowed("http://localhost:5555/callback", ["http://localhost/callback"]));
  assert.equal(redirectAllowed("http://localhost:5555/other", ["http://localhost/callback"]), null);
  assert.equal(redirectAllowed("http://127.0.0.1:5555/callback", ["http://localhost/callback"]), null);
});

test("a request with anything wrong is explained, never sent on", async () => {
  const { client_id } = await register();
  assert.equal(checkRequest(request(client_id), AUDIO, SECRET).host, "claude.ai");
  for (const wrong of [
    { client_id: "nope" }, { redirect_uri: "https://evil.example/" }, { response_type: "token" }, { code_challenge_method: "plain" },
    { code_challenge: "" }, { resource: "https://storylib.io/api/mcp" },
  ]) {
    const r = checkRequest(request(client_id, wrong), AUDIO, SECRET);
    assert.deepEqual(Object.keys(r), ["error"], JSON.stringify(wrong));
    assert.equal((await call("authorize", { method: "GET", query: `?${new URLSearchParams(request(client_id, wrong))}` })).status, 400);
  }
  const shown = await call("authorize", { method: "GET", query: `?${new URLSearchParams(request(client_id))}` });
  assert.deepEqual(shown.data, { client: "Claude", host: "claude.ai", loopback: false });
  assert.equal(shown.headers["access-control-allow-origin"], undefined);
});

test("only the signed-in owner of a library can hand it over", async () => {
  const { client_id } = await register();
  const say = (body, session = "session", host) => call("authorize", { session, host, body: { request: request(client_id), allow: true, profile_id: LIB, ...body } });
  assert.equal((await say({}, undefined, "audiolib.io")).status, 200);
  assert.equal((await call("authorize", { body: { request: request(client_id), allow: true, profile_id: LIB } })).status, 401);
  assert.equal((await say({}, "stolen")).status, 401);
  assert.match((await say({ profile_id: THEIRS })).data.error, /isn't yours/);
  assert.match((await say({ profile_id: "x&or=(id.neq.0)" })).data.error, /Choose a library/);
  assert.match((await say({ profile_id: EBOOKS })).data.error, /StoryLib library.*storylib\.io/);
  const no = new URL((await say({ allow: false })).data.redirect);
  assert.equal(no.searchParams.get("error"), "access_denied");
  assert.equal(no.searchParams.get("state"), "st");
  assert.equal(codes.length, 1); // the one yes
});

test("yes gives a one-time code, and the code a connection to that one library", async () => {
  const { client_id, code, redirect } = await connect({ can_write: false });
  assert.equal(redirect.origin + redirect.pathname, CLAUDE);
  assert.equal(redirect.searchParams.get("state"), "st");
  assert.equal(redirect.searchParams.get("iss"), "https://audiolib.io");
  assert.ok(!JSON.stringify(codes).includes(code), "only the code's hash is stored");

  const got = await swap(client_id, code);
  assert.equal(got.status, 200);
  assert.equal(got.headers["cache-control"], "no-store");
  assert.match(got.data.access_token, /^alib_[A-Za-z0-9_-]{43}$/); // what mcp-core.js accepts
  const [row] = tokens;
  assert.deepEqual([row.account_id, row.profile_id, row.name, row.can_write], [USER, LIB, "Claude", false]);
  assert.equal(row.token_hash, sha(got.data.access_token));
  assert.equal(Date.parse(row.expires_at), clock + ACCESS_TTL_S * 1000);
  assert.ok(!JSON.stringify(tokens).includes(got.data.refresh_token));

  assert.equal((await swap(client_id, code)).data.error, "invalid_grant");
  assert.equal(tokens.length, 1);
});

test("a code is no use with the wrong verifier, client or address, or late", async () => {
  const other = await register(["https://other.example/cb"], "Other");
  for (const wrong of [{ code_verifier: "b".repeat(50) }, { client_id: other.client_id }, { redirect_uri: "https://other.example/cb" }]) {
    const { client_id, code } = await connect();
    assert.equal((await swap(client_id, code, wrong)).data.error, "invalid_grant", JSON.stringify(wrong));
    assert.equal((await swap(client_id, code)).data.error, "invalid_grant", "and it is spent");
  }
  const { client_id, code } = await connect();
  clock += CODE_TTL_MS;
  assert.equal((await swap(client_id, code)).data.error, "invalid_grant");
  assert.equal(tokens.length, 0);
});

test("renewing replaces both tokens; a lost reply can be retried, an old token ends the connection", async () => {
  const { client_id, code } = await connect();
  const one = (await swap(client_id, code)).data;
  clock += 3000_000;
  const two = (await renew(client_id, one.refresh_token)).data;
  assert.notEqual(two.refresh_token, one.refresh_token);
  assert.equal(tokens.length, 1);
  assert.equal(tokens[0].token_hash, sha(two.access_token));

  clock += REUSE_GRACE_MS - 1000; // the reply never came: ask again
  const three = await renew(client_id, one.refresh_token);
  assert.equal(three.status, 200);

  clock += REUSE_GRACE_MS + 1;
  assert.equal((await renew(client_id, one.refresh_token)).data.error, "invalid_grant");
  assert.ok(tokens[0].revoked_at);
  assert.equal((await renew(client_id, three.data.refresh_token)).data.error, "invalid_grant");
});

test("a connection revoked, unused for too long, or another client's is not renewed", async () => {
  const fresh = async () => { const { client_id, code } = await connect(); return { client_id, ...(await swap(client_id, code)).data }; };
  const a = await fresh();
  assert.equal((await renew((await register(["https://o.example/"])).client_id, a.refresh_token)).data.error, "invalid_grant");
  assert.equal((await renew(a.client_id, a.refresh_token)).status, 200);
  const b = await fresh();
  tokens.at(-1).revoked_at = "2026-12-28T12:00:00Z";
  assert.equal((await renew(b.client_id, b.refresh_token)).data.error, "invalid_grant");
  const c = await fresh();
  clock += REFRESH_TTL_MS;
  assert.equal((await renew(c.client_id, c.refresh_token)).data.error, "invalid_grant");
});

test("trouble with the database is a retry, not a refusal, and logs no secrets", async () => {
  const { client_id, code } = await connect();
  const { refresh_token } = (await swap(client_id, code)).data;
  globalThis.fetch = async () => ({ ok: false, status: 500, json: async () => ({}) });
  assert.equal((await renew(client_id, refresh_token)).status, 503);
  assert.deepEqual(log, ["oauth token: Database request failed (500)"]);
});

test("the page is remembered through a sign-in, once, briefly, and only that page", () => {
  const m = new Map();
  const store = { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, v), removeItem: (k) => m.delete(k) };
  rememberConnect("/oauth/authorize?a=1", store, 0);
  assert.equal(takeConnect(store, 1000), "/oauth/authorize?a=1");
  assert.equal(takeConnect(store, 1000), null);
  rememberConnect("/oauth/authorize?a=1", store, 0);
  assert.equal(takeConnect(store, 16 * 60_000), null);
  rememberConnect("https://evil.example/", store, 0);
  assert.equal(takeConnect(store, 0), null);
});
