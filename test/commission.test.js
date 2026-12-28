// Commissions are off: no store link carries an affiliate tag, whatever tag is
// saved (src/lib/commission.js).
import test from "node:test";
import assert from "node:assert/strict";
import { COMMISSIONS, withTag } from "../src/lib/commission.js";
import { kindConfig } from "../src/kinds/index.js";

test("no store link carries an affiliate tag", () => {
  assert.equal(COMMISSIONS, false);
  for (const kind of ["audiobook", "ebook"]) {
    assert.doesNotMatch(kindConfig(kind).links.store({ title: "Dune", author: "Frank Herbert" }, "mine-20"), /tag=|mine-20/);
  }
});

test("the switch is all that would bring it back", () => {
  assert.equal(withTag("https://x/s?k=a", "mine-20", true), "https://x/s?k=a&tag=mine-20");
  assert.equal(withTag("https://x/s?k=a", null, true), "https://x/s?k=a");
});
