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
import { makeNarratorBlock } from "./narrators.js";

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
//
// onProgress({ done, total, pick, found, hit }) is called as each lookup comes back,
// in the order they finish, so a waiting screen can count them.
//
// blockedNarrators: listings read by one of them are passed over, so another
// edition of the same book can still match.
export async function verifyPicks(picks, { search, kind, source, concurrency = 4, onProgress, blockedNarrators = [] }) {
  const blocked = makeNarratorBlock(blockedNarrators);
  let done = 0;
  const looked = await mapLimit(picks, concurrency, async (pick) => {
    let out;
    try {
      const reply = await search(`${pick.title} ${pick.author ?? ""}`.trim(), 5, kind);
      const answered = reply?.source === source;
      out = { pick, answered, hit: answered ? matchPick(pick, (reply.results ?? []).filter((r) => !blocked(r?.narrator))) : null };
    } catch {
      out = { pick, answered: false, hit: null };
    }
    try { onProgress?.({ done: ++done, total: picks.length, pick, found: !!out.hit, hit: out.hit }); } catch { /* a display problem must not fail the search */ }
    return out;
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

// A series the reader hasn't started is recommended from its first book.
//
// The prompt asks the model for that, and it mostly complies, but it also names
// the volume it likes best ("Mort", book 4 of Discworld). A verified pick that
// is a later volume is swapped for book one of the same series, unless the
// reader already has any volume of it: then they have started, and the later
// book stands.
//
// volumes(seriesAsin) -> { volumes: [catalogue results with .position] }
// (src/lib/metadata.js seriesVolumes). owned: [{ title, asin }], every row.
// A swapped pick keeps the model's reason, which was written about the later
// book, so it carries instead_of: { title, position } and the card says so.
// A series that can't be listed, or has no numbered first book, is left alone.
export async function startAtBookOne(picks, { volumes, owned = [] }) {
  const ids = new Set(owned.map((b) => b.asin).filter(Boolean));
  const has = (v) => (!!v.asin && ids.has(v.asin)) || owned.some((b) => b.title && v.title && sameTitle(b.title, v.title));
  const listed = new Map();
  const list = (asin) => {
    if (!listed.has(asin)) listed.set(asin, Promise.resolve().then(() => volumes(asin)).catch(() => null));
    return listed.get(asin);
  };

  const swapped = await Promise.all(picks.map(async (pick) => {
    const series = pick.catalog?.series;
    if (pick.verified === false || !series?.asin || !(Number(series.position) > 1)) return pick;
    const vols = (await list(series.asin))?.volumes ?? [];
    if (!vols.length || vols.some(has)) return pick;
    const first = vols.find((v) => Number(v.position) === 1);
    if (!first?.title) return pick;
    return {
      ...pick,
      title: first.title, author: first.author ?? pick.author, year: first.year ?? null,
      catalog: { ...first, series: { asin: series.asin, title: series.title, position: 1 } },
      instead_of: { title: pick.catalog.title || pick.title, position: Number(series.position) },
    };
  }));

  // Two later volumes of one series both become its first book, and the model
  // may have named that book as well: keep the first of each.
  const seen = new Set();
  return swapped.filter((pick) => {
    const c = pick.catalog;
    if (!c) return true;
    const key = c.asin || c.google_id || titleKey(c.title);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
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
    ...(pick.instead_of ? { instead_of: pick.instead_of } : {}),
    catalog: c ? Object.fromEntries(kept.filter((k) => c[k] != null).map((k) => [k, c[k]])) : null,
  };
}

// Is a pick already on the shelf, or turned down? Checked on the model's title
// and, once verified, on the catalogue's title and id too: "The Martian
// (Unabridged)" and a different ASIN can both be the book the reader owns.
// owned: [{ title, asin }] (every row, volumes included); rejected: [title].
// blockedNarrators: [name]; a pick whose catalogue record credits one is out.
//
// The owned titles are reduced to their keys once, here, not on every check:
// the Recommend tab asks this of every pick and every shelf listing on each
// render, and comparing title by title cost 60ms a render at 300 books.
// The rule is sameTitle's: equal keys, or one a prefix of the other when the
// shorter is at least 8 characters.
export function makeExcluder({ owned = [], rejected = [], blockedNarrators = [] }) {
  const blocked = makeNarratorBlock(blockedNarrators);
  const ids = new Set(owned.map((b) => b.asin).filter(Boolean));
  const exact = new Set([...owned.map((b) => b.title), ...rejected].map(titleKey).filter(Boolean));
  const keys = [...exact];
  const long = keys.filter((k) => k.length >= 8);
  const answers = new Map();
  const taken = (title) => {
    const k = titleKey(title);
    if (!k) return false;
    if (!answers.has(k)) {
      answers.set(k, exact.has(k) || long.some((o) => k.startsWith(o)) || (k.length >= 8 && keys.some((o) => o.startsWith(k))));
    }
    return answers.get(k);
  };
  return (pick) => taken(pick.title) || taken(pick.catalog?.title) || (!!pick.catalog?.asin && ids.has(pick.catalog.asin))
    || blocked(pick.catalog?.narrator);
}
