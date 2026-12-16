// Brand resolution and brand values (plan R1-02, R1-03).
import test from "node:test";
import assert from "node:assert/strict";
import { resolveBrandId, brandConfig, recommendationFields, allowsOverride, pageTitle } from "../src/brand/index.js";
import { SERVER_INFO } from "../api/_lib/mcp-core.js";

function memoryStorage() {
  const m = new Map();
  return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)) };
}

test("a production host ignores ?app=", () => {
  assert.equal(resolveBrandId({ hostname: "audiolib.io", search: "?app=storylib", session: memoryStorage() }), "audiolib");
});

test("localhost, 127.0.0.1 and *.vercel.app honour ?app=", () => {
  for (const hostname of ["localhost", "127.0.0.1", "audiobook-library-git-x.vercel.app"]) {
    assert.equal(resolveBrandId({ hostname, search: "?app=storylib", session: memoryStorage() }), "storylib", hostname);
  }
});

test("the override is remembered for the tab, so in-app navigation keeps it", () => {
  const session = memoryStorage();
  resolveBrandId({ hostname: "localhost", search: "?app=storylib", session });
  assert.equal(resolveBrandId({ hostname: "localhost", search: "", session }), "storylib");
  // ...but a production host never reads it.
  assert.equal(resolveBrandId({ hostname: "audiolib.io", search: "", session }), "audiolib");
});

test("then the meta tag, then the build default, then audiolib", () => {
  assert.equal(resolveBrandId({ hostname: "storylib.io", metaBrand: "storylib" }), "storylib");
  assert.equal(resolveBrandId({ hostname: "example.com", envDefault: "storylib" }), "storylib");
  assert.equal(resolveBrandId({ hostname: "example.com", metaBrand: "audiolib", envDefault: "storylib" }), "audiolib");
  assert.equal(resolveBrandId({}), "audiolib");
});

test("unknown brand ids are ignored at every step", () => {
  assert.equal(resolveBrandId({ hostname: "localhost", search: "?app=evil", metaBrand: "nope", envDefault: "x" }), "audiolib");
});

test("blocked storage doesn't break resolution", () => {
  const throwing = { getItem() { throw new Error("blocked"); }, setItem() { throw new Error("blocked"); } };
  assert.equal(resolveBrandId({ hostname: "localhost", search: "?app=storylib", session: throwing }), "storylib");
  assert.equal(resolveBrandId({ hostname: "localhost", session: throwing }), "audiolib");
});

test("allowsOverride does not accept look-alike hosts", () => {
  assert.equal(allowsOverride("vercel.app.evil.com"), false);
  assert.equal(allowsOverride("localhost.evil.com"), false);
});

test("P-60 recommendationFields", () => {
  assert.deepEqual(recommendationFields(brandConfig("audiolib")), { recommended_by: "AudioLib" });
  assert.deepEqual(recommendationFields(brandConfig("storylib")), { recommended_by: "StoryLib" });
});

test("AudioLib's values are today's literals", () => {
  const b = brandConfig("audiolib");
  assert.equal(b.titleSuffix, "AudioLib.io");
  assert.equal(b.affiliateDisclosure, "As an Amazon Associate, AudioLib.io earns from qualifying purchases.");
  assert.equal(b.mcpUrl, "https://audiolib.io/api/mcp");
  assert.equal(b.defaultKind, "audiobook");
  assert.equal(SERVER_INFO, b.mcp); // the MCP handshake reads the brand
});

test("both brands have the same keys", () => {
  const keys = (o) => Object.keys(o).sort();
  assert.deepEqual(keys(brandConfig("storylib")), keys(brandConfig("audiolib")));
  assert.deepEqual(keys(brandConfig("storylib").mcp), keys(brandConfig("audiolib").mcp));
});

// The entry pages (audiolib.html, storylib.html; plan R8-01) set the class
// before first paint with their own copy of the rules (a module can't run that
// early). Run that script in a sandbox against the same cases, so the copy
// can't drift from resolveBrandId.
test("the entry pages' first-paint script agrees with resolveBrandId", async () => {
  const { readFileSync } = await import("node:fs");
  const vm = await import("node:vm");
  const script = (file) => readFileSync(new URL(`../${file}`, import.meta.url), "utf8")
    .match(/<script id="brand-first-paint">([\s\S]*?)<\/script>/)[1];
  const src = script("audiolib.html");
  assert.equal(script("storylib.html"), src, "both entries carry the same script");

  const cases = [
    { hostname: "audiolib.io", search: "?app=storylib" },
    { hostname: "localhost", search: "?app=storylib" },
    { hostname: "127.0.0.1", search: "?app=storylib" },
    { hostname: "x-git-y.vercel.app", search: "?app=storylib" },
    { hostname: "localhost", search: "?app=evil" },
    { hostname: "localhost", search: "", remembered: "storylib" },
    { hostname: "audiolib.io", search: "", remembered: "storylib" },
    { hostname: "storylib.io", search: "", metaBrand: "storylib" },
    { hostname: "example.com", search: "", metaBrand: "bogus" },
    { hostname: "vercel.app.evil.com", search: "?app=storylib" },
  ];
  for (const c of cases) {
    const mkSession = () => {
      const m = new Map(c.remembered ? [["app_brand", c.remembered]] : []);
      return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, v) };
    };
    const classes = new Set();
    vm.runInNewContext(src, {
      location: { hostname: c.hostname, search: c.search },
      URLSearchParams,
      sessionStorage: mkSession(),
      document: {
        querySelector: () => (c.metaBrand ? { getAttribute: () => c.metaBrand } : null),
        documentElement: { classList: { add: (x) => classes.add(x) } },
      },
    });
    const expected = resolveBrandId({ hostname: c.hostname, search: c.search, session: mkSession(), metaBrand: c.metaBrand ?? null });
    assert.deepEqual([...classes], [`brand-${expected}`], JSON.stringify(c));
  }
});

// ---- share pages across brands (D-16, R6-04) ----
import { shareDecision, brandForKind, isProductionHost } from "../src/brand/index.js";

test("D-16 share pages: production hosts redirect only to a live brand; other hosts follow the library", () => {
  const audiolib = brandConfig("audiolib"), storylib = brandConfig("storylib");
  const p = "/share/abc";
  // A library of the host's own kind renders here.
  assert.deepEqual(shareDecision({ hostname: "audiolib.io", pathname: p, hostBrand: audiolib, kind: "audiobook" }), { render: audiolib });
  // Both brands are live: an ebook library on audiolib.io goes to storylib.io…
  assert.deepEqual(shareDecision({ hostname: "audiolib.io", pathname: p, hostBrand: audiolib, kind: "ebook" }), { redirect: "https://storylib.io/share/abc" });
  // …and an audiobook library on storylib.io goes to audiolib.io.
  assert.deepEqual(shareDecision({ hostname: "www.storylib.io", pathname: p, hostBrand: storylib, kind: "audiobook" }), { redirect: "https://audiolib.io/share/abc" });
  // A brand that isn't live has nowhere to send it: not found.
  storylib.live = false;
  try {
    assert.deepEqual(shareDecision({ hostname: "audiolib.io", pathname: p, hostBrand: audiolib, kind: "ebook" }), { notFound: true });
  } finally { storylib.live = true; }
  assert.equal(brandForKind("ebook").id, "storylib");
  assert.ok(isProductionHost("audiolib.io") && isProductionHost("www.audiolib.io") && !isProductionHost("x.vercel.app"));
  // Previews and localhost take the brand from the library, whatever the host.
  assert.deepEqual(shareDecision({ hostname: "library-git-x-emhost.vercel.app", pathname: p, hostBrand: audiolib, kind: "ebook" }), { render: storylib });
  assert.deepEqual(shareDecision({ hostname: "localhost", pathname: p, hostBrand: storylib, kind: "audiobook" }), { render: audiolib });
});

test("P-09 document title", () => {
  assert.equal(pageTitle("Sam's Shelf", brandConfig("audiolib")), "Sam's Shelf · AudioLib.io");
  assert.equal(pageTitle("Sam's Shelf", brandConfig("storylib")), "Sam's Shelf · StoryLib.io");
});

test("R8-01 the entry pages: StoryLib's carries its brand; neither is noindex (launched, R9-01)", async () => {
  const { readFileSync } = await import("node:fs");
  const read = (f) => readFileSync(new URL(`../${f}`, import.meta.url), "utf8");
  const audio = read("audiolib.html"), story = read("storylib.html");
  const outsideScript = (h) => h.replace(/<script id="brand-first-paint">[\s\S]*?<\/script>/, "");
  assert.ok(!/<meta name="(app-brand|robots)"/.test(outsideScript(audio)));
  assert.match(story, /<meta name="app-brand" content="storylib" \/>/);
  assert.ok(!/<meta name="robots"/.test(story));
  assert.match(story, /<link rel="canonical" href="https:\/\/storylib\.io\/" \/>/);
  // Nothing a visitor or an unfurler reads names AudioLib or audiobooks.
  const visible = story.replace(/<script id="brand-first-paint">[\s\S]*?<\/script>/, "").replace(/<!--[\s\S]*?-->/g, "");
  assert.doesNotMatch(visible, /audiolib|audiobook|audible|listen/i);
});

test("R9-01 StoryLib's robots.txt and sitemap match AudioLib's, for storylib.io", async () => {
  const { readFileSync } = await import("node:fs");
  const read = (b, f) => readFileSync(new URL(`../public/hosts/${b}/${f}`, import.meta.url), "utf8");
  for (const f of ["robots.txt", "sitemap.xml"]) {
    assert.equal(read("storylib", f), read("audiolib", f).replaceAll("audiolib.io", "storylib.io"));
  }
});
