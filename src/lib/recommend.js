// Verified picks: what turns the model's candidates into recommendations the
// app is willing to show.
//
// The model names books from memory. Some don't exist, some exist but not in
// this format, and some are a different edition of a book already on the shelf.
// Each candidate is looked up in the kind's catalogue (Audible for audiobooks,
// Google Books for ebooks); one with no match is dropped, and one with a match
// takes its cover, narrator, length, series and rating from the catalogue
// rather than from the model.
//
// Pure apart from the `search` it is given (src/lib/metadata.js searchBooks in
// the app, a stub in tests).
import { sameTitle, titleKey } from "./bookUtils.js";

const norm = (s) => (s ?? "").toLowerCase().replace(/[^a-z ]/g, " ").replace(/\s+/g, " ").trim();
const firstAuthor = (s) => norm(String(s ?? "").split(/,|&|\band\b/i)[0]);
const surname = (s) => s.split(" ").pop();

// Do two author credits name the same writer? A missing author on either side
// doesn't count as disagreement. Catalogue credits list co-authors and
// translators ("Andy Weir, Nenad Savic — Translator"), so the test is whether
// either side's first author's surname appears in the other.
export function authorsAgree(a, b) {
  const x = norm(a), y = norm(b);
  if (!x || !y) return true;
  const sx = surname(firstAuthor(a)), sy = surname(firstAuthor(b));
  return (!!sx && y.split(" ").includes(sx)) || (!!sy && x.split(" ").includes(sy));
}

// The catalogue result that is this pick, or null. The title must match and
// the authors must not disagree: a short title ("Run", "Rapport") is not enough
// on its own.
export function matchPick(pick, results) {
  return (results ?? []).find((r) => r?.title && sameTitle(r.title, pick.title) && authorsAgree(pick.author, r.author)) ?? null;
}

async function mapLimit(items, limit, fn) {
  const out = new Array(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i]);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return out;
}

// picks: the model's candidates ({ title, author, why, … }), best first.
// search(q, limit, kind) -> { source, results }; source: what the kind's own
// catalogue reports (config.metadata.source). A reply from anywhere else is a
// fallback (the catalogue was down, or had nothing) and verifies nothing.
//
// Returns { checked, picks }:
//   checked true  — the catalogue answered. picks holds only the candidates it
//                   has, each with verified: true and catalog: <the result>,
//                   in the model's order, one per catalogue book.
//   checked false — the catalogue answered for none of them, so it is treated
//                   as unreachable. Every candidate comes back with
//                   verified: false, and the caller says so on screen.
export async function verifyPicks(picks, { search, kind, source, concurrency = 4 }) {
  const looked = await mapLimit(picks, concurrency, async (pick) => {
    try {
      const reply = await search(`${pick.title} ${pick.author ?? ""}`.trim(), 5, kind);
      const answered = reply?.source === source;
      return { pick, answered, hit: answered ? matchPick(pick, reply.results) : null };
    } catch {
      return { pick, answered: false, hit: null };
    }
  });

  if (!looked.some((l) => l.answered)) {
    return { checked: false, picks: picks.map((p) => ({ ...p, verified: false, catalog: null })) };
  }

  const seen = new Set();
  const verified = [];
  for (const { pick, hit } of looked) {
    if (!hit) continue;
    const key = hit.asin || hit.google_id || titleKey(hit.title);
    if (seen.has(key)) continue;
    seen.add(key);
    verified.push({ ...pick, verified: true, catalog: hit });
  }
  return { checked: true, picks: verified };
}

// What of a pick is kept when its search is saved: the model's reason and the
// catalogue fields the card and the add button use, nothing else.
// The kind's own fields (narrator and length, or page count) come from its
// config, as everywhere else.
const CATALOG_KEPT = ["title", "author", "cover_url", "year", "asin", "isbn", "google_id", "series",
  "description", "public_rating", "genre", "subgenre"];
export function pickForSaving(pick, config) {
  const c = pick.catalog;
  const kept = [...CATALOG_KEPT, ...config.fields.map((f) => f.key)];
  return {
    title: pick.title, author: pick.author ?? null, year: pick.year ?? null,
    why: pick.why ?? "", similarity: pick.similarity ?? "", genre: pick.genre ?? "", subgenre: pick.subgenre ?? "",
    verified: pick.verified !== false,
    catalog: c ? Object.fromEntries(kept.filter((k) => c[k] != null).map((k) => [k, c[k]])) : null,
  };
}

// Is a pick already on the shelf, or turned down? Checked on the model's title
// and, once verified, on the catalogue's title and id too: "The Martian
// (Unabridged)" and a different ASIN can both be the book the reader owns.
// owned: [{ title, asin }] (every row, volumes included); rejected: [title].
export function makeExcluder({ owned = [], rejected = [] }) {
  const ids = new Set(owned.map((b) => b.asin).filter(Boolean));
  const titles = [...owned.map((b) => b.title), ...rejected].filter(Boolean);
  const taken = (title) => !!title && titles.some((t) => sameTitle(t, title));
  return (pick) => taken(pick.title) || taken(pick.catalog?.title) || (!!pick.catalog?.asin && ids.has(pick.catalog.asin));
}
