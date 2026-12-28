import { kindConfig, DEFAULT_KIND } from "../kinds/index.js";
import { bestAvailability } from "./libbyCards.js";
// Browser client for the metadata proxy (api/metadata.js in prod,
// Vite middleware in dev — same handler).
//
// kind (plan R4-01): which catalogue to ask. Audiobook requests carry no
// kind, so AudioLib's URLs are exactly what they were; the server reads a
// missing kind as "audiobook".
const kindParam = (kind) => (kind && kind !== "audiobook" ? `&kind=${encodeURIComponent(kind)}` : "");

export async function searchBooks(q, limit = 8, kind = "audiobook") {
  const r = await fetch(`/api/metadata?q=${encodeURIComponent(q)}&limit=${limit}${kindParam(kind)}`);
  if (!r.ok) throw new Error("Metadata search failed");
  return r.json();
}

export async function libbyAvailability(libraryKey, title, author, kind = "audiobook") {
  const r = await fetch(
    `/api/metadata?libby=${encodeURIComponent(libraryKey)}&q=${encodeURIComponent(title)}&author=${encodeURIComponent(author ?? "")}${kindParam(kind)}`
  );
  if (!r.ok) throw new Error("Availability check failed");
  return r.json();
}

// The store's price and plans for one title, by ASIN: { asin, offer }
// (api/_lib/metadata-core.js productOffer). Audiobooks only.
export async function storeOffer(asin) {
  const r = await fetch(`/api/metadata?offer=${encodeURIComponent(asin)}`);
  if (!r.ok) throw new Error("Offer lookup failed");
  return r.json();
}

// The same check at every card, answered with the best of them: on the shelf
// anywhere wins, then the shortest wait (src/lib/libbyCards.js). Resolves to
// { card, avail, answers }; rejects only when no library answered.
export async function libbyAcrossCards(cards, title, author, kind = "audiobook") {
  const answers = await Promise.all(cards.map((card) =>
    libbyAvailability(card.key, title, author, kind).then((avail) => ({ card, avail }), () => ({ card, avail: null }))));
  const best = bestAvailability(answers);
  if (!best) throw new Error("Availability check failed");
  return best;
}

// The catalogue's books by one author, or (audiobooks) read by one narrator.
export async function browseBy(by, name, kind = "audiobook", limit = 20) {
  const r = await fetch(`/api/metadata?by=${encodeURIComponent(by)}&name=${encodeURIComponent(name)}&limit=${limit}${kindParam(kind)}`);
  if (!r.ok) throw new Error("Catalogue listing failed");
  return r.json();
}

export async function seriesVolumes(seriesAsin, kind = "audiobook") {
  const r = await fetch(`/api/metadata?series=${encodeURIComponent(seriesAsin)}${kindParam(kind)}`);
  if (!r.ok) throw new Error("Series lookup failed");
  return r.json();
}

// Map a metadata result onto book-form fields. Genre/subgenre only when the
// source detected them, so spreads never clobber a user's choice with null.
// The kind's own fields (narrator and duration for audiobooks, page count for
// ebooks) sit where narrator and duration always did (P-36).
export function resultToBook(r, config = kindConfig(DEFAULT_KIND)) {
  const own = Object.fromEntries(config.fields.map((f) => [f.key, r[f.key] ?? (f.type === "text" ? "" : null)]));
  const out = {
    title: r.title ?? "",
    author: r.author ?? "",
    ...own,
    cover_url: r.cover_url ?? null,
    year: r.year ?? null,
    asin: r.asin ?? null,
    isbn: r.isbn ?? null,
    description: r.description ?? null,
    series_position: r.series?.position ?? r.position ?? null,
  };
  if (r.genre) out.genre = r.genre;
  if (r.subgenre) out.subgenre = r.subgenre;
  // Persist the public average in the (legacy-named) goodreads_rating column;
  // the app treats it as "public rating" regardless of source.
  if (r.public_rating?.average) out.goodreads_rating = r.public_rating.average;
  return out;
}
