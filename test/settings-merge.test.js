// Settings saves send only what changed (src/App.jsx savePrefs), so an open tab
// cannot undo a change made elsewhere, such as alerts turned off from an email.
// The merge itself is SQL: scripts/test-integration.js runs it for real.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

test("no save writes the whole settings object", () => {
  const app = readFileSync(new URL("../src/App.jsx", import.meta.url), "utf8");
  assert.match(app, /db\.mergeUserSettings\(uid, patch\)/);
  assert.doesNotMatch(app, /saveUserSettings\([^)]*settings:/);
});
