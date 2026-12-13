// Book-metadata lookup core, shared by the Vercel function (api/metadata.js)
// and the Vite dev middleware. Primary source is Audible's public catalog API
// (keyless, returns narrator/runtime/series/cover in one call); Open Library
// and iTunes are cover/author fallbacks when Audible has nothing.

const AUDIBLE = "https://api.audible.com/1.0/catalog/products";
const RESPONSE_GROUPS = "contributors,media,product_attrs,series,category_ladders,rating";
const UA = { "User-Agent": "Mozilla/5.0 (AudiobookLibrary/2.0)" };

// Map Audible category ladders onto the app's genre list. Deepest rungs are
// checked first so "Epic Fantasy" wins over the "Science Fiction & Fantasy"
// umbrella; the deepest non-umbrella leaf becomes the subgenre.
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
  [/action & adventure|adventure/, "Action & Adventure"],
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

function categoriesToGenre(ladders) {
  const names = (ladders ?? []).flatMap((l) => [...(l.ladder ?? [])].reverse().map((c) => c.name));
  let genre = null;
  outer: for (const n of names) {
    const ln = n.toLowerCase();
    for (const [re, g] of GENRE_PATTERNS) {
      if (re.test(ln)) { genre = g; break outer; }
    }
  }
  const leaves = (ladders ?? []).map((l) => l.ladder?.[l.ladder.length - 1]?.name).filter(Boolean);
  const subgenre = leaves.find((n) => n !== genre && !n.includes("&")) ?? null;
  return { genre, subgenre };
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
  };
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
export async function searchEbooks(q, limit = 8, { title = null, author = null } = {}) {
  const query = title
    ? `intitle:${title}${author ? ` inauthor:${String(author).trim().split(/\s+/).pop()}` : ""}`
    : q;
  const data = await googleGet({
    q: query, maxResults: String(Math.min(Math.max(1, limit), 40)), langRestrict: "en", printType: "books",
  });
  const results = (data.items ?? []).filter((i) => i.volumeInfo?.title).map(normalizeVolume);
  return { source: "google_books", results };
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
  // sequence; sort only orders the list, and stands in when a sequence is
  // missing or isn't a plain number (an omnibus's "1-3").
  const byPosition = new Map();
  for (const rel of rels) {
    const p = byAsin.get(rel.asin);
    if (!p || !p.title) continue;
    const sort = Number(rel.sort);
    if (!Number.isFinite(sort)) continue;
    const seq = /^\d+(\.\d+)?$/.test(String(rel.sequence ?? "").trim()) ? Number(rel.sequence) : null;
    const pos = seq ?? sort;
    const norm = { ...normalizeProduct(p), position: pos, _sort: sort };
    const cur = byPosition.get(pos);
    const better =
      !cur ||
      (norm.language === "english" && cur.language !== "english") ||
      (norm.language === cur.language && (norm.duration_minutes ?? 0) > (cur.duration_minutes ?? 0));
    if (better) byPosition.set(pos, norm);
  }
  const volumes = [...byPosition.values()]
    .filter((v) => !v.language || v.language === "english")
    .sort((a, b) => a._sort - b._sort || a.position - b.position)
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

export async function libbyAvailability(libraryKey, title, author) {
  const q = encodeURIComponent(`${title} ${author ?? ""}`.trim());
  const data = await jget(
    `https://thunder.api.overdrive.com/v2/libraries/${encodeURIComponent(libraryKey)}/media?query=${q}&format=audiobook-overdrive,audiobook-mp3&language=${LIBBY_LANGUAGE}&perPage=10`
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
    if (kind === "ebook") {
      // Search is served; series and availability come with the rest of R4-02.
      if (series || libby) return refuse(501, "No ebook series or availability yet");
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
    if (libby && q) {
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
