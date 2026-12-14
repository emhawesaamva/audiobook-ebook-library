import { test, expect } from "vitest";
import { kindConfig } from "../../src/kinds/index.js";
import { normalizeVolume } from "../../api/_lib/metadata-core.js";

test("P-56 polarizing", () => {
  // Google Books has no rating distribution, so an ebook pick is never marked
  // polarizing; a rating is shown only with 10 or more ratings.
  const v = (n) => normalizeVolume({ id: "x", volumeInfo: { title: "T", averageRating: 3.1, ratingsCount: n } });
  expect(v(500).public_rating).toEqual({ average: 3.1, count: 500, polarizing: false });
  expect(v(9).public_rating).toBeNull();
  expect(kindConfig("ebook").strings["recommend.polarizingTitle"]).toMatch(/^Readers either love this or hate it/);
});
