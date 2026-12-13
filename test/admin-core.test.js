// Admin's user list counts the asking app's libraries only (plan R5-02, A.3-5).
import test from "node:test";
import assert from "node:assert/strict";
import { handleAdminUsers } from "../api/_lib/admin-core.js";

const ENV = { supabaseUrl: "https://example.supabase.co", secretKey: "svc" };
const ADMIN = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

function stub() {
  const urls = [];
  globalThis.fetch = async (url) => {
    url = String(url);
    urls.push(url);
    let body = [];
    if (url.includes("/auth/v1/user")) body = { id: ADMIN };
    else if (url.includes("accounts?select=is_admin")) body = [{ is_admin: true }];
    else if (url.includes("/auth/v1/admin/users")) body = { users: [{ id: ADMIN, email: "a@x", app_metadata: {} }] };
    else if (url.includes("/rest/v1/profiles")) body = [{ id: "p1", account_id: ADMIN }];
    else if (url.includes("/rest/v1/books")) body = [{ id: "b1", profile_id: "p1" }, { id: "b2", profile_id: "elsewhere" }];
    return { ok: true, status: 200, json: async () => body, text: async () => JSON.stringify(body) };
  };
  return urls;
}

async function call(url) {
  const res = { statusCode: 0, headers: {}, body: "", setHeader(k, v) { this.headers[k] = v; }, end(b) { this.body = b; } };
  await handleAdminUsers({ method: "GET", url, headers: { authorization: "Bearer jwt" } }, res, ENV);
  return { status: res.statusCode, json: JSON.parse(res.body || "null") };
}

test("no kind means AudioLib's: audiobook libraries only", async () => {
  const urls = stub();
  const r = await call("/api/admin/users");
  assert.equal(r.status, 200);
  assert.ok(urls.some((u) => u.includes("/rest/v1/profiles?") && u.includes("kind=eq.audiobook")), urls.join("\n"));
  assert.equal(r.json.users[0].profile_count, 1);
  assert.equal(r.json.users[0].book_count, 1, "a book in another kind's library isn't counted");
});

test("StoryLib asks for ebook libraries", async () => {
  const urls = stub();
  const r = await call("/api/admin/users?kind=ebook");
  assert.equal(r.status, 200);
  assert.ok(urls.some((u) => u.includes("/rest/v1/profiles?") && u.includes("kind=eq.ebook")));
});

test("an unknown kind is refused", async () => {
  stub();
  const r = await call("/api/admin/users?kind=vinyl");
  assert.equal(r.status, 400);
});
