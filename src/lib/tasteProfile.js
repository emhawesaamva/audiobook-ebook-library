// The taste profile: everything a model needs to know about a reader before it
// recommends anything. One definition, used by the in-app recommender
// (src/lib/ai.js) and by the MCP server's get_taste_profile, so an outside
// assistant and the app's own recommender reason from the same picture.
//
// Pure and Node-safe: the MCP function bundles it, and tests import it under
// plain Node. Notes are deliberately left out. They are private free text, and
// the ratings, abandon reasons and rejections already say what the reader
// thinks of a book.
import { makeNarratorBlock } from "./narrators.js";
import { kindConfig } from "../kinds/index.js";
import { titleKey, audienceInstruction } from "./bookUtils.js";
import { computeStats } from "./stats.js";

const BOOK_CONFIG = kindConfig("audiobook");

// db.loadBooks' in-memory shape from flat rows: top-level rows, series headers
// carrying their volumes sorted by position.
export function nest(rows) {
  const byParent = new Map();
  for (const b of rows) {
    if (!b.parent_id) continue;
    if (!byParent.has(b.parent_id)) byParent.set(b.parent_id, []);
    byParent.get(b.parent_id).push(b);
  }
  return rows
    .filter((b) => !b.parent_id)
    .map((b) =>
      b.is_series
        ? { ...b, books: (byParent.get(b.id) ?? []).sort((a, c) => (a.series_position ?? 0) - (c.series_position ?? 0)) }
        : b
    );
}

// The app holds the nested shape (series carry .books); the profile is built
// from flat rows, as the MCP server loads them.
export function flatRows(entries) {
  return entries.flatMap((b) => {
    if (!b.is_series) return [b];
    // Rows from the database carry ids; a series built in memory may not, and
    // nest() needs the link to put the volumes back under their header.
    const id = b.id ?? `series:${b.title}`;
    return [{ ...b, id }, ...(b.books ?? []).map((v) => ({ ...v, parent_id: v.parent_id ?? id }))];
  });
}

const num = (r) => (r == null ? null : Number(r));
const tally = (values) => {
  const counts = new Map();
  for (const v of values) if (v) counts.set(v, (counts.get(v) ?? 0) + 1);
  return [...counts.entries()].sort((a, b) => b[1] - a[1]);
};
// Turned-down picks as { title, reason }, once each; a later entry for the
// same title (a reason added afterwards) replaces the earlier one in place.
function turnedDown(list) {
  const byKey = new Map();
  for (const r of list) {
    const item = typeof r === "string" ? { title: r, reason: null } : { title: r?.title, reason: r?.reason ?? null };
    if (!item.title) continue;
    const key = item.title.toLowerCase();
    byKey.set(key, { ...item, reason: item.reason ?? byKey.get(key)?.reason ?? null });
  }
  return [...byKey.values()];
}
const quantile = (sorted, q) => sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))];

// How many titles a list carries into the prompt. The lists are evidence, not
// an inventory, and past these sizes the prompt grows without the picks
// getting better.
const CAP = { liked: 25, middling: 12, disliked: 15, abandoned: 15, crowd: 10, relistened: 10, rejected: 60, tags: 10 };
// Fewer finished, well-rated books than this and a "typical length" is noise.
const MIN_LENGTH_SAMPLE = 5;

// Every title already on the shelf, series and their volumes included, once
// each. Over the cap, favourites are always kept and the rest are the most
// recently added. Without this the model happily suggested books the listener
// already owned, the app dropped them after the fact, and a big library could
// end up with one pick on screen (bug triage item 12).
export function ownedTitles(rows, cap = 400) {
  const seen = new Set();
  const uniq = (list) => list.filter((b) => {
    const k = titleKey(b.title);
    if (!k || seen.has(k)) return false;
    seen.add(k);
    return true;
  });
  const favourites = uniq(rows.filter((b) => b.loved || Number(b.rating) >= 5));
  const rest = uniq([...rows].sort((a, b) => ((a.created_at ?? "") < (b.created_at ?? "") ? 1 : -1)));
  const all = [...favourites, ...rest];
  const kept = all.slice(0, Math.max(cap, favourites.length));
  return { titles: kept.map((b) => b.title), truncated: kept.length < all.length };
}

// rows: every book row of the library, flat (volumes carry parent_id).
// rejected: recommendations the reader turned down, oldest first, each a
// title or { title, reason } (the app knows these; the MCP server's scope does
// not reach that table).
export function buildTasteProfile(profile, rows, { maxTitles = 400, config = BOOK_CONFIG, rejected = [], blockedNarrators = [] } = {}) {
  const ebook = config.kind === "ebook";
  const nested = nest(rows);
  const flat = rows.filter((b) => !b.is_series);

  const lovedBooks = flat.filter((b) => b.loved || Number(b.rating) >= 5);
  const lovedSet = new Set(lovedBooks);
  const lovedAuthors = [...new Set(lovedBooks.map((b) => b.author).filter(Boolean))];
  const lovedGenres = [...new Set(lovedBooks.map((b) => b.subgenre || b.genre).filter(Boolean))];

  const readingNow = flat.filter((b) => b.status === "reading");
  const byFinished = (a, b) => ((a.date_finished ?? "") < (b.date_finished ?? "") ? 1 : -1);
  const recentlyFinished = flat
    .filter((b) => b.status === "read" && b.date_finished)
    .sort(byFinished)
    .slice(0, 12);

  const rated = flat.filter((b) => Number(b.rating) > 0);
  const byRating = (a, b) => Number(b.rating) - Number(a.rating) || byFinished(a, b);
  const liked = rated.filter((b) => Number(b.rating) >= 4 && !lovedSet.has(b)).sort(byRating);
  const middling = rated.filter((b) => Number(b.rating) >= 3 && Number(b.rating) < 4).sort(byFinished);
  const disliked = rated.filter((b) => Number(b.rating) <= 2.5);
  const abandoned = flat.filter((b) => b.status === "dnf");

  // Where the reader parts from the crowd: the strongest hint of a taste that
  // popularity alone would miss.
  const gap = config.crowd.relative.gem;
  const withCrowd = rated.filter((b) => Number(b.goodreads_rating) > 0);
  const delta = (b) => Number(b.rating) - Number(b.goodreads_rating);
  const aboveCrowd = withCrowd.filter((b) => delta(b) >= gap).sort((a, b) => delta(b) - delta(a));
  const belowCrowd = withCrowd.filter((b) => delta(b) <= -gap).sort((a, b) => delta(a) - delta(b));

  const enjoyed = flat.filter((b) => b.loved || Number(b.rating) >= 4);
  const favouriteTags = tally(enjoyed.flatMap((b) => b.tags ?? [])).slice(0, CAP.tags);

  // The length of books they finish and rate well, as a middle and a usual range.
  const lengths = enjoyed
    .filter((b) => b.status === "read")
    .map((b) => Number(config.effort.of(b)))
    .filter((n) => n > 0)
    .sort((a, b) => a - b);
  const sized = (n) => config.effort.short({ [config.effort.column]: Math.round(n) });
  const typicalLength = lengths.length >= MIN_LENGTH_SAMPLE
    ? { typical: sized(quantile(lengths, 0.5)), from: sized(quantile(lengths, 0.25)), to: sized(quantile(lengths, 0.75)), sample: lengths.length }
    : null;

  const relistened = flat.filter((b) => Number(b.reread_count) > 0)
    .sort((a, b) => Number(b.reread_count) - Number(a.reread_count));

  // Series with volumes finished and volumes still to go, on the shelf.
  const seriesInProgress = nested
    .filter((s) => s.is_series && (s.books ?? []).length)
    .map((s) => {
      const done = s.books.filter((v) => v.status === "read").length;
      const next = s.books.find((v) => v.status !== "read" && v.status !== "dnf");
      return { title: s.title, author: s.author ?? s.books[0]?.author ?? null, finished: done, on_shelf: s.books.length, next: next?.title ?? null };
    })
    .filter((s) => s.finished > 0 && s.next);

  const stats = computeStats(flat, new Date().getFullYear(), config);
  const isBlocked = makeNarratorBlock(blockedNarrators);

  // Loved titles are never dropped by truncation — they are the strongest
  // signal, and recommending something the listener already adores is the most
  // visible way for this to look broken.
  const { titles: excludeTitles, truncated } = ownedTitles(rows, maxTitles);

  const brief = (b) => ({ title: b.title, author: b.author, rating: num(b.rating) });

  return {
    profile_name: profile.name,
    age_group: profile.age_group,
    guidance: audienceInstruction(profile.age_group, config) ?? config.prompts.audience.adult,
    // "Favourites" = marked loved OR rated 5★ — the in-app recommender's
    // definition. Named apart from the app's Loved count (the flag alone), which
    // is a different, smaller number.
    favourites: lovedBooks.map((b) => ({
      title: b.title, author: b.author, rating: num(b.rating),
      genre: b.genre, subgenre: b.subgenre,
    })),
    favourite_authors: lovedAuthors,
    favourite_genres: lovedGenres,
    favourite_tags: favouriteTags,
    liked: liked.slice(0, CAP.liked).map(brief),
    middling: middling.slice(0, CAP.middling).map((b) => ({ title: b.title, rating: Number(b.rating) })),
    reading_now: readingNow.map((b) => ({
      title: b.title, author: b.author, progress_percent: b.progress_percent,
    })),
    recently_finished: recentlyFinished.map((b) => ({
      title: b.title, author: b.author,
      rating: num(b.rating), date_finished: b.date_finished,
    })),
    top_authors: stats.topAuthors,
    ...(ebook ? {} : { top_narrators: stats.topNarrators?.filter(([name]) => !isBlocked(name)) }),
    ...(ebook || !blockedNarrators.length ? {} : { blocked_narrators: blockedNarrators }),
    top_genres: stats.topGenres,
    typical_length: typicalLength,
    relistened: relistened.slice(0, CAP.relistened).map((b) => ({ title: b.title, times: Number(b.reread_count) })),
    series_in_progress: seriesInProgress,
    above_crowd: aboveCrowd.slice(0, CAP.crowd).map((b) => ({ title: b.title, rating: Number(b.rating), crowd: Number(b.goodreads_rating) })),
    below_crowd: belowCrowd.slice(0, CAP.crowd).map((b) => ({ title: b.title, rating: Number(b.rating), crowd: Number(b.goodreads_rating) })),
    disliked: disliked.map((b) => ({ title: b.title, rating: Number(b.rating) })),
    abandoned: abandoned.map((b) => ({
      title: b.title, dnf_reason: b.dnf_reason, progress_percent: b.progress_percent,
    })),
    // Newest first: the list arrives in the order rejections were made.
    rejected: turnedDown(rejected).slice(-CAP.rejected).reverse(),
    exclude_titles: excludeTitles,
    // titleKey normalisations, so the client can tell "Project Hail Mary: A
    // Novel" from the copy it already owns without another round trip.
    exclude_keys: [...new Set(excludeTitles.map(titleKey).filter(Boolean))],
    counts: {
      total: rows.length,
      entries: nested.length,
      favourites: lovedBooks.length,
      finished: stats.finishedEver,
      ...(ebook ? { pages_read: stats.effortEver } : { hours_listened: Math.round(stats.minutesEver / 60) }),
    },
    truncated,
  };
}

// The same profile rendered as a block a model can drop straight into a
// recommendation prompt. This is what makes the profile useful rather than
// merely informative: a raw JSON dump leaves the model to invent its own
// framing, and the framing is where the audience rule and the exclusions
// actually bite.
//
// instructions: the closing "HOW TO USE THIS" section, written for an MCP
// client that verifies picks with the server's tools. The in-app recommender
// leaves it out and gives its own (config.prompts.recommenderSystem).
export function renderTasteBlock(p, config = BOOK_CONFIG, { instructions = true } = {}) {
  const ebook = config.kind === "ebook";
  const L = [];
  const n = p.counts.total;
  L.push(`=== ${ebook ? "Reader" : "Listener"} profile: "${p.profile_name}" (${p.age_group} library, ${n} book${n === 1 ? "" : "s"}) ===`);
  L.push("");
  L.push("AUDIENCE RULE — must be honoured:");
  L.push(p.guidance);
  L.push("");

  const join = (xs) => xs.join(" · ");
  const star = (r) => (r ? ` (${r}★)` : "");
  const by = (b) => `${b.title}${b.author ? ` — ${b.author}` : ""}`;

  if (p.favourites.length) {
    L.push(`FAVOURITES — loved or rated 5★ (${p.favourites.length}): ` +
      join(p.favourites.slice(0, 40).map((b) => `${by(b)}${star(b.rating)}`)));
  } else {
    L.push("FAVOURITES: not yet established");
  }
  L.push(`FAVOURITE AUTHORS: ${p.favourite_authors.join(", ") || "not yet established"}`);
  L.push(`ENJOYED GENRES: ${p.favourite_genres.join(", ") || "not yet established — default to adult fiction"}`);
  if (p.favourite_tags?.length) {
    L.push(`TAGS ON BOOKS THEY RATE 4★+: ${p.favourite_tags.map(([t, c]) => `${t} (${c})`).join(", ")}`);
  }
  if (p.liked?.length) {
    L.push(`ALSO LIKED — rated 4★ or 4.5★: ${join(p.liked.map((b) => `${by(b)}${star(b.rating)}`))}`);
  }
  L.push(`${ebook ? "READING NOW" : "LISTENING NOW"}: ${
    p.reading_now.map((b) => `${by(b)}${b.progress_percent ? ` (${b.progress_percent}%)` : ""}`).join(" · ") || "nothing"
  }`);
  if (p.recently_finished.length) {
    L.push(`RECENTLY FINISHED: ` +
      join(p.recently_finished.map((b) => `${b.title}${star(b.rating)}`)));
  }
  if (p.series_in_progress?.length) {
    L.push(`SERIES IN PROGRESS: ${join(p.series_in_progress.map((s) =>
      `${s.title} (${s.finished} of ${s.on_shelf} on the shelf finished; next: ${s.next})`))}`);
  }
  if (p.top_narrators?.length) {
    L.push(`NARRATORS THEY RETURN TO: ${p.top_narrators.map(([na, c]) => `${na} (${c})`).join(", ")}`);
  }
  if (p.blocked_narrators?.length) {
    L.push(`NARRATORS THEY NEVER WANT — never suggest a book read by any of these: ${p.blocked_narrators.join(", ")}`);
  }
  if (p.typical_length) {
    L.push(`LENGTH OF BOOKS THEY FINISH AND RATE 4★+: about ${p.typical_length.typical}, usually ${p.typical_length.from} to ${p.typical_length.to}`);
  }
  if (p.relistened?.length) {
    L.push(`${ebook ? "RE-READ" : "RE-LISTENED"}: ${join(p.relistened.map((b) => `${b.title} (×${b.times + 1})`))}`);
  }
  if (p.above_crowd?.length) {
    L.push(`RATED WELL ABOVE THE CROWD — their own taste, not the consensus: ${join(p.above_crowd.map((b) => `${b.title} (${b.rating}★ vs ${b.crowd}★)`))}`);
  }
  if (p.below_crowd?.length) {
    L.push(`RATED WELL BELOW THE CROWD — popular books that did not work for them: ${join(p.below_crowd.map((b) => `${b.title} (${b.rating}★ vs ${b.crowd}★)`))}`);
  }
  if (p.middling?.length) {
    L.push(`FOUND MIDDLING — rated 3★ or 3.5★: ${join(p.middling.map((b) => `${b.title}${star(b.rating)}`))}`);
  }
  if (p.disliked.length) {
    L.push(`RATED LOW — avoid this register: ${join(p.disliked.slice(0, CAP.disliked).map((b) => `${b.title}${star(b.rating)}`))}`);
  }
  if (p.abandoned.length) {
    L.push(`ABANDONED: ${join(p.abandoned.slice(0, CAP.abandoned).map((b) =>
      `${b.title}${b.dnf_reason ? ` — "${b.dnf_reason}"` : ""}${b.progress_percent ? ` (${b.progress_percent}%)` : ""}`))}`);
  }
  if (p.rejected?.length) {
    L.push(`RECOMMENDATIONS THEY TURNED DOWN — never suggest these again, and learn from the reasons: ${join(p.rejected.map((r) => `${r.title}${r.reason ? ` — "${r.reason}"` : ""}`))}`);
  }
  L.push("");
  L.push(`ALREADY OWNED — do not recommend any of these (${p.exclude_titles.length}${p.truncated ? " shown, list truncated" : ""}):`);
  L.push(join(p.exclude_titles));
  if (!instructions) return L.join("\n");

  if (p.truncated) L.push("(Truncated — call list_books to page through the rest before committing to a pick.)");
  L.push("");
  L.push("HOW TO USE THIS");
  L.push("Ground every pick in a specific loved title or author above, and say which.");
  L.push("Never recommend anything on the owned list.");
  L.push("Then: verify every pick with search_catalog, and call check_availability on the");
  L.push(`survivors before presenting anything. Present each pick with its ${ebook ? "Kindle" : "Audible"} link`);
  L.push("and, where the library stocks it, its Libby link and current wait.");
  L.push("Do not write recommendations back — present them in the conversation.");
  return L.join("\n");
}
