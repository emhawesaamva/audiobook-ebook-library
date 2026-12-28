// Library cards: reading them from settings, and choosing the best answer
// when a book is checked at several libraries.
import test from "node:test";
import assert from "node:assert/strict";
import { cardsFromPrefs, prefsForCards, cardForBook, cardLabel, bestAvailability, MAX_CARDS } from "../src/lib/libbyCards.js";
import { holdBudgets } from "../src/lib/holdQueue.js";
import { booksNeedingLibbyCheck } from "../src/lib/libbyStatus.js";

test("an account from before cards has one card: its library code and hold limit", () => {
  assert.deepEqual(cardsFromPrefs({}), []);
  assert.deepEqual(cardsFromPrefs({ libby_key: "LAPL ", hold_limit: 10 }), [{ key: "lapl", name: "", limit: 10 }]);
});

test("saved cards are tidied, de-duplicated and capped; the first is the one older code reads", () => {
  const cards = cardsFromPrefs({ libby_key: "spl", libby_cards: [
    { key: "SPL", name: " Seattle ", limit: "20" }, { key: "kcls", limit: 0 }, { key: "spl", name: "again" }, { key: "" },
  ] });
  assert.deepEqual(cards, [{ key: "spl", name: "Seattle", limit: 20 }, { key: "kcls", name: "", limit: null }]);
  assert.deepEqual(prefsForCards(cards), { libby_cards: cards, libby_key: "spl", hold_limit: 20 });
  assert.deepEqual(prefsForCards([]), { libby_cards: [], libby_key: null, hold_limit: null });
  assert.equal(cardsFromPrefs({ libby_cards: Array.from({ length: 9 }, (_, i) => ({ key: `c${i}` })) }).length, MAX_CARDS);
  assert.equal(cardLabel(cards[0]), "Seattle");
  assert.equal(cardLabel(cards[1]), "kcls");
});

test("a library code set elsewhere since (the MCP server) leads the list", () => {
  const cards = cardsFromPrefs({ libby_key: "nypl", hold_limit: 7, libby_cards: [{ key: "spl", limit: 20 }] });
  assert.deepEqual(cards.map((c) => c.key), ["nypl", "spl"]);
  // hold_limit belonged to the old first card, not to this one.
  assert.equal(cards[0].limit, null);
});

test("the best answer: on the shelf, then the shortest wait, then any wait, then not held", () => {
  const A = { key: "a" }, B = { key: "b" }, C = { key: "c" };
  const best = (...answers) => bestAvailability(answers)?.card.key ?? null;
  const wait = (waitDays) => ({ owned: true, available: false, waitDays });
  assert.equal(best({ card: A, avail: wait(3) }, { card: B, avail: { owned: true, available: true } }), "b");
  assert.equal(best({ card: A, avail: wait(30) }, { card: B, avail: wait(9) }, { card: C, avail: wait(null) }), "b");
  assert.equal(best({ card: A, avail: { owned: false } }, { card: B, avail: wait(null) }), "b");
  // A wait of "" or null is unknown, never zero.
  assert.equal(best({ card: A, avail: wait("") }, { card: B, avail: wait(40) }), "b");
  // Ties go to the earlier card; failed lookups are ignored.
  assert.equal(best({ card: A, avail: wait(7) }, { card: B, avail: wait(7) }), "a");
  assert.equal(best({ card: A, avail: null }, { card: B, avail: { owned: false } }), "b");
  assert.equal(bestAvailability([{ card: A, avail: null }]), null);
  assert.equal(bestAvailability([{ card: A, avail: wait(3) }, { card: B, avail: null }]).answers.length, 1);
});

test("a book's Libby link opens the card its hold is on, else the card with the best availability", () => {
  const cards = [{ key: "a" }, { key: "b" }, { key: "c" }];
  const held = { hold_date: "2026-12-01", hold_weeks: 4 };
  assert.equal(cardForBook({ ...held, hold_card: "c", libby_card: "b" }, cards).key, "c");
  assert.equal(cardForBook({ hold_card: "c", libby_card: "b" }, cards).key, "b"); // no hold: hold_card is a leftover
  assert.equal(cardForBook({ libby_card: "gone" }, cards).key, "a");
  assert.equal(cardForBook({}, []), null);
});

test("holds count against their own card, and suggestions only against a card with a slot", () => {
  const cards = [{ key: "a", name: "A", limit: 2 }, { key: "b", name: "B", limit: 1 }];
  const hold = (title, hold_card) => ({ title, status: "wanttoread", hold_date: "2026-12-01", hold_weeks: 6, hold_card });
  const waiting = (title, libby_wait_days, libby_card) => ({ title, status: "wanttoread", libby_state: "wait", libby_wait_days, libby_card });
  const books = [
    hold("Held at A", "a"), hold("Held before cards", null), hold("Held at B", "b"),
    waiting("Longest, at B", 90, "b"), waiting("Next, at A", 60, "a"), waiting("No card recorded", 30, null),
  ];
  const out = holdBudgets(books, cards);
  assert.deepEqual(out.cards.map((c) => [c.card.key, c.used, c.limit, c.left]), [["a", 2, 2, 0], ["b", 1, 1, 0]]);
  assert.deepEqual(out.worth, []); // both cards are full

  const roomy = holdBudgets(books, [{ key: "a", limit: 3 }, { key: "b", limit: 1 }]);
  // B is full, so its book is skipped; A has one slot, which the next book takes.
  assert.deepEqual(roomy.worth.map((w) => [w.book.title, w.card.key]), [["Next, at A", "a"]]);

  // No limit typed: nothing is held back.
  const open = holdBudgets(books, [{ key: "a" }, { key: "b" }]);
  assert.deepEqual(open.worth.map((w) => w.book.title), ["Longest, at B", "Next, at A", "No card recorded"]);
  assert.equal(open.cards[0].left, null);
});

test("availability cached before the cards changed is looked up again", () => {
  const now = Date.parse("2026-12-28T12:00:00Z");
  const book = { title: "x", status: "wanttoread", libby_checked_at: "2026-12-28T09:00:00Z" };
  assert.equal(booksNeedingLibbyCheck([book], { now }).length, 0);
  assert.equal(booksNeedingLibbyCheck([book], { now, since: "2026-12-28T10:00:00Z" }).length, 1);
  assert.equal(booksNeedingLibbyCheck([book], { now, since: "2026-12-28T08:00:00Z" }).length, 0);
});
