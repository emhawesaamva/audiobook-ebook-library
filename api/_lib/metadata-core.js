// Book-metadata lookup core, shared by the Vercel function (api/metadata.js)
// and the Vite dev middleware. Primary source is Audible's public catalog API
// (keyless, returns narrator/runtime/series/cover in one call); Open Library
// and iTunes are cover/author fallbacks when Audible has nothing.

const AUDIBLE = "https://api.audible.com/1.0/catalog/products";
const RESPONSE_GROUPS = "contributors,media,product_attrs,series,category_ladders,rating,price,product_plans";
const UA = { "User-Agent": "Mozilla/5.0 (AudiobookLibrary/2.0)" };

// Map Audible category ladders onto the app's genre list. Each ladder votes
// for one genre, its deepest rung that matches (so "Epic Fantasy" wins over
// the "Science Fiction & Fantasy" umbrella), and the most votes win; a tie goes
// to the genre listed first in GENRE_PATTERNS. Audible lists ladders
// alphabetically, so taking the first ladder's genre let one stray shelf
// decide: Project Hail Mary came out Thriller (Mystery, Thriller & Suspense)
// against three Science Fiction ladders. The subgenre is the deepest
// non-umbrella leaf of a ladder that voted for the winner.
const GENRE_PATTERNS = [
  [/science fiction/, "Science Fiction"],
  [/fantasy/, "Fantasy"],
  [/horror/, "Horror"],
  [/thriller|suspense/, "Thriller"],
  [/mystery/, "Mystery"],
  [/true crime/, "True Crime"],
  [/\bcrime\b/, "Crime"],
  [/erotica|romance/, "Romance"],
  [/historical fiction/, "Historical Fiction"],
  [/middle grade/, "Middle Grade"],
  [/teen|young adult/, "Young Adult"],
  [/children|kids/, "Children"],
  [/comedy|humor/, "Comedy"],
  [/classic/, "Classics"],
  [/western/, "Westerns"],
  [/short stor|antholog/, "Short Stories"],
  [/poetry|drama/, "Poetry & Drama"],
  // Not bare "adventure": Audible uses it as a leaf under other genres
  // ("Science Fiction > Adventure"), where it would outvote the genre itself.
  [/action & adventure/, "Action & Adventure"],
  [/contemporary/, "Contemporary Fiction"],
  [/literary|literature & fiction|women's fiction|lgbtq/, "Literary Fiction"],
  [/memoir/, "Memoir"],
  [/biograph/, "Biography"],
  [/self.development|self.help|relationships|parenting|personal development|education/, "Self-Help"],
  [/business|careers|money|finance/, "Business & Finance"],
  [/science & engineering|computers|technology/, "Science & Technology"],
  [/health|wellness|fitness/, "Health & Wellness"],
  [/religion|spiritual/, "Religion & Spirituality"],
  [/politics|social science/, "Politics & Society"],
  [/sports|outdoors/, "Sports & Outdoors"],
  [/travel|tourism/, "Travel"],
  [/arts & entertainment|music|home & garden/, "Arts & Entertainment"],
  [/history/, "History"],
];

const GENRE_ORDER = GENRE_PATTERNS.map(([, g]) => g);

function ladderGenre(ladder) {
  for (const c of [...(ladder ?? [])].reverse()) {
    const ln = String(c.name ?? "").toLowerCase();
    for (const [re, g] of GENRE_PATTERNS) if (re.test(ln)) return g;
  }
  return null;
}

export function categoriesToGenre(ladders) {
  const list = (ladders ?? []).map((l) => ({ ladder: l.ladder ?? [], genre: ladderGenre(l.ladder) }));
  const votes = new Map();
  for (const { genre: g } of list) if (g) votes.set(g, (votes.get(g) ?? 0) + 1);
  let genre = null;
  for (const [g, n] of votes) {
    const best = votes.get(genre) ?? 0;
    if (n > best || (n === best && GENRE_ORDER.indexOf(g) < GENRE_ORDER.indexOf(genre))) genre = g;
  }
  const leaves = list.filter((x) => x.genre === genre).map((x) => x.ladder[x.ladder.length - 1]?.name).filter(Boolean);
  const subgenre = leaves.find((n) => n !== genre && !n.includes("&")) ?? null;
  return { genre, subgenre };
}

// Who the catalogue shelves a title for, from the top of each category ladder:
//   "children"  only on children's shelves
//   "teens"     on a teen shelf, or on children's and general ones
//   null        general, adult, or not said
// Strict on purpose: a book also shelved for teens is not a children's book.
export function audienceFromLadders(ladders, adultProduct = false) {
  const tops = (ladders ?? []).map((l) => String(l?.ladder?.[0]?.name ?? "").toLowerCase()).filter(Boolean);
  if (adultProduct || !tops.length) return null;
  const child = tops.filter((n) => /^children/.test(n)).length;
  if (child === tops.length) return "children";
  return child || tops.some((n) => /^teen/.test(n)) ? "teens" : null;
}

// What the store says a title costs, and which subscriptions include it.
//
// The catalogue returns a list price (what a non-member pays; a member's sale
// price is not in it), whether a credit buys the title, and a list of plan
// names. The plan names are undocumented. Two are mapped here, on evidence
// rather than documentation:
//   "US Minerva"       Audible's Plus catalogue: titles a member can listen to
//                      without spending a credit. Its start dates begin in
//                      July 2020, when that catalogue launched.
//   "KindleUnlimited"  the audiobook comes with a Kindle Unlimited loan.
// Every other plan name ("AccessViaMusic", "Free Tier", …) is ignored: what
// they entitle a reader to is not known well enough to advise on.
// A plan only counts inside its start and end dates.
export const PLAN_SUBSCRIPTIONS = { "US Minerva": "audible_plus", KindleUnlimited: "kindle_unlimited" };
export function productOffer(p, now = Date.now()) {
  const list = p?.price?.list_price;
  const amount = Number(list?.base);
  const live = (plan) => !(new Date(plan.start_date).getTime() > now) && !(new Date(plan.end_date).getTime() < now);
  const included = [...new Set((p?.plans ?? []).filter(live).map((plan) => PLAN_SUBSCRIPTIONS[plan.plan_name]).filter(Boolean))];
  const price = amount > 0 ? { amount: Math.round(amount * 100) / 100, currency: list.currency_code ?? "USD" } : null;
  const credit = Number(p?.price?.credit_price) > 0 && p?.is_buyable !== false;
  if (!price && !credit && !included.length) return null;
  return { price, credit, included };
}

function normalizeProduct(p) {
  const series = (p.series ?? []).find((s) => s.sequence) ?? (p.series ?? [])[0] ?? null;
  const img = p.product_images ? Object.values(p.product_images)[0] : null;
  const dist = p.rating?.overall_distribution;
  // Polarizing = meaningful sample where the low end is unusually fat for
  // Audible's 5-skewed norm (people either love it or hate it).
  const lowShare = dist?.num_ratings
    ? (dist.num_one_star_ratings + dist.num_two_star_ratings) / dist.num_ratings
    : 0;
  return {
    ...categoriesToGenre(p.category_ladders),
    audience: audienceFromLadders(p.category_ladders, p.is_adult_product === true),
    public_rating: dist?.num_ratings
      ? {
          average: Math.round(dist.average_rating * 10) / 10,
          count: dist.num_ratings,
          polarizing: dist.num_ratings >= 200 && lowShare >= 0.12,
        }
      : null,
    asin: p.asin,
    title: p.title,
    subtitle: p.subtitle ?? null,
    author: (p.authors ?? []).map((a) => a.name).join(", ") || null,
    narrator: (p.narrators ?? []).map((n) => n.name).join(", ") || null,
    duration_minutes: p.runtime_length_min ?? null,
    cover_url: img ? img.replace("._SL500_", "._SL500_") : null,
    year: p.release_date ? Number(p.release_date.slice(0, 4)) : null,
    language: p.language ?? null,
    series: series
      ? { asin: series.asin, title: series.title, position: series.sequence ? Number(series.sequence) : null }
      : null,
    description: p.publisher_summary ? String(p.publisher_summary).replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim().slice(0, 600) : null,
    offer: productOffer(p),
  };
}

// One title's offer, by its ASIN: for books already in the library, which
// were saved without one. { asin, offer }; offer is null when the store says
// nothing about price or plans.
export async function offerFor(asin) {
  const data = await jget(`${AUDIBLE}/${encodeURIComponent(asin)}?response_groups=price,product_plans,product_attrs`);
  return { asin, offer: productOffer(data?.product) };
}

// ---- ebooks: Google Books (D-08; plan R4-02, search part) ----------------
//
// GOOGLE_BOOKS_API_KEY is read here, on the server, and nowhere else. It goes
// into the upstream URL only: never into a response, an error message or a
// log line (errors name the host, not the URL).
const GOOGLE_BOOKS = "https://www.googleapis.com/books/v1/volumes";
// Fewer ratings than this and the average means little; show none (R4-02).
const MIN_RATINGS = 10;

const genreFromCategories = (cats) => {
  const names = (cats ?? []).flatMap((c) => String(c).split("/").map((s) => s.trim()).reverse());
  for (const n of names) {
    const ln = n.toLowerCase();
    for (const [re, g] of GENRE_PATTERNS) if (re.test(ln)) return { genre: g, subgenre: null };
  }
  return { genre: null, subgenre: null };
};

// One retry after a 429, and only if Google asks for a wait of 2 s or less.
async function googleGet(params) {
  const key = process.env.GOOGLE_BOOKS_API_KEY;
  const qs = new URLSearchParams({ ...params, ...(key ? { key } : {}) });
  const url = `${GOOGLE_BOOKS}?${qs}`;
  for (let attempt = 0; attempt < 2; attempt++) {
    // A network error's message can carry the URL, and with it the key; the
    // handler sends error messages to the browser, so replace it outright.
    let r;
    try { r = await fetch(url, { headers: UA }); } catch { throw new Error("Google Books unreachable"); }
    if (r.ok) {
      try { return await r.json(); } catch { throw new Error("Google Books sent an unreadable reply"); }
    }
    const wait = Number(r.headers?.get?.("retry-after"));
    if (r.status === 429 && attempt === 0 && Number.isFinite(wait) && wait <= 2) {
      await new Promise((res) => setTimeout(res, wait * 1000));
      continue;
    }
    throw new Error(`Google Books -> ${r.status}`);
  }
}

export function normalizeVolume(item) {
  const v = item.volumeInfo ?? {};
  const isbn13 = (v.industryIdentifiers ?? []).find((x) => x.type === "ISBN_13")?.identifier ?? null;
  const cover = v.imageLinks?.thumbnail ?? v.imageLinks?.smallThumbnail ?? null;
  return {
    ...genreFromCategories(v.categories),
    // Google files teen books under "Juvenile" too, so that alone never says
    // "children"; browseEbooks asks Audible for that.
    audience: v.maturityRating !== "MATURE" && (v.categories ?? []).some((c) => /^(juvenile|young adult)\b/i.test(c)) ? "teens" : null,
    public_rating: Number(v.ratingsCount) >= MIN_RATINGS && v.averageRating
      ? { average: Math.round(Number(v.averageRating) * 10) / 10, count: Number(v.ratingsCount), polarizing: false }
      : null,
    asin: null,
    google_id: item.id ?? null,
    title: v.title ?? null,
    subtitle: v.subtitle ?? null,
    author: (v.authors ?? []).join(", ") || null,
    narrator: null,
    duration_minutes: null,
    page_count: Number(v.pageCount) > 0 ? Number(v.pageCount) : null,
    cover_url: cover ? cover.replace(/^http:/, "https:") : null,
    year: v.publishedDate ? Number(String(v.publishedDate).slice(0, 4)) || null : null,
    isbn: isbn13,
    language: v.language ?? null,
    series: null,
    description: v.description ? String(v.description).replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim().slice(0, 600) : null,
  };
}

// Free text (the app's search box) or, when the caller knows them, a title and
// author, which become Google's structured intitle:/inauthor: query.
//
// Two more upstream calls ride along, in parallel, never one per result
// (R4-02): an Audible search, whose matching product gives each result its
// series and a better genre than Google's categories (spike: 6%), and an
// Open Library search for ratings, the one field D-08 gives Open Library
// (Google had ratings for 16%). If either fails, results come back without
// what it would have added.
export async function searchEbooks(q, limit = 8, { title = null, author = null } = {}) {
  const query = title
    ? `intitle:${title}${author ? ` inauthor:${String(author).trim().split(/\s+/).pop()}` : ""}`
    : q;
  const plain = title ? `${title} ${author ?? ""}`.trim() : q;
  const [data, audible, openLibrary] = await Promise.all([
    googleGet({ q: query, maxResults: String(Math.min(Math.max(1, limit), 40)), langRestrict: "en", printType: "books" }),
    jget(`${AUDIBLE}?keywords=${encodeURIComponent(plain)}&num_results=10&products_sort_by=Relevance&response_groups=${RESPONSE_GROUPS}`)
      .then((d) => (d.products ?? []).filter((p) => p.title).map(normalizeProduct)).catch(() => []),
    olRatings(title, author, title ? null : q).catch(() => []),
  ]);
  const results = (data.items ?? []).filter((i) => i.volumeInfo?.title).map(normalizeVolume).map((r) => {
    const a = audible.find((p) => sameWork(p.title, p.author, r));
    const o = openLibrary.find((d) => sameWork(d.title, d.author, r));
    return {
      ...r,
      ...(a?.series ? { series: a.series } : {}),
      ...(a?.genre ? { genre: a.genre, subgenre: a.subgenre } : {}),
      ...(!r.public_rating && o?.rating ? { public_rating: o.rating } : {}),
    };
  });
  return { source: "google_books", results };
}

// ---- matching and title cleaning (from the spike: 02, 02b) ----------------

const fold = (s) => String(s ?? "").normalize("NFKD").replace(/[\u0300-\u036f]/g, "");
export const cleanAudibleTitle = (t) => String(t ?? "")
  // A trailing parenthetical is a narrator, edition or series label on Audible.
  .replace(/\s*\([^()]*\)\s*$/, "")
  .replace(/:\s*[^:]*,\s*book\s+[\w.]+\s*$/i, "")
  .replace(/\s+/g, " ")
  .trim();
const workKey = (t) => fold(cleanAudibleTitle(t)).toLowerCase().split(":")[0]
  .replace(/[^a-z0-9 ]/g, " ").replace(/^(the|a|an) /, "").replace(/\s+/g, " ").trim();
const surname = (a) => fold(String(a ?? "").split(/,|—/)[0]).toLowerCase().trim().split(/\s+/).pop() ?? "";
// Same title (cleaned) and the same first author's surname.
function sameWork(title, author, r) {
  if (!title || workKey(title) !== workKey(r.title)) return false;
  const s = surname(author), t = surname(r.author);
  return !s || !t || s === t;
}
const hasLatin = (s) => /[A-Za-z]/.test(fold(s));

// ---- Open Library: ratings only (D-08 after the 2026-12-13 rerun) ---------
// Open Library asks clients to identify themselves; with a User-Agent and a
// contact address it allows 3 requests a second (spike item 7). F-11.
const OL_UA = { "User-Agent": "StoryLib/1.0 (https://storylib.io; hello@storylib.io)" };
async function olRatings(title, author, q) {
  const params = title
    ? `title=${encodeURIComponent(title)}${author ? `&author=${encodeURIComponent(author)}` : ""}`
    : `q=${encodeURIComponent(q)}`;
  const r = await fetch(`https://openlibrary.org/search.json?${params}&limit=10&fields=title,author_name,ratings_average,ratings_count`, { headers: OL_UA });
  if (!r.ok) throw new Error(`Open Library -> ${r.status}`);
  const data = await r.json();
  return (data.docs ?? []).map((d) => ({
    title: d.title,
    author: d.author_name?.[0] ?? null,
    rating: Number(d.ratings_count) >= MIN_RATINGS && d.ratings_average
      ? { average: Math.round(Number(d.ratings_average) * 10) / 10, count: Number(d.ratings_count), polarizing: false }
      : null,
  }));
}

// ---- ebook series: Audible's series graph, pages from Google Books --------
//
// Volume identity: `id` is the Audible product ASIN, a list key only; `asin`
// is null, because an Audible ASIN identifies the audiobook, not the ebook.
// Numbering comes from `sequence`; entries without a plain-number sequence
// (a range like "1-8" is a box set), box sets, collections, dramatisations
// and placeholders are dropped, and duplicates by cleaned title keep the
// first. Page counts are looked up per volume, three at a time, and the
// lookups stop at 20 s: volumes not reached get page_count null and Refresh
// metadata fills them later.
// "Dramatized Adaptation" editions are audio productions of a volume that is
// already in the list (seen live: Network Effect, Platform Decay).
const NOT_A_VOLUME = /\b(box(ed)? set|book set|collection|omnibus|anthology|dramati[sz](ation|ed)|full[- ]cast|audio collection|books?\s+\d+\s*[-–]\s*\d+|complete\s+\d+)\b|^untitled\b/i;
export const SERIES_PAGE_BUDGET_MS = 20_000;

export async function seriesEbookVolumes(seriesAsin, { budgetMs = SERIES_PAGE_BUDGET_MS } = {}) {
  const started = Date.now();
  const data = await jget(`${AUDIBLE}/${seriesAsin}?response_groups=relationships,product_attrs`);
  const rels = (data.product?.relationships ?? []).filter(
    (r) => r.relationship_type === "series" && r.relationship_to_product === "child" && /^\d+(\.\d+)?$/.test(String(r.sequence ?? "").trim())
  );
  const seriesTitle = data.product?.title ?? null;
  if (!rels.length) return { series: seriesTitle, volumes: [] };

  const details = [];
  const asins = rels.map((r) => r.asin);
  for (let i = 0; i < asins.length; i += 50) {
    const batch = await jget(`${AUDIBLE}?asins=${asins.slice(i, i + 50).join(",")}&response_groups=${RESPONSE_GROUPS}`);
    details.push(...(batch.products ?? []));
  }
  const byAsin = new Map(details.map((p) => [p.asin, p]));
  const seen = new Set();
  const volumes = [];
  for (const rel of [...rels].sort((a, b) => Number(a.sort) - Number(b.sort) || Number(a.sequence) - Number(b.sequence))) {
    const p = byAsin.get(rel.asin);
    if (!p?.title) continue;
    const norm = normalizeProduct(p);
    if (norm.language && norm.language !== "english") continue;
    const title = cleanAudibleTitle(p.title);
    if (!title || NOT_A_VOLUME.test(title) || NOT_A_VOLUME.test(p.title)) continue;
    const key = workKey(title);
    if (seen.has(key)) continue;
    seen.add(key);
    volumes.push({
      id: p.asin, asin: null, title, author: norm.author, narrator: null, duration_minutes: null,
      position: Number(rel.sequence), year: norm.year, genre: norm.genre, subgenre: norm.subgenre,
      cover_url: null, page_count: null, public_rating: null, description: norm.description,
    });
  }

  // Pages and cover from Google Books, within the budget.
  let next = 0;
  const worker = async () => {
    while (next < volumes.length && Date.now() - started < budgetMs) {
      const v = volumes[next++];
      try {
        const query = `intitle:${v.title}${v.author ? ` inauthor:${surname(v.author)}` : ""}`;
        const g = await googleGet({ q: query, maxResults: "5", langRestrict: "en", printType: "books" });
        const hit = (g.items ?? []).map(normalizeVolume).find((r) => sameWork(v.title, v.author, r) || (workKey(r.title) === workKey(v.title) && !hasLatin(r.author ?? "")));
        if (hit) {
          v.page_count = hit.page_count;
          v.cover_url = hit.cover_url;
          v.public_rating = hit.public_rating;
          // Never write a non-Latin author name over a Latin one (translations).
          if (!v.author || (hasLatin(hit.author ?? "") && !hasLatin(v.author))) v.author = hit.author ?? v.author;
        }
      } catch { /* this volume keeps page_count null */ }
    }
  };
  await Promise.all([worker(), worker(), worker()]);
  // The series product often has no title of its own; use the one its
  // volumes carry, as the audiobook path does.
  const fallbackTitle = details.flatMap((p) => p.series ?? []).find((s) => s.asin === seriesAsin)?.title ?? null;
  return { series: seriesTitle || fallbackTitle, volumes };
}

async function jget(url) {
  const r = await fetch(url, { headers: UA });
  if (!r.ok) throw new Error(`${url.split("?")[0]} -> ${r.status}`);
  return r.json();
}

export async function searchBooks(q, limit = 8) {
  try {
    const data = await jget(
      `${AUDIBLE}?keywords=${encodeURIComponent(q)}&num_results=${limit}&products_sort_by=Relevance&response_groups=${RESPONSE_GROUPS}`
    );
    const results = (data.products ?? [])
      .filter((p) => p.title)
      .map(normalizeProduct)
      .filter((p) => !p.language || p.language === "english");
    if (results.length) return { source: "audible", results };
  } catch { /* fall through */ }

  // Fallback: Open Library (no narrator/duration, but title/author/cover/year)
  try {
    const data = await jget(
      `https://openlibrary.org/search.json?q=${encodeURIComponent(q)}&limit=${limit}&fields=title,author_name,first_publish_year,cover_i,isbn`
    );
    const results = (data.docs ?? []).map((d) => ({
      asin: null,
      title: d.title,
      author: d.author_name?.[0] ?? null,
      narrator: null,
      duration_minutes: null,
      cover_url: d.cover_i ? `https://covers.openlibrary.org/b/id/${d.cover_i}-L.jpg` : null,
      year: d.first_publish_year ?? null,
      isbn: d.isbn?.[0] ?? null,
      series: null,
      description: null,
    }));
    if (results.length) return { source: "openlibrary", results };
  } catch { /* fall through */ }

  // Last resort: iTunes audiobooks (cover + author)
  try {
    const data = await jget(
      `https://itunes.apple.com/search?term=${encodeURIComponent(q)}&media=audiobook&limit=${limit}`
    );
    const results = (data.results ?? []).map((d) => ({
      asin: null,
      title: d.collectionName,
      author: d.artistName ?? null,
      narrator: null,
      duration_minutes: null,
      cover_url: d.artworkUrl100 ? d.artworkUrl100.replace("100x100bb", "600x600bb") : null,
      year: d.releaseDate ? Number(d.releaseDate.slice(0, 4)) : null,
      series: null,
      description: d.description?.slice(0, 600) ?? null,
    }));
    return { source: "itunes", results };
  } catch {
    return { source: "none", results: [] };
  }
}

// ---- browsing by creator ---------------------------------------------------
//
// "More by this author", "more read by this narrator": the catalogue's own
// listing, no model involved. Audible lists by either; Google Books by author.

export const BROWSE_BY = new Set(["author", "narrator"]);
const nameKey = (s) => fold(s).toLowerCase().replace(/[^a-z ]/g, " ").replace(/\s+/g, " ").trim();
// Is `name` one of the people in a credit line ("A, B — Translator")?
const credited = (credit, name) => {
  const want = nameKey(name);
  return !!want && String(credit ?? "").split(",").some((part) => {
    const got = nameKey(part);
    return got === want || got.startsWith(`${want} `);
  });
};
// One edition per book: the first listed (best sellers first) wins.
const onePerWork = (results) => {
  const seen = new Set();
  return results.filter((r) => {
    const k = workKey(r.title);
    if (!k || seen.has(k)) return false;
    seen.add(k);
    return true;
  });
};

// Audiobooks by an author or read by a narrator, best sellers first. Audible
// matches names loosely and across languages, so results are kept only when
// the name is actually in the credit and the edition is in English.
export async function browseBooks(by, name, limit = 20) {
  if (!BROWSE_BY.has(by)) throw new Error(`Unknown browse: ${by}`);
  const data = await jget(
    `${AUDIBLE}?${by}=${encodeURIComponent(name)}&num_results=50&products_sort_by=BestSellers&response_groups=${RESPONSE_GROUPS}`
  );
  const results = (data.products ?? [])
    .filter((p) => p.title)
    .map(normalizeProduct)
    .filter((p) => !p.language || p.language === "english")
    .filter((p) => credited(by === "author" ? p.author : p.narrator, name));
  return { source: "audible", results: onePerWork(results).slice(0, limit) };
}

// ---- crowd favourites in a genre -------------------------------------------
//
// Audible's best sellers in the category that matches one of our genres, kept
// only when many listeners rated them highly. Sorting by average rating is no
// use on its own: it puts books with three ratings first.
export const CROWD_MIN_RATINGS = 1000;
export const CROWD_MIN_AVERAGE = 4.4;

// Audible's category tree, two levels, fetched once per instance.
let categoryTree = null;
async function audibleCategories() {
  if (!categoryTree) {
    categoryTree = jget("https://api.audible.com/1.0/catalog/categories?categories_num_levels=2")
      .then((d) => d.categories ?? [])
      .catch((e) => { categoryTree = null; throw e; });
  }
  return categoryTree;
}

// The Audible category for one of our genre names. The same name sits under
// several umbrellas ("Science Fiction & Fantasy" is also a shelf of Children's
// Audiobooks; "Mystery, Thriller & Suspense" of LGBTQ+), so the order is:
// a second-level category under an umbrella that names the genre, then a
// top-level category, then any second-level one outside the children's and
// teen umbrellas. null when nothing maps.
const YOUNG = new Set(["Children", "Young Adult", "Middle Grade"]);
export function categoryForGenre(categories, genre) {
  const is = (c) => ladderGenre([c]) === genre;
  const word = genre.toLowerCase();
  const under = (tops) => tops.flatMap((t) => t.children ?? []).find(is)?.id;
  return under(categories.filter((t) => String(t.name ?? "").toLowerCase().includes(word)))
    ?? categories.find(is)?.id
    ?? under(categories.filter((t) => YOUNG.has(genre) || !YOUNG.has(ladderGenre([t]))))
    ?? null;
}

// What of a category's best sellers counts as a crowd favourite: English, in
// the genre asked for by our own reading of its categories, rated by at least
// CROWD_MIN_RATINGS listeners at CROWD_MIN_AVERAGE or better, and not a later
// volume of a series.
export function crowdFavourites(products, genre) {
  return onePerWork(products
    .filter((p) => p.title)
    .map(normalizeProduct)
    .filter((p) => !p.language || p.language === "english")
    .filter((p) => p.genre === genre)
    .filter((p) => (p.public_rating?.count ?? 0) >= CROWD_MIN_RATINGS && p.public_rating.average >= CROWD_MIN_AVERAGE)
    .filter((p) => !(Number(p.series?.position) > 1)));
}

export async function browseGenre(genre, limit = 20) {
  const id = categoryForGenre(await audibleCategories(), genre);
  if (!id) return { source: "audible", results: [] };
  // Three pages of best sellers: most are dropped by the rating floor.
  const pages = await Promise.all([1, 2, 3].map((page) => jget(
    `${AUDIBLE}?category_id=${id}&num_results=50&page=${page}&products_sort_by=BestSellers&response_groups=${RESPONSE_GROUPS}`
  ).catch(() => ({ products: [] }))));
  return { source: "audible", results: crowdFavourites(pages.flatMap((d) => d.products ?? []), genre).slice(0, limit) };
}

// Ebooks by an author. There is no narrator to browse by.
export async function browseEbooks(by, name, limit = 20) {
  if (by !== "author") throw new Error(`Ebooks can't be browsed by ${by}`);
  // Audible's listing rides along for who each book is for, which Google
  // rarely says well. Without it the books still come, on Google's word.
  const [data, audible] = await Promise.all([
    googleGet({ q: `inauthor:"${name}"`, maxResults: "40", langRestrict: "en", printType: "books", orderBy: "relevance" }),
    jget(`${AUDIBLE}?author=${encodeURIComponent(name)}&num_results=50&products_sort_by=BestSellers&response_groups=${RESPONSE_GROUPS}`)
      .then((d) => (d.products ?? []).filter((p) => p.title && p.category_ladders?.length).map(normalizeProduct)).catch(() => []),
  ]);
  const results = (data.items ?? [])
    .filter((i) => i.volumeInfo?.title)
    .map(normalizeVolume)
    .filter((r) => credited(r.author, name))
    .map((r) => {
      const same = audible.find((p) => sameWork(p.title, p.author, r));
      return same ? { ...r, audience: same.audience } : r;
    });
  return { source: "google_books", results: onePerWork(results).slice(0, limit) };
}

// ---- an author's new books --------------------------------------------------
//
// Released in the last NEW_DAYS days, English, newest first. A listing by
// release date is mostly not new books: podcasts, fresh recordings of old
// ones, box sets, anthologies with one story by the author, other people with
// a similar name. So a release counts only when the author is credited under
// exactly that name, among at most three; it is a book of two hours or more;
// and no edition of it came out more than OLD_DAYS days earlier.
//
// For ebooks Audible still says what is new (Google Books dates editions, not
// books), and Google must then have the ebook, from that year.
export const NEW_DAYS = 14;
const OLD_DAYS = 60;
const NOT_NEW = /dramati[sz]ed|box(ed)? set|collection|omnibus|adapted for modern|abridged/i;
const DAY = 86400000;
export async function newReleases(author, kind = "audiobook", now = Date.now()) {
  const day = (offset) => new Date(now - offset * DAY).toISOString().slice(0, 10);
  const named = (p) => (p.authors ?? []).some((a) => nameKey(a.name) === nameKey(author));
  const data = await jget(
    `${AUDIBLE}?author=${encodeURIComponent(author)}&num_results=50&products_sort_by=-ReleaseDate&response_groups=${RESPONSE_GROUPS}`
  );
  const fresh = (data.products ?? []).filter((p) => p.title && p.release_date
    && p.release_date <= day(0) && p.release_date >= day(NEW_DAYS)
    && (!p.language || p.language === "english")
    && (!p.content_type || p.content_type === "Product")
    && named(p) && p.authors.length <= 3
    && !(p.runtime_length_min < 120)
    && !NOT_NEW.test(`${p.title} ${p.subtitle ?? ""}`));
  const found = [];
  const seen = new Set();
  for (const p of fresh) {
    if (seen.has(fullKey(p.title))) continue;
    seen.add(fullKey(p.title));
    const r = normalizeProduct(p);
    // product_desc: without it the reply has no titles.
    const others = await jget(
      `${AUDIBLE}?title=${encodeURIComponent(cleanAudibleTitle(p.title))}&author=${encodeURIComponent(author)}&num_results=50&response_groups=contributors,product_attrs,product_desc`
    );
    const older = (others.products ?? []).some((o) => o.title && o.release_date && o.release_date < day(NEW_DAYS + OLD_DAYS)
      && named(o) && o.asin !== p.asin && `${fullKey(o.title)} `.startsWith(`${fullKey(p.title)} `));
    if (older) continue;
    if (kind !== "ebook") { found.push({ ...r, release_date: p.release_date }); continue; }
    const since = Number(p.release_date.slice(0, 4)) - (p.release_date.slice(5, 7) === "01" ? 1 : 0);
    const { results } = await searchEbooks(null, 10, { title: cleanAudibleTitle(p.title), author });
    const e = results.find((x) => sameWork(p.title, author, x) && x.year >= since);
    if (e) found.push({ ...e, series: r.series, audience: r.audience, release_date: p.release_date });
  }
  return found;
}
// The whole title, unlike workKey: "Saga: One" and "Saga: Two" differ.
const fullKey = (t) => fold(cleanAudibleTitle(t)).toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

// All volumes of a series, deduped per position (prefer english + longest
// runtime, which skips abridged editions and dramatizations of partial books).
export async function seriesVolumes(seriesAsin) {
  const data = await jget(`${AUDIBLE}/${seriesAsin}?response_groups=relationships,product_attrs`);
  const rels = (data.product?.relationships ?? []).filter(
    (r) => r.relationship_type === "series" && r.relationship_to_product === "child"
  );
  const seriesTitle = data.product?.title ?? null;
  if (!rels.length) return { series: seriesTitle, volumes: [] };

  const details = [];
  const asins = rels.map((r) => r.asin);
  for (let i = 0; i < asins.length; i += 50) {
    const batch = await jget(
      `${AUDIBLE}?asins=${asins.slice(i, i + 50).join(",")}&response_groups=${RESPONSE_GROUPS}`
    );
    details.push(...(batch.products ?? []));
  }
  const byAsin = new Map(details.map((p) => [p.asin, p]));

  // Audible gives each volume two numbers. `sort` is just its place in the list
  // (1, 2, 3, …); `sequence` is the number printed on the book ("2.5" for a
  // novella between 2 and 3). Murderbot's Rapport is sort 3, sequence "2.5",
  // and Rogue Protocol is sort 4, sequence "3". The position we hand out is the
  // sequence; sort only orders the list. A volume with no plain-number
  // sequence (an omnibus's "1-3", or a standalone book in a shared universe
  // that Audible leaves unnumbered) gets no position: its sort would be a
  // made-up number. It still dedupes on its own key.
  const byPosition = new Map();
  for (const rel of rels) {
    const p = byAsin.get(rel.asin);
    if (!p || !p.title) continue;
    const sort = Number(rel.sort);
    if (!Number.isFinite(sort)) continue;
    const seq = /^\d+(\.\d+)?$/.test(String(rel.sequence ?? "").trim()) ? Number(rel.sequence) : null;
    const key = seq ?? `sort:${sort}`;
    const norm = { ...normalizeProduct(p), position: seq, _sort: sort };
    const cur = byPosition.get(key);
    const better =
      !cur ||
      (norm.language === "english" && cur.language !== "english") ||
      (norm.language === cur.language && (norm.duration_minutes ?? 0) > (cur.duration_minutes ?? 0));
    if (better) byPosition.set(key, norm);
  }
  const volumes = [...byPosition.values()]
    .filter((v) => !v.language || v.language === "english")
    .sort((a, b) => a._sort - b._sort || (a.position ?? 0) - (b.position ?? 0))
    .map(({ _sort, ...v }) => v);
  // The series product often lacks a title; fall back to what the volumes say.
  const fallbackTitle = volumes
    .map((v) => v.series)
    .find((s) => s?.asin === seriesAsin)?.title ?? volumes[0]?.series?.title ?? null;
  return { series: seriesTitle || fallbackTitle, volumes };
}

// Audiobook availability at a Libby/OverDrive library, via the same public
// "Thunder" API the libbyapp.com front-end uses. Keyless; best-effort.
//
// English only, and deliberately so. Without `language=en` the search happily
// matches a foreign-language edition of the same title and reports *its*
// availability: Fairfax owns the Spanish Piranesi (3 copies, ~19 day wait) but
// not the English one, so an English-language shelf was told to expect a
// three-week wait for a book its library cannot lend it at all. The Libby deep
// links this app builds are already pinned to language-en; this matches them.
const LIBBY_LANGUAGE = "en";

// OverDrive format ids per kind. The ebook list is the spike's (item 3): the
// six ids ebook items actually carry; an unknown id makes Thunder answer 400.
export const LIBBY_FORMATS = {
  audiobook: "audiobook-overdrive,audiobook-mp3",
  ebook: "ebook-overdrive,ebook-epub-adobe,ebook-kindle,ebook-epub-open,ebook-pdf-adobe,ebook-kobo",
};

export async function libbyAvailability(libraryKey, title, author, kind = "audiobook") {
  const q = encodeURIComponent(`${title} ${author ?? ""}`.trim());
  const data = await jget(
    `https://thunder.api.overdrive.com/v2/libraries/${encodeURIComponent(libraryKey)}/media?query=${q}&format=${LIBBY_FORMATS[kind] ?? LIBBY_FORMATS.audiobook}&language=${LIBBY_LANGUAGE}&perPage=10`
  );
  const norm = (s) => (s ?? "").toLowerCase().replace(/[^a-z0-9 ]/g, " ").replace(/\s+/g, " ").trim();
  const target = norm(title);
  const hit = (data.items ?? []).find((i) => {
    const t = norm(i.title);
    if (!(t === target || t.startsWith(target) || target.startsWith(t))) return false;
    // Belt and braces: if the language filter is ever ignored or renamed, a
    // wrong-language match would silently return to reporting the wrong
    // edition's wait. Records without a language list are let through rather
    // than dropped, since absence is not evidence of a foreign edition.
    const langs = (i.languages ?? []).map((l) => l?.id).filter(Boolean);
    return langs.length === 0 || langs.includes(LIBBY_LANGUAGE);
  });
  if (!hit || !hit.isOwned) return { owned: false };
  return {
    owned: true,
    available: !!hit.isAvailable,
    waitDays: hit.estimatedWaitDays ?? null,
    holds: hit.holdsCount ?? 0,
    copies: hit.ownedCopies ?? 0,
  };
}

// Catalogue data (title search, series listings) is effectively static, so a
// long edge cache is free. Availability is not, and a long TTL there is
// actively harmful: it changes as copies are lent and returned, a deploy does
// not invalidate it, and the client writes whatever it receives into its own
// 24h cache. That compounded once already — the language fix shipped, edge
// nodes kept serving the pre-fix answer, and the stale value was persisted for
// another day, so users kept seeing a three-week wait for a book their library
// does not own. The 24h client cache is the real cache; the edge only needs to
// absorb bursts.
const CACHE_CATALOGUE = "public, max-age=3600";
const CACHE_AVAILABILITY = "public, max-age=60";

// Connect/Vercel-compatible request handler.
const KINDS_KNOWN = new Set(["audiobook", "ebook"]);

export async function handleMetadataRequest(req, res) {
  try {
    const url = new URL(req.url, "http://x");
    const q = url.searchParams.get("q");
    const series = url.searchParams.get("series");
    const libby = url.searchParams.get("libby");
    // kind (plan R4-01): missing means audiobook, which is every client from
    // before StoryLib, with no change in behaviour. The ebook catalogue
    // arrives in R4-02; until then an ebook request says so rather than
    // quietly answering with audiobooks.
    const kind = url.searchParams.get("kind") ?? "audiobook";
    const refuse = (status, error) => {
      res.statusCode = status;
      res.setHeader("Content-Type", "application/json");
      res.setHeader("Cache-Control", "no-store");
      res.end(JSON.stringify({ error }));
    };
    if (!KINDS_KNOWN.has(kind)) return refuse(400, `Unknown kind: ${kind}`);
    // by=author|narrator & name=…: the catalogue's listing for one creator.
    const by = url.searchParams.get("by");
    if (by) {
      const name = (url.searchParams.get("name") ?? "").trim();
      // by=genre: Audible's well-rated best sellers in one of our genres.
      // Audiobooks only: Google Books has no ranking to take ebooks from.
      const known = by === "genre" ? kind !== "ebook" : BROWSE_BY.has(by) && !(kind === "ebook" && by !== "author");
      if (!known) return refuse(400, `Unknown browse: ${by}`);
      if (!name) return refuse(400, "name required");
      const limit = Math.min(Number(url.searchParams.get("limit")) || 20, 40);
      const payload = by === "genre" ? await browseGenre(name, limit)
        : kind === "ebook" ? await browseEbooks(by, name, limit) : await browseBooks(by, name, limit);
      res.setHeader("Content-Type", "application/json");
      res.setHeader("Cache-Control", CACHE_CATALOGUE);
      res.end(JSON.stringify(payload));
      return;
    }
    if (kind === "ebook") {
      if (libby && q) {
        const payload = await libbyAvailability(libby, q, url.searchParams.get("author"), "ebook");
        res.setHeader("Content-Type", "application/json");
        res.setHeader("Cache-Control", CACHE_AVAILABILITY);
        res.end(JSON.stringify(payload));
        return;
      }
      if (series) {
        const payload = await seriesEbookVolumes(series);
        res.setHeader("Content-Type", "application/json");
        res.setHeader("Cache-Control", CACHE_CATALOGUE);
        res.end(JSON.stringify(payload));
        return;
      }
      const title = url.searchParams.get("title");
      if (!q && !title) return refuse(400, "q or title required");
      const payload = await searchEbooks(q, Number(url.searchParams.get("limit")) || 8, {
        title, author: url.searchParams.get("author"),
      });
      res.setHeader("Content-Type", "application/json");
      res.setHeader("Cache-Control", CACHE_CATALOGUE);
      res.end(JSON.stringify(payload));
      return;
    }
    let payload;
    let cache = CACHE_CATALOGUE;
    // offer=<ASIN>: the store's price and plans for one title.
    const offer = url.searchParams.get("offer");
    if (offer) {
      if (!/^[A-Z0-9]{10}$/.test(offer)) return refuse(400, "offer takes an ASIN");
      payload = await offerFor(offer);
    } else if (libby && q) {
      payload = await libbyAvailability(libby, q, url.searchParams.get("author"));
      cache = CACHE_AVAILABILITY;
    } else if (series) payload = await seriesVolumes(series);
    else if (q) payload = await searchBooks(q, Number(url.searchParams.get("limit")) || 8);
    else {
      res.statusCode = 400;
      res.setHeader("Cache-Control", "no-store");
      res.end(JSON.stringify({ error: "q or series required" }));
      return;
    }
    res.setHeader("Content-Type", "application/json");
    res.setHeader("Cache-Control", cache);
    res.end(JSON.stringify(payload));
  } catch (err) {
    res.statusCode = 502;
    res.setHeader("Content-Type", "application/json");
    // Never let a transient upstream failure be cached as if it were an answer.
    res.setHeader("Cache-Control", "no-store");
    res.end(JSON.stringify({ error: err.message ?? "metadata lookup failed" }));
  }
}
