// Library cards. A reader can belong to more than one library; each card is a
// Libby library code, a name to tell them apart, and how many holds it allows.
// Pure: the app, the tests and the Holds tab's sums all read from here.
//
// Cards live in the account's settings (user_settings.settings.libby_cards).
// settings.libby_key stays the first card's code and settings.hold_limit its
// limit, for sessions and tools from before cards that read those two.
import { hasHold } from "./bookUtils.js";

export const MAX_CARDS = 5;

const clean = (c) => {
  const limit = Math.floor(Number(c?.limit));
  return {
    key: String(c?.key ?? "").trim().toLowerCase(),
    name: String(c?.name ?? "").trim().slice(0, 40),
    limit: limit > 0 && limit < 100 ? limit : null,
  };
};
const tidy = (list) => {
  const seen = new Set();
  return (list ?? []).map(clean).filter((c) => c.key && !seen.has(c.key) && seen.add(c.key)).slice(0, MAX_CARDS);
};

// The cards an account has, first one first. An account from before cards has
// only libby_key (and perhaps hold_limit): that is its one card. A libby_key
// that isn't among the saved cards was set elsewhere since (the MCP server's
// set_libby_key), so it leads the list.
export function cardsFromPrefs(prefs = {}) {
  const saved = tidy(Array.isArray(prefs.libby_cards) ? prefs.libby_cards : []);
  const key = String(prefs.libby_key ?? "").trim().toLowerCase();
  if (!key || saved.some((c) => c.key === key)) return saved;
  return tidy([{ key, limit: saved.length ? null : prefs.hold_limit }, ...saved]);
}

// What to save for a list of cards.
export function prefsForCards(cards) {
  const list = tidy(cards);
  return { libby_cards: list, libby_key: list[0]?.key ?? null, hold_limit: list[0]?.limit ?? null };
}

export const cardLabel = (card) => card?.name || card?.key || "";
export const cardFor = (cards, key) => (key ? (cards ?? []).find((c) => c.key === key) ?? null : null);

// The card a book's Libby link should open: the one its hold is on, else the
// one that last reported the best availability, else the first.
export function cardForBook(book, cards) {
  return (hasHold(book) ? cardFor(cards, book?.hold_card) : null) ?? cardFor(cards, book?.libby_card) ?? cards?.[0] ?? null;
}

const days = (avail) => {
  const raw = avail?.waitDays;
  const n = raw == null || raw === "" ? NaN : Number(raw);
  return Number.isFinite(n) ? n : null;
};
// Lower is better: on the shelf, then the shortest known wait, then a wait
// with no estimate, then a library that doesn't have it.
const rank = (avail) => {
  if (!avail?.owned) return [3, 0];
  if (avail.available) return [0, 0];
  const d = days(avail);
  return d == null ? [2, 0] : [1, d];
};

// answers: [{ card, avail }], one per card; avail is null where the lookup
// failed. Returns the best { card, avail }, with every answer that came back,
// or null when none did (nothing is known, so nothing should be cached).
// Ties go to the earlier card.
export function bestAvailability(answers) {
  const got = (answers ?? []).filter((a) => a?.avail);
  if (!got.length) return null;
  const best = got.reduce((a, b) => {
    const [ra, da] = rank(a.avail), [rb, db] = rank(b.avail);
    return rb < ra || (rb === ra && db < da) ? b : a;
  });
  return { card: best.card, avail: best.avail, answers: got };
}
