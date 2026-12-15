// Pure helpers over the in-memory book shape produced by db.loadBooks():
// top-level rows, with series headers carrying a `books` array of child rows.

import { kindConfig, kindT } from "../kinds/index.js";
import { bookColumns } from "../kinds/sharedFields.js";

export function getStatus(book) {
  if (!book.is_series || !book.books?.length) return book.status;
  const subs = book.books;
  if (subs.some((b) => b.status === "reading")) return "reading";
  if (subs.length && subs.every((b) => b.status === "read")) return "read";
  if (subs.some((b) => b.status === "wanttoread")) return "wanttoread";
  if (subs.some((b) => b.status === "recommended")) return "recommended";
  if (subs.some((b) => b.status === "dnf")) return "dnf";
  return book.status;
}

export function calcSeriesRating(book) {
  if (!book.is_series) return Number(book.rating) || 0;
  if (!book.books?.length) return 0;
  const rated = book.books.filter((b) => Number(b.rating) > 0);
  if (!rated.length) return 0;
  return Math.round((rated.reduce((s, b) => s + Number(b.rating), 0) / rated.length) * 10) / 10;
}

// Status names, in the order the form lists them. The words are the kind's
// ("Want to Listen" for audiobooks); STATUS_LABEL / STATUS_SHORT are the
// audiobook ones, for code that has no kind to hand.
const STATUS_ORDER = ["read", "reading", "wanttoread", "recommended", "dnf"];
export const statusLabels = (t) => Object.fromEntries(STATUS_ORDER.map((s) => [s, t(`status.${s}`)]));
export const statusShort = (t) => Object.fromEntries(STATUS_ORDER.map((s) => [s, t(`statusShort.${s}`)]));
export const STATUS_LABEL = statusLabels(kindT());
export const STATUS_SHORT = statusShort(kindT());

// Genre taxonomy modeled on Audible's top-level categories (the source of our
// metadata) merged with Goodreads/StoryGraph conventions. Grouped for the
// form's select; GENRES stays a flat list for any code that needs one.
export const genreGroups = (t) => ({
  Fiction: [
    "Science Fiction", "Fantasy", "Horror", "Thriller", "Mystery", "Crime",
    "Romance", "Historical Fiction", "Literary Fiction", "Contemporary Fiction",
    "Classics", "Action & Adventure", "Comedy", "Westerns", "Short Stories",
    "Poetry & Drama",
  ],
  Nonfiction: [
    "Memoir", "Biography", "History", "True Crime", "Self-Help",
    "Business & Finance", "Science & Technology", "Health & Wellness",
    "Religion & Spirituality", "Politics & Society", "Sports & Outdoors",
    "Travel", "Arts & Entertainment",
  ],
  [t("genreGroup.young")]: ["Young Adult", "Middle Grade", "Children"],
  "": ["Other"],
});
export const GENRE_GROUPS = genreGroups(kindT());

export const GENRES = Object.values(GENRE_GROUPS).flat();

export { fmtDuration, fmtHours } from "../kinds/format.js";

// Length, in the kind's unit (plan R3-03). The two formulas differ on purpose
// and must not be merged:
//
// effortWithRereads: what a top-level entry represents, re-listens included
// (series sum their finished volumes; a standalone counts when read). This is
// log_reread's listened_minutes.
const inYearOf = (year) => (b) =>
  !year || (b.date_finished && new Date(b.date_finished + "T00:00:00").getFullYear() === year);
export function effortWithRereads(book, year = null, config = kindConfig("audiobook")) {
  const of = config.effort.of;
  const rows = book.is_series ? (book.books ?? []) : [book];
  return rows
    .filter((b) => b.status === "read" && of(b) && inYearOf(year)(b))
    .reduce((s, b) => s + of(b) * (1 + (b.reread_count || 0)), 0);
}

// effortFinished: one finished book's length, no re-listen multiplier. What
// computeStats totals ("Listened in Y", hours_ever). Undated finished books
// count all-time only.
export function effortFinished(book, year = null, config = kindConfig("audiobook")) {
  if (book.status !== "read" || !inYearOf(year)(book)) return 0;
  return config.effort.of(book) ?? 0;
}

// Flatten an entry list into individual listenable rows (series expanded).
export function flattenBooks(books) {
  return books.flatMap((b) => (b.is_series ? (b.books ?? []) : [b]));
}

// The library header's numbers. Books, not entries: every volume of a series
// counts, so the header agrees with Stats and the MCP's get_library (it used to
// count a series once, by its derived status — 132 "finished" against Stats'
// 249). A volume counts as loved if it or its whole series is marked loved.
// Takes the nested entry list the app holds (series carry .books).
export function libraryCounts(entries) {
  const books = entries.flatMap((e) =>
    e.is_series ? (e.books ?? []).map((v) => (e.loved && !v.loved ? { ...v, loved: true } : v)) : [e]
  );
  const by = (s) => books.filter((b) => b.status === s).length;
  return { read: by("read"), reading: by("reading"), want: by("wanttoread"), loved: books.filter((b) => b.loved).length };
}

// Normalized key for "is this the same book?" title comparisons: lowercase,
// subtitle (after a colon) dropped, punctuation stripped, leading article gone.
export function titleKey(t) {
  return (t ?? "")
    .toLowerCase()
    .split(":")[0]
    .replace(/[^a-z0-9 ]/g, " ")
    .replace(/^(the|a|an) /, "")
    .replace(/\s+/g, " ")
    .trim();
}

export function sameTitle(a, b) {
  const ka = titleKey(a), kb = titleKey(b);
  if (!ka || !kb) return false;
  return ka === kb ||
    (ka.length >= 8 && kb.startsWith(ka)) ||
    (kb.length >= 8 && ka.startsWith(kb));
}

// The audiobook store link. Kind-aware code uses config.links.store; this name
// stays for the MCP server and anything else that only knows audiobooks.
export function audibleSearchUrl(book, affiliateTag = null) {
  return kindConfig("audiobook").links.store(book, affiliateTag);
}

// Libby search deep link. With a library code (the slug from the user's
// libbyapp.com URL, e.g. "lapl") it searches their library directly;
// otherwise it falls back to OverDrive's universal catalog search, filtered to
// English like the Libby link. Audiobook searches also filter by format
// (parameters read from overdrive.com by Em, 2026-12-15). Ebook searches stay
// language-only: OverDrive's ebook format value hasn't been checked.
export function libbySearchUrl(book, libraryKey, segment = kindConfig("audiobook").libby.searchSegment) {
  const q = encodeURIComponent(`${book.title} ${book.author ?? ""}`.trim());
  if (libraryKey) {
    return `https://libbyapp.com/search/${encodeURIComponent(libraryKey)}/search/scope-auto/${segment}/query-${q}/language-en/page-1`;
  }
  const format = segment === "audiobooks" ? "&f-formatClassification=Audiobook" : "";
  return `https://www.overdrive.com/search?q=${q}&f-languages=en${format}`;
}

// ---- library holds ----
// A hold is an indicator, not a status: hold_weeks (the wait Libby quoted) plus
// hold_date (when it was recorded). Remaining wait counts down from there, so a
// 10-week hold placed 2 weeks ago reads 8 weeks. Both columns move together —
// either missing means no hold.
export function hasHold(book) {
  return !!(book?.hold_date && Number(book?.hold_weeks) > 0);
}

// Whole weeks left before the quoted wait elapses. 0 means the estimate has
// run out (the book may be ready); the hold is kept until the user clears it.
export function holdWeeksLeft(book) {
  if (!hasHold(book)) return null;
  // Parse as local midnight — "2026-08-16" alone parses as UTC and can land on
  // the previous day west of Greenwich, shifting every countdown by a day.
  const ready = new Date(`${book.hold_date}T00:00:00`);
  ready.setDate(ready.getDate() + Number(book.hold_weeks) * 7);
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const days = Math.round((ready - today) / 86_400_000);
  return days <= 0 ? 0 : Math.ceil(days / 7);
}

// Section heading for the Holds tab. Expired holds group first under wording
// that stays honest about the estimate: Libby's quote is a guess, not a promise.
export function holdGroupLabel(weeksLeft) {
  if (weeksLeft === 0) return "These may be ready now";
  return weeksLeft === 1 ? "1 week" : `${weeksLeft} weeks`;
}

export function goodreadsSearchUrl(book) {
  return book.goodreads_url ||
    `https://www.goodreads.com/search?q=${encodeURIComponent(`${book.title} ${book.author ?? ""}`.trim())}`;
}

// Deterministic tinted placeholder for books without covers.
const PLACEHOLDER_HUES = [18, 42, 88, 152, 200, 230, 268, 312, 350];
export function placeholderHue(title) {
  let h = 0;
  for (const c of title ?? "") h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return PLACEHOLDER_HUES[h % PLACEHOLDER_HUES.length];
}

// ---- write-path shaping (used by db.js before every insert/update) ----

// The audiobook kind's writable columns, from the field registry
// (src/kinds/sharedFields.js + the kind's own). Exported for
// test/mcp-scope-columns.test.js, which probes the MCP write boundary with
// every column here. Not for mutation.
export const BOOK_COLUMNS = bookColumns(kindConfig("audiobook"));

// Shape a write for a kind's books (plan R3-02): keep only that kind's columns,
// "" → null, series headers carry no rating or status of their own (both are
// derived from the volumes), and a non-positive or non-numeric rating is null.
const columnsByConfig = new WeakMap();
export function cleanFields(fields, config) {
  if (!config?.fields) throw new Error("cleanFields needs a kind config");
  if (!columnsByConfig.has(config)) columnsByConfig.set(config, bookColumns(config));
  const columns = columnsByConfig.get(config);
  const out = {};
  for (const [k, v] of Object.entries(fields)) {
    if (columns.has(k)) out[k] = v === "" ? null : v;
  }
  // Series headers keep rating/status NULL (derived from children).
  if (out.is_series) { out.rating = null; out.status = null; }
  if (out.rating != null && !(Number(out.rating) > 0)) out.rating = null;
  return out;
}

// ---- listening dates ----
// Local calendar date, not UTC — toISOString() rolls over to tomorrow's date in
// the evening for anyone west of Greenwich, which throws off every consumer
// that treats the string as local midnight (holdWeeksLeft, date_started, etc).
// Server-side callers with no meaningful local zone (api/_lib/mcp-tools.js)
// pass the client's date in explicitly rather than inheriting the host's UTC.
export function today() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

// The side effects a status carries with it, applied by every write path (the
// book form, the series sub-form, and the MCP write tools) so they cannot drift.

// Statuses that mean the book is no longer something you have yet to get to.
const OUT_OF_QUEUE_STATUSES = ["reading", "read", "dnf"];

export function withStatusEffects(fields, prev, now = today()) {
  const out = { ...fields };
  // Listening dates, still editable in the form afterwards.
  if (out.status === "reading" && !out.date_started) out.date_started = now;
  if (out.status === "read" && !out.date_finished) {
    out.date_finished = now;
    if (!out.date_started && prev?.date_started) out.date_started = prev.date_started;
  }
  // Up Next holds what you have yet to start, so moving into any of those
  // statuses drops the queue slot — the same exit the drawer's play button
  // gives you. The key is always written, never just left off: the book form
  // round-trips the whole row, so it would otherwise re-save the stale slot it
  // was loaded with.
  //
  // On the move, not on every save: queueing something you have already read is
  // a re-listen, a deliberate thing to do, and editing that book's notes later
  // must not quietly evict it. Only the status actually changing does that.
  const leavingQueue = OUT_OF_QUEUE_STATUSES.includes(out.status) && out.status !== prev?.status;
  if (leavingQueue) out.queue_position = null;
  return out;
}

// ---- recommendation audience guardrail ----
// Shared by the in-app recommender (src/lib/ai.js, where it goes into a
// server-controlled system prompt) and the MCP server (api/_lib/mcp-tools.js,
// where it is handed to the connecting model as an instruction it is asked to
// honour). One definition, because the two must not drift.
// The sentences are the kind's (config.prompts.audience); these stay the one
// definition both callers use.
export const ADULT_AUDIENCE_GUIDANCE = kindConfig("audiobook").prompts.audience.adult;

export function audienceInstruction(ageGroup, config = kindConfig("audiobook")) {
  if (ageGroup === "children") return config.prompts.audience.children;
  if (ageGroup === "teens") return config.prompts.audience.teens;
  return null;
}
