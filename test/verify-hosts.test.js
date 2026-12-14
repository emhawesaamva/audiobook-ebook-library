// The named route checks in scripts/verify-hosts.mjs, run offline against the
// recorded AudioLib baseline (the live probe is `node scripts/verify-hosts.mjs`).
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { CHECKS } from "../scripts/verify-hosts.mjs";

const baseline = JSON.parse(readFileSync(new URL("../docs/baselines/audiolib-routes.json", import.meta.url), "utf8"));
const P01 = CHECKS["P-01 routes"];

test("P-01 routes: the AudioLib baseline holds", () => {
  assert.deepEqual(P01(baseline.routes, "audiolib"), []);
});

test("P-01 routes: every app path and unknown paths serve the app", () => {
  // A 404 for /signin (AudioLib before RA-1) fails the rule.
  const old = baseline.routes.map((r) => (r.path === "/signin" ? { ...r, status: 404 } : r));
  assert.ok(P01(old, "storylib").some((p) => p.startsWith("/signin")));
  const app = (path) => ({ path, method: "HEAD", status: 200, content_type: "text/html; charset=utf-8" });
  const all = ["/", "/signin", "/login", "/share/00000000-0000-4000-8000-000000000000", "/no-such-page-xyz"].map(app);
  assert.deepEqual(P01(all, "storylib"), []);
});

const page = (f) => readFileSync(new URL(`../${f}`, import.meta.url), "utf8");

test("P-94 meta: each entry page passes for its own brand and fails for the other", () => {
  const P94 = CHECKS["P-94 meta"];
  assert.deepEqual(P94([], "audiolib", { html: page("audiolib.html") }), []);
  assert.deepEqual(P94([], "storylib", { html: page("storylib.html") }), []);
  assert.ok(P94([], "storylib", { html: page("audiolib.html") }).length > 0);
  assert.deepEqual(P94([], "audiolib", {}), ["/ was not fetched"]);
});

test("P-95 robots and sitemap: the AudioLib baseline holds", () => {
  const P95 = CHECKS["P-95 robots and sitemap"];
  assert.deepEqual(P95(baseline.routes), []);
  assert.equal(P95(baseline.routes.filter((r) => r.path !== "/sitemap.xml")).length, 1);
});
