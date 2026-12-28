// What a search says while it runs.
//
// A search has three stages and only the last two report real progress:
//   thinking  the model chooses candidates. One request, nothing to count, and
//             by far the longest wait.
//   checking  each candidate is looked up in the catalogue: a real n of total.
//   library   the "available now" limit asks the reader's library about each.
//
// For the first stage the screen says what the model has been handed, drawn
// from the reader's own library: true statements, in the order the prompt
// makes them, never a claim about what the model is doing at that second.
// How far along it probably is comes from how long the last search took.
import { buildTasteProfile, flatRows } from "./tasteProfile.js";

export const CATALOGUE_NAMES = { audible: "Audible", google_books: "Google Books" };

const list = (xs) => (xs.length <= 1 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`);

// Up to n of xs, in a different order each search so a second wait doesn't read
// the same as the first.
function sample(xs, n, rng) {
  const pool = [...xs], out = [];
  while (pool.length && out.length < n) out.push(pool.splice(Math.floor(rng() * pool.length), 1)[0]);
  return out;
}

// The lines shown while the model chooses, first to last. The last one stays
// on screen until the answer arrives.
export function thinkingLines({ books = [], profileName, ageGroup, rejected = [], config, rng = Math.random }) {
  const p = buildTasteProfile({ name: profileName, age_group: ageGroup || "adult" }, flatRows(books), { config, rejected });
  const noun = config.kind === "ebook" ? "ebook" : "audiobook";
  const lines = ["Reading your request"];
  const total = p.counts.total;

  if (!total) {
    lines.push(`Your library is empty, so starting from widely loved ${noun}s`);
  } else {
    lines.push(`Going through your ${total} ${noun}${total === 1 ? "" : "s"}`);
    const favourites = sample(p.favourites.map((b) => b.title), 3, rng);
    if (favourites.length) lines.push(`Starting from favourites like ${list(favourites)}`);
    const authors = sample(p.favourite_authors, 2, rng);
    if (authors.length) lines.push(`Keeping ${list(authors)} in mind`);
    const series = sample(p.series_in_progress.map((s) => s.title), 1, rng);
    if (series.length) lines.push(`Seeing where you are in ${series[0]}`);
    const avoid = sample([...new Set([...p.disliked, ...p.abandoned].map((b) => b.title))], 2, rng);
    if (avoid.length) lines.push(`Steering away from the likes of ${list(avoid)}`);
    if (p.rejected.length) lines.push(`Leaving out the ${p.rejected.length} you turned down`);
    lines.push(`Skipping the ${total} you already have`);
  }
  lines.push("Weighing the candidates against each other");
  lines.push("Writing down why each one fits");
  return lines;
}

// Which line is up after elapsedMs. They turn over every `every` ms and stop on
// the last: looping back to the first would say the search had started again.
export function lineAt(lines, elapsedMs, every = 2800) {
  return lines[Math.min(lines.length - 1, Math.floor(elapsedMs / every))] ?? "";
}

// How much of the thinking stage is probably behind us, 0 to 1 and never 1:
// quick at first, slowing as it nears the time the last search took, creeping
// after that. An estimate, and the screen presents it as one.
export function thinkingFraction(elapsedMs, expectedMs) {
  return Math.min(0.97, 1 - Math.exp((-2.2 * Math.max(0, elapsedMs)) / Math.max(1, expectedMs)));
}

// How long the thinking stage took last time on this device, to pace the next.
export const DEFAULT_EXPECTED_MS = 30000;
const KEY = "rec_search_ms";
// null until a search has finished on this device.
export function lastMs(storage = globalThis.localStorage) {
  try {
    const n = Number(storage?.getItem(KEY));
    return n >= 3000 && n <= 180000 ? n : null;
  } catch { return null; }
}
export function expectedMs(storage = globalThis.localStorage) {
  return lastMs(storage) ?? DEFAULT_EXPECTED_MS;
}
export function rememberMs(ms, storage = globalThis.localStorage) {
  try { storage?.setItem(KEY, String(Math.round(ms))); } catch { /* private mode: pace from the default */ }
}

// The reader's own books shown while the model chooses: up to n with a cover,
// favourites first, in a different order each search.
export function waitingCovers(books = [], n = 7, rng = Math.random) {
  const rows = flatRows(books).filter((b) => b.title && b.cover_url && b.status !== "recommended");
  const loved = rows.filter((b) => b.loved || Number(b.rating) >= 5);
  const rest = rows.filter((b) => !loved.includes(b));
  const seen = new Set();
  return [...sample(loved, n, rng), ...sample(rest, n, rng)]
    .filter((b) => !seen.has(b.title) && seen.add(b.title))
    .slice(0, n)
    .map((b) => ({ title: b.title, cover_url: b.cover_url }));
}
