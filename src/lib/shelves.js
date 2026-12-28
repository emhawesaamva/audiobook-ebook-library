// The Recommend tab's shelves: ways to find a next book that use no model.
// Pure: what to ask the catalogue for, and what to keep of its answer.
import { flattenBooks } from "./bookUtils.js";
import { fieldWithRole } from "../kinds/fields.js";
import { makeNarratorBlock } from "./narrators.js";

// How many authors and narrators get a shelf, and how many books each shows.
export const SHELF_CREATORS = 3;
export const SHELF_BOOKS = 4;

const tally = (names) => {
  const counts = new Map();
  for (const n of names) if (n) counts.set(n, (counts.get(n) ?? 0) + 1);
  return [...counts.entries()].sort((a, b) => b[1] - a[1]);
};
const people = (credit) => String(credit ?? "").split(",").map((s) => s.trim()).filter(Boolean);

// The next unread volume, on the shelf, of every series the reader has
// started: [{ series, book }]. A series with a volume in progress is left out;
// they already know what they're reading.
export function nextInSeries(books) {
  return books
    .filter((s) => s.is_series && (s.books ?? []).length)
    .map((s) => {
      const vols = s.books;
      if (!vols.some((v) => v.status === "read") || vols.some((v) => v.status === "reading")) return null;
      const next = vols.find((v) => v.status !== "read" && v.status !== "dnf");
      return next ? { series: s.title, book: next } : null;
    })
    .filter(Boolean);
}

// Whose shelves to show: the authors, and for a kind that has them the
// narrators, behind the most books the reader loved or rated 4★ and up.
// An author needs one such book; a narrator two, since one good book says
// more about the book than about who read it. A blocked narrator gets none.
export function shelfCreators(books, config, blockedNarrators = []) {
  const blocked = makeNarratorBlock(blockedNarrators);
  const enjoyed = flattenBooks(books).filter((b) => b.loved || Number(b.rating) >= 4);
  const authors = tally(enjoyed.flatMap((b) => people(b.author).slice(0, 1)))
    .slice(0, SHELF_CREATORS).map(([name]) => name);
  const secondary = fieldWithRole(config, "secondaryCreator");
  const narrators = secondary
    ? tally(enjoyed.flatMap((b) => people(b[secondary.key])))
      .filter(([name, n]) => n >= 2 && !blocked(name)).slice(0, SHELF_CREATORS).map(([name]) => name)
    : [];
  return { authors, narrators };
}

// Which genres get a "well loved" shelf: those behind the most books the
// reader loved or rated 4★ and up, two such books at least, and only for a
// kind whose catalogue can list a genre (config.kind audiobook).
export const SHELF_GENRES = 2;
export function shelfGenres(books, config) {
  if (config.kind !== "audiobook") return [];
  const enjoyed = flattenBooks(books).filter((b) => b.loved || Number(b.rating) >= 4);
  return tally(enjoyed.map((b) => b.genre)).filter(([, n]) => n >= 2).slice(0, SHELF_GENRES).map(([name]) => name);
}

// What a catalogue listing puts on a shelf: nothing owned or turned down
// (excluded: src/lib/recommend.js makeExcluder), best sellers first as listed.
//
// A child's or teen's library gets only what the catalogue shelves for that
// age (audience, api/_lib/metadata-core.js); a book it says nothing about is
// left out. Adults' libraries are not filtered.
export const ageOk = (audience, ageGroup) =>
  (ageGroup === "children" ? audience === "children"
    : ageGroup === "teens" ? audience === "children" || audience === "teens"
      : true);
export function shelfPicks(results, excluded, limit = SHELF_BOOKS, ageGroup = "adult") {
  return (results ?? [])
    .filter((r) => r?.title && ageOk(r.audience, ageGroup) && !excluded({ title: r.title, catalog: r }))
    .slice(0, limit);
}
