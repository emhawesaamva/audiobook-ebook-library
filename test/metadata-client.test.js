// The browser client's URLs (plan R4-01): AudioLib's are unchanged; other
// kinds add &kind=.
import test from "node:test";
import assert from "node:assert/strict";
import { searchBooks, seriesVolumes, libbyAvailability } from "../src/lib/metadata.js";

function capture() {
  const urls = [];
  globalThis.fetch = async (url) => { urls.push(String(url)); return { ok: true, json: async () => ({}) }; };
  return urls;
}

test("audiobook URLs are exactly what they were", async () => {
  const urls = capture();
  await searchBooks("Dune Herbert", 5);
  await seriesVolumes("B0SERIES");
  await libbyAvailability("lapl", "Dune", "Frank Herbert");
  await searchBooks("Dune", 3, "audiobook");
  assert.deepEqual(urls, [
    "/api/metadata?q=Dune%20Herbert&limit=5",
    "/api/metadata?series=B0SERIES",
    "/api/metadata?libby=lapl&q=Dune&author=Frank%20Herbert",
    "/api/metadata?q=Dune&limit=3",
  ]);
});

test("another kind is sent along", async () => {
  const urls = capture();
  await searchBooks("Dune", 3, "ebook");
  await seriesVolumes("B0SERIES", "ebook");
  await libbyAvailability("lapl", "Dune", null, "ebook");
  assert.ok(urls.every((u) => u.endsWith("&kind=ebook")), urls.join("\n"));
});
