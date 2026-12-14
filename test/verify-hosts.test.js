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

test("P-01 routes: StoryLib must serve every app path", () => {
  // Today's AudioLib answers would fail StoryLib's rule (/signin is a 404).
  assert.ok(P01(baseline.routes, "storylib").some((p) => p.startsWith("/signin")));
  const app = (path) => ({ path, method: "HEAD", status: 200, content_type: "text/html; charset=utf-8" });
  const all = ["/", "/signin", "/login", "/share/00000000-0000-4000-8000-000000000000"].map(app);
  assert.deepEqual(P01(all, "storylib"), []);
});
