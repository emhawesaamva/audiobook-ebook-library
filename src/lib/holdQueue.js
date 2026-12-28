// The hold-aware queue: what the Holds tab works out from holds, the library's
// availability and the reader's own pace. Pure; `now` is passed in.
//
// A hold's wait is the one the reader typed when placing it, counted down
// (bookUtils holdWeeksLeft). The library's live figure is not used to correct
// it: OverDrive's estimate is the wait for a hold placed today, not for a
// reader already in the queue. What the live check can say is that copies are
// on the shelf, which means a hold on that book has very likely come through.
import { hasHold } from "./bookUtils.js";

const DAY = 86_400_000;
const flat = (books) => books.flatMap((b) => (b.is_series ? (b.books ?? []) : [b]));
const midnight = (d) => { const x = new Date(d); x.setHours(0, 0, 0, 0); return x; };

// Days until a hold's quoted wait runs out; 0 once it has.
export function holdDaysLeft(book, now = Date.now()) {
  if (!hasHold(book)) return null;
  const ready = new Date(`${book.hold_date}T00:00:00`);
  ready.setDate(ready.getDate() + Number(book.hold_weeks) * 7);
  return Math.max(0, Math.round((ready - midnight(now)) / DAY));
}

// A held book whose library copies are available right now.
export function holdLikelyReady(book) {
  return hasHold(book) && book.libby_state === "available";
}

// How much the reader gets through in a day, in the kind's own unit (minutes
// listened, or pages): everything finished in the last `window` days, over
// that window. Tried over 90 days, then a year. null when fewer than two dated
// books with a known length were finished: one book is not a pace.
export function readingPace(books, config, now = Date.now()) {
  for (const window of [90, 365]) {
    const since = now - window * DAY;
    const done = flat(books).filter((b) => {
      if (b.status !== "read" || !b.date_finished || !(Number(config.effort.of(b)) > 0)) return false;
      const t = new Date(`${b.date_finished}T00:00:00`).getTime();
      return t >= since && t <= now;
    });
    if (done.length >= 2) {
      return { perDay: done.reduce((n, b) => n + Number(config.effort.of(b)), 0) / window, books: done.length, window };
    }
  }
  return null;
}

// Books to read while waiting: wanted or recommended, on the library's shelf
// now, not on hold, and short enough to finish at the reader's pace before the
// next hold is due. Longest first: the one that best fills the gap.
// Returns { horizon, next, pace, picks: [{ book, days }] }; picks is empty
// when there is no pending hold or no pace to judge by.
export function bridgePicks(books, config, now = Date.now()) {
  const rows = flat(books);
  const pending = rows.filter(hasHold)
    .map((book) => ({ book, days: holdDaysLeft(book, now) }))
    .filter((h) => h.days > 0 && !holdLikelyReady(h.book))
    .sort((a, z) => a.days - z.days);
  const next = pending[0] ?? null;
  const pace = readingPace(books, config, now);
  if (!next || !pace) return { horizon: next?.days ?? null, next: next?.book ?? null, pace, picks: [] };

  const picks = rows
    .filter((b) => ["wanttoread", "recommended"].includes(b.status) && !hasHold(b) && b.libby_state === "available")
    .map((book) => ({ book, days: Math.max(1, Math.ceil(Number(config.effort.of(book)) / pace.perDay)) }))
    .filter((p) => Number(config.effort.of(p.book)) > 0 && p.days <= next.days)
    .sort((a, z) => z.days - a.days || (a.book.title ?? "").localeCompare(z.book.title ?? ""));
  return { horizon: next.days, next: next.book, pace, picks };
}

// Hold slots: how many are used, how many are left of the card's limit (null
// when the reader hasn't said what it is), and which wanted books most deserve
// one: owned by the library, all copies out, not yet held, longest wait first,
// since the longest queue is the one to join soonest.
export function holdBudget(books, limit, max = 3) {
  const rows = flat(books);
  const used = rows.filter(hasHold).length;
  const cap = Number(limit) > 0 ? Math.floor(Number(limit)) : null;
  const worth = rows
    .filter((b) => ["wanttoread", "recommended"].includes(b.status) && !hasHold(b) && b.libby_state === "wait")
    .sort((a, z) => (Number(z.libby_wait_days) || 0) - (Number(a.libby_wait_days) || 0) || (a.title ?? "").localeCompare(z.title ?? ""));
  const left = cap == null ? null : Math.max(0, cap - used);
  return { used, limit: cap, left, worth: worth.slice(0, left == null ? max : Math.min(max, left)) };
}

// The same sums with several library cards. cards: [{ key, name, limit }]
// (src/lib/libbyCards.js), first card first. A hold counts against the card it
// was recorded on (hold_card); one recorded before cards, or on a card since
// removed, counts against the first.
//
// worth: wanted books whose copies are all out, longest wait first, each
// against the card that reported the shortest wait for it (libby_card). A book
// is left out when that card has no slot left, and each suggestion uses one.
// Returns { used, cards: [{ card, used, limit, left }], worth: [{ book, card }] }.
export function holdBudgets(books, cards, max = 3) {
  const rows = flat(books);
  const first = cards[0] ?? null;
  const known = (key) => cards.find((c) => c.key === key) ?? first;
  const held = rows.filter(hasHold);
  const perCard = cards.map((card) => {
    const used = held.filter((b) => known(b.hold_card) === card).length;
    const limit = Number(card.limit) > 0 ? Math.floor(Number(card.limit)) : null;
    return { card, used, limit, left: limit == null ? null : Math.max(0, limit - used) };
  });
  const left = new Map(perCard.map((p) => [p.card, p.left]));
  const worth = [];
  const waiting = rows
    .filter((b) => ["wanttoread", "recommended"].includes(b.status) && !hasHold(b) && b.libby_state === "wait")
    .sort((a, z) => (Number(z.libby_wait_days) || 0) - (Number(a.libby_wait_days) || 0) || (a.title ?? "").localeCompare(z.title ?? ""));
  for (const book of waiting) {
    if (worth.length >= max) break;
    const card = known(book.libby_card);
    const slots = left.get(card);
    if (slots === 0) continue;
    if (slots != null) left.set(card, slots - 1);
    worth.push({ book, card });
  }
  return { used: held.length, cards: perCard, worth };
}
