// Brand resolution and brand values (plan R1-02, R1-03).
import test from "node:test";
import assert from "node:assert/strict";
import { resolveBrandId, brandConfig, recommendationFields, allowsOverride } from "../src/brand/index.js";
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

test("recommendationFields: the app's own picks are credited to AudioLib", () => {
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

// index.html sets the class before first paint with its own copy of the rules
// (a module can't run that early). Run that script in a sandbox against the
// same cases, so the copy can't drift from resolveBrandId.
test("index.html's first-paint script agrees with resolveBrandId", async () => {
  const { readFileSync } = await import("node:fs");
  const vm = await import("node:vm");
  const html = readFileSync(new URL("../index.html", import.meta.url), "utf8");
  const src = html.match(/<script id="brand-first-paint">([\s\S]*?)<\/script>/)[1];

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
