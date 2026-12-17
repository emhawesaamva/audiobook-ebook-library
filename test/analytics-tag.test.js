// Google Search Console verifies audiolib.io and storylib.io through this
// Google Analytics tag (Em, 2026-12-15). Removing it from either page would
// silently drop that verification, so both pages must keep it.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const GA = "G-W3JSW9P0NV";

for (const page of ["audiolib.html", "storylib.html"]) {
  test(`${page} keeps the Google Analytics tag (Search Console verification)`, () => {
    const html = readFileSync(new URL(`../${page}`, import.meta.url), "utf8");
    assert.ok(html.includes(`googletagmanager.com/gtag/js?id=${GA}`), "gtag.js loader missing");
    assert.ok(html.includes(`gtag('config', '${GA}')`), "gtag config missing");
  });
}
