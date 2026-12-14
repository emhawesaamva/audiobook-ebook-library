import { test, expect } from "vitest";
import { kindConfig } from "../../src/kinds/index.js";
import { makeT } from "../../src/kinds/translate.js";

const KEYS = ["library", "search", "recommended", "loved", "read", "reading", "want", "dnf", "crowd", "filtered"];

test("P-20 empty states", () => {
  const a = makeT(kindConfig("audiobook").strings), e = makeT(kindConfig("ebook").strings);
  for (const k of KEYS) {
    expect(a(`empty.${k}`)).not.toBe(`empty.${k}`);
    expect(e(`empty.${k}`)).not.toBe(`empty.${k}`);
  }
  expect(a("empty.reading")).toMatch(/listening/);
  expect(e("empty.reading")).toMatch(/Whatever you're reading right now/);
  expect(e("empty.want")).toMatch(/Want to Read/);
  expect(a("empty.crowd", { threshold: 4.5 })).toMatch(/4\.5★ or higher.*metadata refresh script/);
  expect(e("empty.crowd", { threshold: 4 })).toMatch(/4★ or higher.*Settings → Refresh metadata/);
});
