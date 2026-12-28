// New books by authors, and in series, a reader likes: whom to follow, and
// which of an author's releases to tell them about. Pure; the daily run
// (alerts-core.js) does the asking and the sending.
import { nest } from "../../src/lib/tasteProfile.js";
import { titleKey } from "../../src/lib/bookUtils.js";
import { ageOk } from "../../src/lib/shelves.js";
import { creditNames, narratorKey, makeNarratorBlock } from "../../src/lib/narrators.js";

export const MAX_AUTHORS = 12;      // followed per library
export const MAX_PER_AUTHOR = 3;    // told about per author in one email

const plain = (s) => narratorKey(s); // folds accents, case and punctuation
export const bookKey = (b) => `${plain(b.title)}|${plain(creditNames(b.author)[0])}`;

// rows: a library's books, flat. Returns [{ name, all, series }], the most
// enjoyed first:
//   all     they loved, or gave 4 stars or more to, a book by this author:
//           anything new counts
//   series  titles of the author's series they have started and not given up
//           on: a new volume counts whatever they rated the others
export function followed(rows, limit = MAX_AUTHORS) {
  const by = new Map();
  const entry = (credit) => {
    const name = creditNames(credit)[0];
    const key = plain(name);
    if (!key) return null;
    if (!by.has(key)) by.set(key, { name, all: false, series: new Set(), n: 0 });
    return by.get(key);
  };
  for (const b of rows) {
    if (b.is_series || !(b.loved || Number(b.rating) >= 4)) continue;
    const e = entry(b.author);
    if (e) { e.all = true; e.n += 1; }
  }
  for (const s of nest(rows)) {
    const vols = s.is_series ? s.books : [];
    if (!vols.some((v) => v.status === "read" || v.status === "reading") || vols.some((v) => v.status === "dnf")) continue;
    const e = entry(vols.find((v) => v.author)?.author ?? s.author);
    if (e) { e.series.add(plain(s.title)); e.n += 1; }
  }
  return [...by.values()].sort((a, b) => b.n - a.n).slice(0, limit)
    .map(({ name, all, series }) => ({ name, all, series: [...series] }));
}

// "The Murderbot Diaries" on the shelf, "Murderbot Diaries" in the catalogue.
const bare = (s) => plain(s).replace(/^(the|a|an) /, "").replace(/ (series|trilogy|saga)$/, "");

// Of one author's new releases, those to tell this library about.
export function pickNew(releases, author, { rows, rejected = [], blockedNarrators = [], ageGroup = "adult" }) {
  const blocked = makeNarratorBlock(blockedNarrators);
  const have = [...rows.filter((b) => !b.is_series).map((b) => b.title), ...rejected];
  const titles = new Set(have.map(plain));
  const short = new Set(have.map(titleKey).filter(Boolean));
  const asins = new Set(rows.map((b) => b.asin).filter(Boolean));
  const following = new Set(author.series.map(bare));
  return releases.filter((r) => {
    if (r.asin && asins.has(r.asin)) return false;
    if (titles.has(plain(r.title))) return false;
    // "Artemis" and "Artemis: A Novel" are one book; "Saga: One" and "Saga:
    // Two" are not, so what comes before the colon doesn't count when it is
    // the series' name.
    const k = titleKey(r.title);
    if (short.has(k) && bare(k) !== bare(r.series?.title)) return false;
    if (blocked(r.narrator) || !ageOk(r.audience, ageGroup)) return false;
    return author.all || (!!r.series?.title && following.has(bare(r.series.title)));
  }).slice(0, MAX_PER_AUTHOR);
}
