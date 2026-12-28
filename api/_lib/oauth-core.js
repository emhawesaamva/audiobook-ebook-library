// Connecting an assistant by signing in: the OAuth 2.1 authorization server
// for /api/mcp, as the MCP authorization spec and Claude's connector docs ask.
//
//   /.well-known/oauth-protected-resource[/api/mcp]   where to sign in
//   /.well-known/oauth-authorization-server           what is supported
//   POST /api/oauth/register    a client introduces itself (RFC 7591)
//   /oauth/authorize            the app's own page (src/components/Connect.jsx)
//   GET  /api/oauth/authorize   checks a request, for that page to show
//   POST /api/oauth/authorize   the signed-in reader's yes or no
//   POST /api/oauth/token       swaps a code, or a refresh token, for tokens
//
// Rules it keeps:
//   - A connection reaches one library, chosen on the page, and is an ordinary
//     mcp_tokens row: mcp-core.js checks it and Settings revokes it.
//   - Nobody is sent anywhere until they answer, and then only to an address
//     the client registered. Anyone can register one, so a request with
//     something wrong is explained on the page, not bounced onwards.
//   - PKCE (S256) always. Clients hold no secret.
//   - A code works once, for five minutes. A refresh token works once; an old
//     one turning up again ends the connection, unless it is within a minute,
//     which is a client that lost the reply.
//   - Only hashes are stored, and no token, code or address is logged.
//
// Registering stores nothing: the client id is the registration itself, signed,
// so anyone may register any number of times and there is nothing to clean up.
import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { brandConfig, brandForKind, isProductionHost } from "../../src/brand/index.js";

export const CODE_TTL_MS = 5 * 60_000;
export const ACCESS_TTL_S = 3600;
export const REFRESH_TTL_MS = 90 * 86_400_000;
export const REUSE_GRACE_MS = 60_000;
export const SCOPE = "library";

export function brandFromHost(host) {
  const h = String(host ?? "").toLowerCase().split(":")[0].replace(/^www\./, "");
  return brandConfig(h === "storylib.io" ? "storylib" : "audiolib");
}
const issuerOf = (brand) => brand.mcp.websiteUrl;
export const resourceMetadataUrl = (brand) => `${issuerOf(brand)}/.well-known/oauth-protected-resource/api/mcp`;

const sha256 = (s) => createHash("sha256").update(s).digest("hex");
const secretToken = (prefix) => `${prefix}${randomBytes(32).toString("base64url")}`;
const same = (a, b) => { const x = Buffer.from(a), y = Buffer.from(b); return x.length === y.length && timingSafeEqual(x, y); };

// ---- discovery ---------------------------------------------------------------
export const protectedResource = (brand) => ({
  resource: brand.mcpUrl, resource_name: brand.name,
  authorization_servers: [issuerOf(brand)],
  scopes_supported: [SCOPE], bearer_methods_supported: ["header"],
});
export const authorizationServer = (brand) => ({
  issuer: issuerOf(brand),
  authorization_endpoint: `${issuerOf(brand)}/oauth/authorize`,
  token_endpoint: `${issuerOf(brand)}/api/oauth/token`,
  registration_endpoint: `${issuerOf(brand)}/api/oauth/register`,
  response_types_supported: ["code"], response_modes_supported: ["query"],
  grant_types_supported: ["authorization_code", "refresh_token"],
  token_endpoint_auth_methods_supported: ["none"],
  code_challenge_methods_supported: ["S256"],
  scopes_supported: [SCOPE],
  authorization_response_iss_parameter_supported: true,
});

// ---- clients -------------------------------------------------------------------
const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]"]);
function parseRedirect(uri) {
  if (typeof uri !== "string" || uri.length > 400) return null;
  let u;
  try { u = new URL(uri); } catch { return null; }
  if (u.hash || uri.includes("#") || u.username || u.password) return null;
  // A program on the reader's own computer listens on http://localhost.
  if (u.protocol === "https:" || (u.protocol === "http:" && LOOPBACK.has(u.hostname))) return u;
  return null;
}
const isLoopback = (u) => u.protocol === "http:";

const signClient = (body, secret) => createHmac("sha256", secret).update(`oauth-client:${body}`).digest("base64url");
export function makeClientId({ name, uris }, secret) {
  const body = Buffer.from(JSON.stringify([name, uris])).toString("base64url");
  return `reg_${body}.${signClient(body, secret)}`;
}
export function readClientId(id, secret) {
  const m = /^reg_([A-Za-z0-9_-]+)\.([A-Za-z0-9_-]{43})$/.exec(String(id ?? ""));
  if (!m || !same(m[2], signClient(m[1], secret))) return null;
  try {
    const [name, uris] = JSON.parse(Buffer.from(m[1], "base64url").toString("utf8"));
    return { name, uris };
  } catch { return null; }
}
// Exactly as registered, except that a loopback address may change port: the
// program takes whichever is free (RFC 8252 7.3).
export function redirectAllowed(uri, registered) {
  const u = parseRedirect(uri);
  if (!u) return null;
  const ok = registered.some((r) => {
    if (r === uri) return true;
    const v = parseRedirect(r);
    return !!v && isLoopback(u) && isLoopback(v) && u.hostname === v.hostname && u.pathname === v.pathname && u.search === v.search;
  });
  return ok ? u : null;
}

// Shown to the reader and stored: printable, one line, short.
const cleanName = (s) => String(s ?? "").replace(/[\p{C}\p{Zl}\p{Zp}]/gu, " ").replace(/\s+/g, " ").trim().slice(0, 60);

function register(body, secret) {
  const uris = body?.redirect_uris;
  if (!Array.isArray(uris) || !uris.length || uris.length > 5 || !uris.every(parseRedirect)) {
    return [400, { error: "invalid_redirect_uri", error_description: "redirect_uris must be one to five https addresses, or http on localhost" }];
  }
  const name = cleanName(body.client_name) || "An assistant";
  return [201, {
    client_id: makeClientId({ name, uris }, secret), client_id_issued_at: Math.floor(Date.now() / 1000),
    client_name: name, redirect_uris: uris, token_endpoint_auth_method: "none",
    grant_types: ["authorization_code", "refresh_token"], response_types: ["code"], scope: SCOPE,
  }];
}

// ---- the request a client sends someone here with ---------------------------------
const back = (uri, params) => {
  const u = new URL(uri);
  for (const [k, v] of Object.entries(params)) if (v != null) u.searchParams.set(k, v);
  return u.toString();
};
const sameResource = (r, brand) => !r || String(r).replace(/\/$/, "") === brand.mcpUrl;

// { error } to show, or the request.
export function checkRequest(p, brand, secret) {
  const client = readClientId(p.client_id, secret);
  if (!client) return { error: "This sign-in link isn't valid. Remove the connector in your assistant and add it again." };
  const u = redirectAllowed(p.redirect_uri, client.uris);
  if (!u) return { error: "This sign-in link would send you somewhere the assistant didn't register, so it was stopped." };
  if (p.response_type !== "code") return { error: "The assistant asked to sign in a way this site doesn't support (response_type must be code)." };
  if (p.code_challenge_method !== "S256" || !/^[A-Za-z0-9_-]{43}$/.test(p.code_challenge ?? "")) return { error: "The assistant asked to sign in a way this site doesn't support (PKCE with S256 is required)." };
  if (!sameResource(p.resource, brand)) return { error: `The assistant asked for a different address. ${brand.name}'s is ${brand.mcpUrl}` };
  return { client, host: u.host, loopback: isLoopback(u) };
}

// ---- the handler ---------------------------------------------------------------------
class DbError extends Error {}
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Vercel parses the body; Vite's middleware does not. /token is form-encoded.
async function readBody(req) {
  if (req.body && typeof req.body === "object" && !Buffer.isBuffer(req.body)) return req.body;
  let raw = req.body ? String(req.body) : "";
  if (!raw) {
    const chunks = [];
    let size = 0;
    for await (const c of req) { size += c.length; if (size > 20_000) throw new Error("too large"); chunks.push(c); }
    raw = Buffer.concat(chunks).toString("utf8");
  }
  if (!raw) return {};
  return /json/i.test(req.headers?.["content-type"] ?? "") ? JSON.parse(raw) : Object.fromEntries(new URLSearchParams(raw));
}

export async function handleOauth(req, res, step, { supabaseUrl, secretKey, now = Date.now } = {}) {
  const reply = (status, body, cache = "no-store") => {
    res.statusCode = status;
    res.setHeader("Content-Type", "application/json");
    res.setHeader("Cache-Control", cache);
    // The page's own endpoint is for this site only; the rest a client in a
    // browser may call, and none of them uses cookies.
    if (step !== "authorize") {
      res.setHeader("Access-Control-Allow-Origin", "*");
      res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
      res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization, Mcp-Protocol-Version");
    }
    res.end(body === null ? undefined : JSON.stringify(body));
  };
  if (req.method === "OPTIONS") return reply(204, null);
  const brand = brandFromHost(req.headers?.host);
  if (step === "protected-resource") return reply(200, protectedResource(brand), "public, max-age=3600");
  if (step === "authorization-server") return reply(200, authorizationServer(brand), "public, max-age=3600");
  if (!supabaseUrl || !secretKey) return reply(500, { error: "server_error", error_description: "Sign-in is not configured" });

  const svc = { apikey: secretKey, Authorization: `Bearer ${secretKey}`, "Content-Type": "application/json", Prefer: "return=representation" };
  const rest = async (path, method = "GET", body) => {
    const r = await fetch(`${supabaseUrl}/rest/v1/${path}`, { method, headers: svc, body: body ? JSON.stringify(body) : undefined });
    const rows = r.ok ? await r.json().catch(() => null) : null;
    if (!Array.isArray(rows)) throw new DbError(`Database request failed (${r.status})`);
    return rows;
  };

  try {
    if (step === "authorize" && req.method === "GET") {
      const p = Object.fromEntries(new URL(req.url, "http://x").searchParams);
      const r = checkRequest(p, brand, secretKey);
      if (r.error) return reply(400, { error: r.error });
      return reply(200, { client: r.client.name, host: r.host, loopback: r.loopback });
    }
    if (req.method !== "POST") { res.setHeader("Allow", "POST, OPTIONS"); return reply(405, { error: "invalid_request", error_description: "Use POST" }); }
    let body;
    try { body = await readBody(req); } catch { return reply(400, { error: "invalid_request", error_description: "Unreadable body" }); }
    if (step === "register") return reply(...register(body, secretKey));
    if (step === "authorize") return reply(...await decide(req, body, { brand, rest, supabaseUrl, secretKey, now }));
    if (step === "token") return reply(...await token(body, { brand, rest, now }));
    return reply(404, { error: "not_found" });
  } catch (e) {
    console.error(`oauth ${step}: ${e instanceof DbError ? e.message : "failed"}`);
    return reply(503, { error: "temporarily_unavailable", error_description: "Try again in a minute" });
  }
}

// The reader's answer. Their session token says who they are; it comes in a
// header the page sets, so another site cannot answer for them.
async function decide(req, body, { brand, rest, supabaseUrl, secretKey, now }) {
  const jwt = String(req.headers?.authorization ?? "").replace(/^Bearer\s+/i, "");
  if (!jwt) return [401, { error: "Sign in first" }];
  const who = await fetch(`${supabaseUrl}/auth/v1/user`, { headers: { apikey: secretKey, Authorization: `Bearer ${jwt}` } });
  const user = who.ok ? await who.json().catch(() => null) : null;
  if (!UUID.test(user?.id ?? "")) return [401, { error: "Your sign-in has expired. Sign in again." }];

  const p = body.request ?? {};
  const r = checkRequest(p, brand, secretKey);
  if (r.error) return [400, { error: r.error }];
  const iss = issuerOf(brand);
  if (body.allow !== true) return [200, { redirect: back(p.redirect_uri, { error: "access_denied", state: p.state, iss }) }];

  if (!UUID.test(body.profile_id ?? "")) return [400, { error: "Choose a library" }];
  const [profile] = await rest(`profiles?id=eq.${body.profile_id}&account_id=eq.${user.id}&select=id,kind`);
  if (!profile) return [400, { error: "That library isn't yours" }];
  const home = brandForKind(profile.kind ?? "audiobook");
  if (home.id !== brand.id && isProductionHost(String(req.headers?.host ?? "").split(":")[0])) {
    return [400, { error: `That is a ${home.name} library. Connect it at ${home.mcpUrl}` }];
  }

  await rest(`mcp_oauth_codes?expires_at=lt.${new Date(now()).toISOString()}`, "DELETE").catch(() => {});
  const code = secretToken("");
  await rest("mcp_oauth_codes", "POST", {
    code_hash: sha256(code), account_id: user.id, profile_id: profile.id,
    client_id: p.client_id, client_name: r.client.name, redirect_uri: p.redirect_uri, code_challenge: p.code_challenge,
    can_write: body.can_write !== false, expires_at: new Date(now() + CODE_TTL_MS).toISOString(),
  });
  return [200, { redirect: back(p.redirect_uri, { code, state: p.state, iss }) }];
}

const bad = (error, error_description) => [error === "invalid_client" ? 401 : 400, { error, error_description }];

// The tokens for a row, new each time: what is stored, and what is sent.
function mint(now) {
  const access = secretToken("alib_"), refresh = secretToken("alibr_");
  return {
    row: {
      token_prefix: access.slice(0, 13), token_hash: sha256(access), refresh_hash: sha256(refresh),
      expires_at: new Date(now() + ACCESS_TTL_S * 1000).toISOString(),
      refresh_expires_at: new Date(now() + REFRESH_TTL_MS).toISOString(), refreshed_at: new Date(now()).toISOString(),
    },
    reply: { access_token: access, token_type: "Bearer", expires_in: ACCESS_TTL_S, refresh_token: refresh, scope: SCOPE },
  };
}

async function token(p, { brand, rest, now }) {
  if (!sameResource(p.resource, brand)) return bad("invalid_target", `This server is ${brand.mcpUrl}`);
  if (p.grant_type === "authorization_code") {
    if (!p.code || !p.code_verifier || !p.client_id) return bad("invalid_request", "code, code_verifier and client_id are required");
    // Deleting is what claims it: of two asks at once, one gets the row.
    const [c] = await rest(`mcp_oauth_codes?code_hash=eq.${sha256(String(p.code))}`, "DELETE");
    const challenge = createHash("sha256").update(String(p.code_verifier)).digest("base64url");
    if (!c || Date.parse(c.expires_at) <= now() || c.client_id !== p.client_id || c.redirect_uri !== p.redirect_uri || !same(challenge, c.code_challenge)) {
      return bad("invalid_grant", "The code is wrong, used or expired");
    }
    const t = mint(now);
    await rest("mcp_tokens", "POST", { ...t.row, account_id: c.account_id, profile_id: c.profile_id, name: c.client_name, can_write: c.can_write, oauth_client_id: c.client_id });
    return [200, t.reply];
  }
  if (p.grant_type === "refresh_token") {
    if (!p.refresh_token || !p.client_id) return bad("invalid_request", "refresh_token and client_id are required");
    const hash = sha256(String(p.refresh_token));
    const gone = bad("invalid_grant", "The refresh token is wrong, used or expired");
    const [row] = await rest(`mcp_tokens?or=(refresh_hash.eq.${hash},prev_refresh_hash.eq.${hash})&select=id,oauth_client_id,revoked_at,refresh_hash,refreshed_at,refresh_expires_at&limit=1`);
    if (!row || row.revoked_at || row.oauth_client_id !== p.client_id || !(Date.parse(row.refresh_expires_at) > now())) return gone;
    if (row.refresh_hash !== hash && now() - Date.parse(row.refreshed_at) > REUSE_GRACE_MS) {
      await rest(`mcp_tokens?id=eq.${row.id}`, "PATCH", { revoked_at: new Date(now()).toISOString() });
      return gone;
    }
    const t = mint(now);
    // Only if nobody has renewed, or revoked, it since it was read.
    const [done] = await rest(`mcp_tokens?id=eq.${row.id}&refresh_hash=eq.${row.refresh_hash}&revoked_at=is.null`, "PATCH", { ...t.row, prev_refresh_hash: hash });
    return done ? [200, t.reply] : bad("invalid_grant", "The refresh token was just used");
  }
  return bad("unsupported_grant_type", "Use authorization_code or refresh_token");
}
