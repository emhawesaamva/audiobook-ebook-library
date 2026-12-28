// "Best way to get it": the one line of advice, and the store offer it reads.
import test from "node:test";
import assert from "node:assert/strict";
import { bestWay, libraryFromBook, money } from "../src/lib/bestWay.js";
import { productOffer } from "../api/_lib/metadata-core.js";

const NOW = Date.parse("2026-12-28T00:00:00Z");
const plan = (plan_name, start = "2020-07-02T00:00:00Z", end = "2099-12-31T00:00:00Z") => ({ plan_name, start_date: start, end_date: end });
const product = (extra = {}) => ({
  is_buyable: true,
  price: { credit_price: 1.0, list_price: { base: 25.219999313354492, currency_code: "USD" } },
  plans: [plan("AccessViaMusic", "1970-01-01T00:00:00Z")],
  ...extra,
});

test("the store offer: list price, credit, and only the plans that are understood", () => {
  assert.deepEqual(productOffer(product(), NOW), { price: { amount: 25.22, currency: "USD" }, credit: true, included: [] });
  assert.deepEqual(productOffer(product({ plans: [plan("US Minerva"), plan("KindleUnlimited"), plan("Free Tier")] }), NOW).included,
    ["audible_plus", "kindle_unlimited"]);
  // A plan that has ended, or hasn't started, includes nothing.
  assert.deepEqual(productOffer(product({ plans: [plan("US Minerva", "2020-07-02T00:00:00Z", "2026-01-01T00:00:00Z")] }), NOW).included, []);
  assert.deepEqual(productOffer(product({ plans: [plan("US Minerva", "2027-06-01T00:00:00Z")] }), NOW).included, []);
  // Nothing known is null, not an empty offer.
  assert.equal(productOffer({ title: "x" }, NOW), null);
  assert.equal(productOffer(null, NOW), null);
  assert.equal(productOffer({ price: { credit_price: 1 }, is_buyable: false }, NOW), null);
});

const offer = { price: { amount: 25.22, currency: "USD" }, credit: true, included: [] };
const SPL = { key: "spl", name: "Seattle" };

test("a copy on the shelf beats everything", () => {
  const out = bestWay({ library: { owned: true, available: true, card: SPL }, offer: { ...offer, included: ["audible_plus"] }, subs: { audible: true } });
  assert.deepEqual(out, { way: "borrow", text: "Borrow it now from your library", alt: null });
  assert.equal(bestWay({ library: { owned: true, available: true, card: SPL }, several: true }).text, "Borrow it now at Seattle");
});

test("a subscription counts only when the reader has declared it", () => {
  const plus = { ...offer, included: ["audible_plus", "kindle_unlimited"] };
  assert.equal(bestWay({ offer: plus, subs: { audible: true } }).way, "included");
  assert.match(bestWay({ offer: plus, subs: { kindleUnlimited: true } }).text, /Kindle Unlimited/);
  assert.equal(bestWay({ offer: plus, subs: {} }).way, "buy");
  // Included beats waiting for a library copy.
  assert.equal(bestWay({ library: { owned: true, available: false, waitDays: 40 }, offer: plus, subs: { audible: true } }).way, "included");
});

test("a library wait is the advice, with the paid route beside it", () => {
  const out = bestWay({ library: { owned: true, available: false, waitDays: 21, card: SPL }, offer, subs: { audible: true }, several: true });
  assert.equal(out.way, "hold");
  assert.equal(out.text, "Place a hold at Seattle: about 3 weeks");
  assert.equal(out.alt, "Use a credit, or pay the list price of $25.22");
  assert.equal(bestWay({ library: { owned: true, available: false, waitDays: 3 } }).text, "Place a hold: about 3 days");
  // A missing estimate is not "0 days".
  assert.equal(bestWay({ library: { owned: true, available: false, waitDays: null } }).text, "Place a hold: there is a wait");
  assert.equal(bestWay({ library: { owned: true, available: false, waitDays: "" } }).alt, null);
});

test("buying: a credit or cash, whichever is cheaper when the credit's cost is known", () => {
  const cheap = { price: { amount: 7.99, currency: "USD" }, credit: true, included: [] };
  assert.equal(bestWay({ offer: cheap, subs: { audible: true, creditCost: 14.95 } }).way, "buy");
  assert.match(bestWay({ offer: cheap, subs: { audible: true, creditCost: 14.95 } }).text, /\$7\.99/);
  assert.equal(bestWay({ offer, subs: { audible: true, creditCost: 14.95 } }).text, "Use a credit: the list price is $25.22");
  assert.equal(bestWay({ offer, subs: { audible: true } }).way, "credit");
  // Not a member: there is no credit to use.
  assert.equal(bestWay({ offer, subs: {} }).text, "Buy it on Audible: list price $25.22");
  assert.equal(bestWay({ library: { owned: false }, offer, subs: {} }).way, "buy");
});

test("with nothing known there is no advice", () => {
  assert.equal(bestWay({}), null);
  assert.equal(bestWay({ library: { owned: false }, offer: null }), null);
  assert.equal(bestWay({ offer: { price: null, credit: false, included: ["audible_plus"] }, subs: {} }), null);
  assert.equal(money(null), null);
  assert.equal(money({ amount: 9, currency: "GBP" }), "£9.00");
});

test("a saved book's cached availability reads the same way", () => {
  const cards = [{ key: "a" }, SPL];
  assert.equal(libraryFromBook({}, cards), null);
  assert.deepEqual(libraryFromBook({ libby_state: "available", libby_card: "spl" }, cards), { owned: true, available: true, waitDays: null, card: SPL });
  assert.deepEqual(libraryFromBook({ libby_state: "wait", libby_wait_days: 12 }, cards), { owned: true, available: false, waitDays: 12, card: cards[0] });
  assert.equal(libraryFromBook({ libby_state: "absent" }, cards).owned, false);
});
