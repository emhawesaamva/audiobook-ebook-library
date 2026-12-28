// The MCP tool registry: what a connected LLM can do with one AudioLib library.
//
// The organising principle: this server stores and looks things up, and never
// performs inference. Where the app calls Claude — recommendations, paste
// import, book identification — the MCP instead hands the connecting model the
// grounding it needs and lets it reason. get_taste_profile is the tool the
// whole design exists for; everything else supports the loop around it.
//
// Imports from src/lib/ are the first api/ -> src/ imports in this repo. Each
// one is a pure module with no browser globals, traced into the Vercel function
// bundle at build time. That safety is not enforced anywhere, so if a future
// change adds a browser-only import to one of them this function breaks at
// build time with no warning — test/mcp-core.test.js imports the same chain
// under plain Node and is the tripwire.
import { kindConfig } from "../../src/kinds/index.js";
import { brandForKind } from "../../src/brand/index.js";
import { fieldList, mcpProperties, copyFields } from "../../src/kinds/fields.js";
import { searchBooks, seriesVolumes, libbyAvailability, searchEbooks, seriesEbookVolumes, browseBooks, browseEbooks, browseGenre } from "./metadata-core.js";
import { McpScopeError, assertUuid } from "./mcp-scope.js";
import {
  cleanFields, withStatusEffects, getStatus, calcSeriesRating, titleKey, sameTitle,
  audibleSearchUrl, libbySearchUrl, holdWeeksLeft, effortWithRereads, fmtDuration,
  audienceInstruction, ADULT_AUDIENCE_GUIDANCE,
} from "../../src/lib/bookUtils.js";
import { computeStats, listeningYears } from "../../src/lib/stats.js";
import { toLibbyState } from "../../src/lib/libbyStatus.js";
import { buildTasteProfile, renderTasteBlock, nest } from "../../src/lib/tasteProfile.js";
import { makeNarratorBlock } from "../../src/lib/narrators.js";
import { makeExcluder } from "../../src/lib/recommend.js";
import { nextInSeries, shelfCreators, shelfGenres, shelfPicks, SHELF_BOOKS } from "../../src/lib/shelves.js";
import { cardsFromPrefs, prefsForCards, cardFor, cardLabel, bestAvailability } from "../../src/lib/libbyCards.js";

// Every tool works on the bound library's kind (R7-02), which the scope
// carries. A scope without one is an audiobook library, the server's original
// behaviour (test/contract-snapshots.test.js snapshots it).
const BOOK_CONFIG = kindConfig("audiobook");
const EBOOK = kindConfig("ebook");
const cfgOf = (scope) => scope?.config ?? BOOK_CONFIG;
const isEbook = (scope) => cfgOf(scope).kind === "ebook";
const cleanBook = (fields, scope) => cleanFields(fields, cfgOf(scope));

const STATUSES = ["read", "reading", "wanttoread", "recommended", "dnf"];
const SOURCES = ["audible", "goodreads", "libby", "storygraph", "other"];
// The books_source_check constraint is unchanged; ebooks just never offer
// "audible" (R7-02).
const EBOOK_SOURCES = SOURCES.filter((x) => x !== "audible");

// The catalogue per kind: Audible for audiobooks, Google Books plus Audible's
// series graph for ebooks (R4-02).
const search = (scope, q, limit, byTitle) => (isEbook(scope)
  ? searchEbooks(q, limit, byTitle ?? {})
  : searchBooks(q, limit));
const series = (scope, id) => (isEbook(scope) ? seriesEbookVolumes(id) : seriesVolumes(id));
// The store link: audible_url, or kindle_url for ebooks.
const STORE_KEY = (scope) => (isEbook(scope) ? "kindle_url" : "audible_url");
const storeUrl = (scope, b, tag) => (isEbook(scope) ? EBOOK.links.store(b, tag) : audibleSearchUrl(b, tag));
const libbyUrl = (scope, b, key) => (isEbook(scope)
  ? libbySearchUrl(b, key, EBOOK.libby.searchSegment)
  : libbySearchUrl(b, key));
const storeLinks = (scope, b, tag) => ({ [STORE_KEY(scope)]: storeUrl(scope, b, tag) });
// A full row, or a catalogue result, as a client of this kind sees it: an
// ebook row still has the (null) audiobook columns, and they don't belong in
// an ebook client's view. Audiobook rows pass through untouched.
const AUDIO_ONLY = BOOK_CONFIG.fields.map((f) => f.key).filter((k) => !EBOOK.fields.some((f) => f.key === k));
const own = (scope, row) => {
  if (!isEbook(scope) || !row) return row;
  const out = { ...row };
  for (const k of AUDIO_ONLY) delete out[k];
  return out;
};
const MAX_BULK = 100;
const MAX_AVAILABILITY_BATCH = 20;

// ---------------------------------------------------------------- utilities

// A Vercel function runs in UTC, but the app deliberately uses a *local*
// calendar date (see today() in bookUtils) because toISOString() rolls forward
// in the evening west of Greenwich and shifts every finish date and hold
// countdown by a day. The client knows its own date; tools accept it.
function resolveToday(args) {
  const t = args?.today;
  return typeof t === "string" && /^\d{4}-\d{2}-\d{2}$/.test(t)
    ? t
    : new Date().toISOString().slice(0, 10);
}

// The compact book shape tools return, from the field registry ("summary").
// The audiobook list, then whatever the ebook list adds (page_count): a row
// of one kind never carries the other kind's fields, so each kind's summary
// is exactly its own, and an audiobook summary is unchanged.
const SUMMARY_FIELDS = [...new Set([...fieldList(BOOK_CONFIG, "summary"), ...fieldList(EBOOK, "summary")])];

function summarise(b) {
  const out = {};
  for (const f of SUMMARY_FIELDS) if (b[f] != null) out[f] = b[f];
  return out;
}

function envelope(items, { total, limit, offset }) {
  const nextOffset = offset + items.length;
  return {
    items, total, limit, offset,
    has_more: nextOffset < total,
    next_offset: nextOffset < total ? nextOffset : null,
  };
}

// Descriptions come back from Audible and can be long; they are also the most
// plausible prompt-injection vector into a model that has been told to act on
// this data. Truncate hard everywhere they surface.
function trimDescription(d) {
  if (!d) return null;
  const s = String(d).replace(/\s+/g, " ").trim();
  return s.length > 400 ? `${s.slice(0, 400)}…` : s;
}

// Library cards, for a reply: only when there are several. With one card every
// reply keeps the shape it had before cards existed.
const severalCards = (cards) => (cards.length > 1
  ? { library_cards: cards.map((c) => ({ library_key: c.key, name: cardLabel(c), hold_limit: c.limit ?? null })) }
  : {});
// One card's answer about one book, in brief.
const cardAnswer = (avail) => (avail
  ? { library_owns: !!avail.owned, available: !!avail.available, wait_days: avail.waitDays ?? null }
  : { check_failed: true });

// One catalogue book on a shelf, in brief: no description or cover, since a
// reply can hold dozens. search_catalog has the rest.
const shelfBook = (scope, r, links) => ({
  title: r.title, author: r.author ?? null, year: r.year ?? null,
  ...(isEbook(scope)
    ? { page_count: r.page_count ?? null }
    : { narrator: r.narrator ?? null, duration_minutes: r.duration_minutes ?? null, asin: r.asin ?? null }),
  series: r.series?.title ? { title: r.series.title, position: r.series.position ?? null } : null,
  public_rating: r.public_rating ?? null,
  ...links(r),
});

function ok(payload, nextStep) {
  return nextStep ? { ...payload, next_step: nextStep } : payload;
}

// PostgREST caps how many rows one request returns (Supabase's db-max-rows,
// 1000 by default). An unbounded select therefore truncates a big library
// SILENTLY — and the tool that suffers most is get_taste_profile, whose
// "already owned" list would quietly stop covering everything and start
// recommending books the listener already has. Page instead.
const PAGE = 1000;
async function loadAllBooks(scope, { order = "created_at" } = {}) {
  const all = [];
  for (let offset = 0; ; offset += PAGE) {
    const page = await scope.selectBooks("", { order, limit: PAGE, offset });
    all.push(...page);
    if (page.length < PAGE) return all;
  }
}

// Is this library book the same as a catalogue volume? An ASIN match settles
// it. Different ASINs don't rule it out — Audible lists several editions of one
// book (Murderbot's Artificial Condition is both B07BFDDWXN and B0CK9HTFG5) and
// keeps only one per position. Otherwise the titles must match AND the authors must not disagree,
// because a match can move a book into a series and a short title ("Rapport",
// "Run") is not enough on its own to do that. A missing author on either side
// doesn't count as disagreement.
function sameVolume(book, vol) {
  if (book.asin && book.asin === vol.asin) return true;
  const key = titleKey(book.title);
  if (!key || key !== titleKey(vol.title)) return false;
  const norm = (s) => (s ?? "").toLowerCase().replace(/[^a-z ]/g, " ").replace(/\s+/g, " ").trim();
  const a = norm(book.author), b = norm(vol.author);
  if (!a || !b) return true;
  const surname = (s) => s.split(" ").pop();
  return a.includes(surname(b)) || b.includes(surname(a));
}

// ------------------------------------------------------- the taste profile

// Built and rendered in src/lib/tasteProfile.js, which the in-app recommender
// uses too. Re-exported here for the tests that reach it through this module.
export { buildTasteProfile, renderTasteBlock };

// ------------------------------------------------------------ book shaping

// Everything a caller may set on a book. profile_id and parent_id are absent on
// purpose: the scope stamps the first, and the second is derived from series_id
// after an ownership check.
// The add_books / update_books properties, from the field registry (TEST-04b).
const BOOK_PROPS = mcpProperties(BOOK_CONFIG, { STATUSES, SOURCES });
const EBOOK_PROPS = mcpProperties(EBOOK, { STATUSES, SOURCES: EBOOK_SOURCES });

async function shapeBook(scope, input, { seriesId, todayStr, enrich, prev } = {}) {
  let fields = { ...input };
  delete fields.series_id;

  if (enrich) {
    const meta = await enrichFromCatalog(fields, scope);
    fields = { ...meta, ...fields }; // caller-supplied values always win
  }

  if (seriesId) {
    const header = await scope.getBook(seriesId);
    if (!header.is_series) throw new McpScopeError("That book is not a series header");
    fields.parent_id = header.id;
    fields.is_series = false;
  }

  const cleaned = cleanBook(withStatusEffects(fields, prev, todayStr), scope);
  if (!cleaned.title && !prev) throw new McpScopeError("Every book needs a title");
  return cleaned;
}

// Fill only what is missing, exactly as the app's metadata refresh does —
// existing values are never overwritten.
async function enrichFromCatalog(fields, scope) {
  if (!fields.title) return {};
  if (isEbook(scope)) {
    // The ebook catalogue; it stamps no source (no "audible" for ebooks).
    try {
      const { results } = await searchEbooks(fields.title, 5, { title: fields.title, author: fields.author ?? null });
      if (!results?.length) return {};
      const match = results.find((r) => sameTitle(r.title, fields.title)) ?? results[0];
      return copyFields(EBOOK, "catalogMcp", match, {
        goodreads_rating: match.public_rating?.average ?? null,
        description: trimDescription(match.description),
      });
    } catch {
      return {};
    }
  }
  try {
    const { source, results } = await searchBooks(`${fields.title} ${fields.author ?? ""}`.trim(), 5);
    if (source !== "audible" || !results?.length) return {};
    const match = results.find((r) => sameTitle(r.title, fields.title)) ?? results[0];
    return copyFields(BOOK_CONFIG, "catalogMcp", match, {
      goodreads_rating: match.public_rating?.average ?? null,
      description: trimDescription(match.description),
      source: "audible",
    });
  } catch {
    return {}; // enrichment is a convenience; never fail a write over it
  }
}

// ------------------------------------------------------------------- tools

export const TOOLS = [
  {
    name: "get_taste_profile",
    write: false,
    description:
      "Call this FIRST, before answering, whenever the listener asks what to read or listen to next, " +
      "asks for a recommendation, asks for something 'like X', or describes a mood they want matched. " +
      "Returns their listening profile as a ready-to-use prompt block: favourite books (loved or rated 5★) and authors, genres, " +
      "what they are listening to now, what they abandoned, and every title they already own (never " +
      "recommend those). This server does no inference — reason from this block yourself.",
    inputSchema: {
      type: "object",
      properties: {
        max_titles: { type: "integer", minimum: 50, maximum: 2000, description: "Caps only the already-owned exclusion list (exclude_titles), and even that keeps every favourite, so it can run over. The favourites list itself is never capped. Default 400." },
        format: { type: "string", enum: ["prompt", "data", "both"], description: "Default 'both'." },
      },
    },
    async handler(scope, args) {
      const [profile, rows, blockedNarrators, rejected] = await Promise.all([
        scope.getProfile(), loadAllBooks(scope), scope.listBlockedNarrators(), scope.listTurnedDown(),
      ]);
      const config = cfgOf(scope);
      const profileData = buildTasteProfile(profile, rows, { maxTitles: args.max_titles ?? 400, config, blockedNarrators, rejected });
      const format = args.format ?? "both";
      const out = {};
      if (format !== "data") out.prompt_block = renderTasteBlock(profileData, config);
      if (format !== "prompt") out.data = profileData;
      return ok(out, "Reason from this yourself, then verify each pick with search_catalog before presenting it.");
    },
  },

  {
    name: "get_library",
    write: false,
    description: "The library this token is bound to: name, age group, book counts by status, the genres/tags/recommenders already in use, Libby settings, and its public share URL if the owner has turned sharing on.",
    inputSchema: { type: "object", properties: {} },
    async handler(scope) {
      const [profile, rows, settings] = await Promise.all([
        scope.getProfile(), loadAllBooks(scope), scope.getSettings(),
      ]);
      const nested = nest(rows);
      const leaves = rows.filter((b) => !b.is_series);
      const lovedSeries = new Set(rows.filter((b) => b.is_series && b.loved).map((b) => b.id));
      const byStatus = {};
      for (const s of STATUSES) byStatus[s] = leaves.filter((b) => b.status === s).length;
      return {
        id: profile.id, name: profile.name, age_group: profile.age_group,
        created_at: profile.created_at,
        counts: {
          total: rows.length, entries: nested.length,
          series: rows.filter((b) => b.is_series).length,
          by_status: byStatus,
          // Same rule as the app header (libraryCounts): a volume of a loved series counts.
          loved: leaves.filter((b) => b.loved || lovedSeries.has(b.parent_id)).length,
          queued: rows.filter((b) => b.queue_position != null).length,
          unrated: leaves.filter((b) => !(Number(b.rating) > 0)).length,
        },
        genres: [...new Set(rows.map((b) => b.genre).filter(Boolean))].sort(),
        tags: [...new Set(rows.flatMap((b) => b.tags ?? []))].sort(),
        recommenders: [...new Set(rows.map((b) => b.recommended_by).filter(Boolean))].sort(),
        settings: {
          libby_key: settings?.settings?.libby_key ?? null,
          ...severalCards(cardsFromPrefs(settings?.settings ?? {})),
          ...(isEbook(scope)
            ? { kindle_unlimited_subscriber: !!settings?.settings?.[EBOOK.prefs.storeSubscriber] }
            : { audible_subscriber: !!settings?.settings?.audible_subscriber }),
          note: "Libby settings are account-wide, not per library.",
        },
        // Sharing is opt-in and only the owner turns it on, in the app. A
        // private library has no page, so it has no URL to hand out.
        shared: profile.shared === true,
        share_url: profile.shared === true
          ? `${brandForKind(cfgOf(scope).kind).mcp.websiteUrl}/share/${profile.id}`
          : null,
      };
    },
  },

  {
    name: "list_books",
    write: false,
    description: "Query the library. Every filter is optional and they combine. Use this instead of asking for the whole library — it pages.",
    inputSchema: {
      type: "object",
      properties: {
        status: { type: "array", items: { type: "string", enum: STATUSES } },
        loved: { type: "boolean" },
        genre: { type: "string" }, subgenre: { type: "string" }, tag: { type: "string" },
        author: { type: "string", description: "Substring, case-insensitive." },
        narrator: { type: "string", description: "Substring, case-insensitive." },
        search: { type: "string", description: "Free text over title, author, narrator and tags." },
        min_rating: { type: "number", minimum: 0, maximum: 5 },
        min_crowd_rating: { type: "number", minimum: 0, maximum: 5 },
        queued: { type: "boolean", description: "Only books on the Up Next queue." },
        has_hold: { type: "boolean", description: "Only books with a recorded Libby hold." },
        libby_state: { type: "string", enum: ["available", "wait", "absent"] },
        series_id: { type: "string", description: "Only volumes of this series header." },
        finished_year: { type: "integer" },
        fields: { type: "string", enum: ["summary", "full"], description: "Default 'summary'." },
        sort: { type: "string", enum: ["status", "rating", "crowd", "recent", "title", "author", "duration"] },
        limit: { type: "integer", minimum: 1, maximum: 200, description: "Default 50." },
        offset: { type: "integer", minimum: 0 },
      },
    },
    async handler(scope, args) {
      const rows = await loadAllBooks(scope);
      const norm = (s) => (s ?? "").toLowerCase();
      let out = rows;

      if (args.series_id) out = out.filter((b) => b.parent_id === assertUuid(args.series_id, "series id"));
      if (args.status?.length) out = out.filter((b) => args.status.includes(b.status));
      if (args.loved != null) out = out.filter((b) => !!b.loved === args.loved);
      if (args.genre) out = out.filter((b) => norm(b.genre) === norm(args.genre));
      if (args.subgenre) out = out.filter((b) => norm(b.subgenre) === norm(args.subgenre));
      if (args.tag) out = out.filter((b) => (b.tags ?? []).some((t) => norm(t) === norm(args.tag)));
      if (args.author) out = out.filter((b) => norm(b.author).includes(norm(args.author)));
      if (args.narrator && !isEbook(scope)) out = out.filter((b) => norm(b.narrator).includes(norm(args.narrator)));
      if (args.min_rating != null) out = out.filter((b) => Number(b.rating) >= args.min_rating);
      if (args.min_crowd_rating != null) out = out.filter((b) => Number(b.goodreads_rating) >= args.min_crowd_rating);
      if (args.queued != null) out = out.filter((b) => (b.queue_position != null) === args.queued);
      if (args.has_hold != null) out = out.filter((b) => (holdWeeksLeft(b) != null) === args.has_hold);
      if (args.libby_state) out = out.filter((b) => b.libby_state === args.libby_state);
      if (args.finished_year != null) {
        out = out.filter((b) => b.date_finished && Number(b.date_finished.slice(0, 4)) === args.finished_year);
      }
      if (args.search) {
        const q = norm(args.search);
        out = out.filter((b) =>
          norm(b.title).includes(q) || norm(b.author).includes(q) ||
          (!isEbook(scope) && norm(b.narrator).includes(q)) || (b.tags ?? []).some((t) => norm(t).includes(q)));
      }

      const cmp = {
        rating: (a, b) => Number(b.rating || 0) - Number(a.rating || 0),
        crowd: (a, b) => Number(b.goodreads_rating || 0) - Number(a.goodreads_rating || 0),
        recent: (a, b) => (a.created_at < b.created_at ? 1 : -1),
        title: (a, b) => (a.title ?? "").localeCompare(b.title ?? ""),
        author: (a, b) => (a.author ?? "").localeCompare(b.author ?? ""),
        duration: (a, b) => (b.duration_minutes || 0) - (a.duration_minutes || 0),
        length: (a, b) => (b.page_count || 0) - (a.page_count || 0),
        status: (a, b) => STATUSES.indexOf(a.status) - STATUSES.indexOf(b.status),
      }[args.sort];
      if (cmp) out = [...out].sort(cmp);

      const total = out.length;
      const limit = Math.min(args.limit ?? 50, 200);
      const offset = args.offset ?? 0;
      const page = out.slice(offset, offset + limit);
      const full = args.fields === "full";
      const items = page.map((b) =>
        full
          ? { ...own(scope, b), description: trimDescription(b.description), hold_weeks_left: holdWeeksLeft(b) }
          : summarise(b));
      return envelope(items, { total, limit, offset });
    },
  },

  {
    name: "get_book",
    write: false,
    description: "One book in full, with its series siblings and re-listen history. Give book_id, or title for a fuzzy match.",
    inputSchema: {
      type: "object",
      properties: { book_id: { type: "string" }, title: { type: "string" } },
    },
    async handler(scope, args) {
      let book;
      if (args.book_id) {
        book = await scope.getBook(args.book_id);
      } else if (args.title) {
        const rows = await loadAllBooks(scope);
        const hits = rows.filter((b) => sameTitle(b.title, args.title));
        if (!hits.length) throw new McpScopeError(`No book matching "${args.title}" in this library`);
        if (hits.length > 1) {
          return { ambiguous: true, candidates: hits.map(summarise), next_step: "Ask which one, then call get_book with its book_id." };
        }
        book = hits[0];
      } else {
        throw new McpScopeError("Give either book_id or title");
      }

      const [reads, siblings] = await Promise.all([
        scope.listReads(book.id).catch(() => []),
        book.parent_id || book.is_series
          ? loadAllBooks(scope, { order: "series_position" })
          : Promise.resolve([]),
      ]);
      const seriesId = book.is_series ? book.id : book.parent_id;
      return {
        ...own(scope, book),
        description: trimDescription(book.description),
        hold_weeks_left: holdWeeksLeft(book),
        series: seriesId
          ? { id: seriesId, volumes: siblings.filter((b) => b.parent_id === seriesId).map(summarise) }
          : null,
        reads,
      };
    },
  },

  {
    name: "list_series",
    write: false,
    description: "Series in the library with their volumes, derived status and rating, and any gaps in volume numbering (so you can spot a missing #3 without a catalogue call).",
    inputSchema: {
      type: "object",
      properties: {
        include_volumes: { type: "boolean", description: "Default true." },
        limit: { type: "integer", minimum: 1, maximum: 200 }, offset: { type: "integer", minimum: 0 },
      },
    },
    async handler(scope, args) {
      const rows = await loadAllBooks(scope);
      const headers = nest(rows).filter((b) => b.is_series);
      const total = headers.length;
      const limit = Math.min(args.limit ?? 50, 200);
      const offset = args.offset ?? 0;
      const items = headers.slice(offset, offset + limit).map((h) => {
        const vols = h.books ?? [];
        const positions = vols.map((v) => Number(v.series_position)).filter(Number.isFinite);
        const max = positions.length ? Math.max(...positions) : 0;
        const gaps = [];
        for (let i = 1; i < max; i++) if (!positions.includes(i)) gaps.push(i);
        return {
          id: h.id, title: h.title, author: h.author, genre: h.genre, subgenre: h.subgenre,
          derived_status: getStatus(h), derived_rating: calcSeriesRating(h),
          volume_count: vols.length, position_gaps: gaps,
          ...(args.include_volumes === false ? {} : { volumes: vols.map(summarise) }),
        };
      });
      return envelope(items, { total, limit, offset });
    },
  },

  {
    name: "get_up_next",
    write: false,
    description: "The Up Next queue, in order.",
    inputSchema: { type: "object", properties: {} },
    async handler(scope) {
      const rows = await scope.selectBooks("queue_position=not.is.null", { order: "queue_position" });
      return { queue: rows.map(summarise) };
    },
  },

  {
    name: "get_stats",
    write: false,
    description: "Listening statistics: hours, books finished, top authors/narrators/genres, rating distribution, how their ratings compare to the crowd, hidden gems, re-listens and DNFs.",
    inputSchema: { type: "object", properties: { year: { type: "integer" } } },
    async handler(scope, args) {
      const rows = await loadAllBooks(scope);
      const flat = rows.filter((b) => !b.is_series);
      const year = args.year ?? new Date().getFullYear();
      const ebook = isEbook(scope);
      const s = computeStats(flat, year, cfgOf(scope));
      return {
        year,
        years_with_activity: listeningYears(nest(rows)),
        finished_ever: s.finishedEver, finished_this_year: s.finishedThisYear,
        ...(ebook
          ? { pages_ever: s.effortEver, pages_this_year: s.effortYear }
          : { hours_ever: Math.round(s.minutesEver / 60), hours_this_year: Math.round(s.minutesYear / 60) }),
        average_rating: s.avg,
        ...(ebook
          ? { top_authors: s.topAuthors, top_genres: s.topGenres }
          : { top_authors: s.topAuthors, top_narrators: s.topNarrators, top_genres: s.topGenres }),
        rating_distribution: Object.fromEntries([...s.dist.entries()].sort((a, b) => a[0] - b[0])),
        longest: s.longest
          ? (ebook ? { title: s.longest.title, pages: s.longest.page_count } : { title: s.longest.title, duration: fmtDuration(s.longest.duration_minutes) })
          : null,
        dnf_count: s.dnf, rereads: s.rereads,
        crowd: s.crowd ? { ...s.crowd, spiciest: s.crowd.spiciest ? summarise(s.crowd.spiciest) : null } : null,
        hidden_gems: s.gems.map(summarise), contrarian_authors: s.contrarians,
      };
    },
  },

  // The Recommend tab's shelves (src/components/Discover.jsx), by the same
  // rules: src/lib/shelves.js picks whose shelves, the catalogue lists them.
  {
    name: "get_shelves",
    write: false,
    description:
      "Books to browse, with no AI choosing them: the next volume of each series they have started, more by authors they rate well, " +
      "more read by narrators they rate well, and well-loved best sellers in their genres. Built from their library and Audible's own " +
      "listings; anything owned, turned down or read by a narrator they blocked is already left out. Use it when they want to browse, " +
      "ask what's next in their series or what else an author they love has written, or don't want AI picks. For a recommendation, " +
      "call get_taste_profile.",
    inputSchema: {
      type: "object",
      properties: {
        limit: { type: "integer", minimum: 1, maximum: 12, description: `Books on each catalogue shelf. Default ${SHELF_BOOKS}.` },
      },
    },
    async handler(scope, args) {
      const config = cfgOf(scope);
      const [profile, rows, settings, tag, blockedNarrators, rejected] = await Promise.all([
        scope.getProfile(), loadAllBooks(scope), scope.getSettings(), scope.getAffiliateTag(), scope.listBlockedNarrators(), scope.listTurnedDown(),
      ]);
      const books = nest(rows);
      const { authors, narrators } = shelfCreators(books, config, blockedNarrators);
      const excluded = makeExcluder({ owned: rows, rejected: rejected.map((r) => r.title), blockedNarrators });
      const libbyKey = cardsFromPrefs(settings?.settings ?? {})[0]?.key ?? null;
      const limit = Math.min(Math.max(Number(args.limit) || SHELF_BOOKS, 1), 12);
      const links = (b) => ({ ...storeLinks(scope, b, tag), libby_url: libbyUrl(scope, b, libbyKey) });

      const wanted = [
        ...authors.map((name) => ({ by: "author", name })),
        ...narrators.map((name) => ({ by: "narrator", name })),
        ...shelfGenres(books, config).map((name) => ({ by: "genre", name })),
      ];
      const listing = ({ by, name }) => (by === "genre" ? browseGenre(name)
        : isEbook(scope) ? browseEbooks(by, name) : browseBooks(by, name));
      const failed = [];
      const shelves = (await Promise.all(wanted.map(async (s) => {
        let results;
        try { ({ results } = await listing(s)); } catch { failed.push(s); return null; }
        const picks = shelfPicks(results, excluded, limit, profile.age_group);
        return picks.length ? { ...s, books: picks.map((r) => shelfBook(scope, r, links)) } : null;
      }))).filter(Boolean);

      const next = nextInSeries(books).map(({ series, book }) => ({ series, book: summarise(book), ...links(book) }));
      // The catalogue shelves are kept to books shelved for that age, which is
      // the store's word and not a rating; the next volumes come from their own
      // library. So a child's or teen's library sends its rule along as well.
      const audience = audienceInstruction(profile.age_group, config);
      const step = next.length || shelves.length
        ? "Show these as shelves, with each book's links. Call check_availability on any they are interested in."
        : failed.length ? "" : "Nothing to show yet: shelves need a series they have started, or books they loved or rated 4 stars or more.";
      return ok(
        { ...(audience ? { audience_rule: audience } : {}), next_in_series: next, shelves, ...(failed.length ? { unavailable: failed } : {}) },
        [audience ? "The shelves hold only books the catalogue files for this age, which is not a guarantee. Apply audience_rule too, and leave out anything that breaks it." : "", step, failed.length ? "The catalogue didn't answer for the shelves in unavailable: say so, and offer to try again." : ""].filter(Boolean).join(" "),
      );
    },
  },

  {
    name: "search_catalog",
    write: false,
    description:
      "Look a book up in Audible's catalogue. Use this to verify that every book you are about to recommend actually exists, " +
      "and to get its real narrator, runtime, cover and crowd rating. Results carry an Audible link, a Libby link, and an " +
      "in_library flag so you never pitch something the listener already owns.",
    inputSchema: {
      type: "object",
      required: ["query"],
      properties: {
        query: { type: "string", description: "Title, ideally with the author." },
        limit: { type: "integer", minimum: 1, maximum: 20, description: "Default 8." },
      },
    },
    async handler(scope, args) {
      const [{ source, results }, settings, tag, rows, blockedNarrators, rejected] = await Promise.all([
        search(scope, args.query, Math.min(args.limit ?? 8, 20)),
        scope.getSettings(), scope.getAffiliateTag(),
        loadAllBooks(scope), scope.listBlockedNarrators(), scope.listTurnedDown(),
      ]);
      // Flagged, not hidden: the listener may be asking about that very book.
      // The app's own title rule, over the whole list: the profile's is capped.
      const isBlocked = makeNarratorBlock(blockedNarrators);
      const isTurnedDown = makeExcluder({ rejected: rejected.map((r) => r.title) });
      const anyBlocked = (results ?? []).some((r) => isBlocked(r.narrator));
      const anyTurnedDown = (results ?? []).some((r) => isTurnedDown({ title: r.title }));
      const libbyKey = settings?.settings?.libby_key ?? null;
      const owned = new Set(rows.map((b) => titleKey(b.title)).filter(Boolean));
      return ok({
        source,
        results: (results ?? []).map((r) => ({
          ...own(scope, r),
          description: trimDescription(r.description),
          ...storeLinks(scope, r, tag),
          libby_url: libbyUrl(scope, r, libbyKey),
          in_library: owned.has(titleKey(r.title)),
          ...(isBlocked(r.narrator) ? { narrator_blocked: true } : {}),
          ...(isTurnedDown({ title: r.title }) ? { turned_down: true } : {}),
        })),
      }, (anyTurnedDown
        ? "Never recommend a result marked turned_down: they already said it isn't for them. "
        : "") + (anyBlocked
        ? "Never recommend a result marked narrator_blocked: the listener asked not to be suggested that narrator. Another edition read by someone else is fine. "
        : "") + "Call check_availability on the ones you intend to present, then show each with its links.");
    },
  },

  {
    name: "get_series_volumes",
    write: false,
    description: "Every volume of a series from Audible's catalogue, in order. Needs the series ASIN from a search_catalog result.",
    inputSchema: {
      type: "object", required: ["series_asin"],
      properties: { series_asin: { type: "string" } },
    },
    async handler(scope, args) {
      const out = await series(scope, args.series_asin);
      return isEbook(scope) ? { ...out, volumes: (out.volumes ?? []).map((v) => own(scope, v)) } : out;
    },
  },

  {
    name: "check_availability",
    write: false,
    description:
      "Whether the listener's library lends these audiobooks on Libby, and how long the wait is. Checks every library card they " +
      "have saved and answers with the best one. Call this on every book you are about to recommend. If no library code is set it returns needs:'library_key' — ask the listener which library they " +
      "borrow from, call set_libby_key, and try again. Anything with a wait: ask whether they placed a hold, and record it with set_hold.",
    inputSchema: {
      type: "object", required: ["books"],
      properties: {
        books: {
          type: "array", maxItems: MAX_AVAILABILITY_BATCH,
          items: {
            type: "object", required: ["title"],
            properties: {
              title: { type: "string" }, author: { type: "string" },
              book_id: { type: "string", description: "If this book is already in the library, pass its id to cache the result." },
            },
          },
        },
        library_key: { type: "string", description: "Check one specific library without saving it as the default." },
      },
    },
    async handler(scope, args) {
      const settings = await scope.getSettings();
      const saved = cardsFromPrefs(settings?.settings ?? {});
      const oneOff = String(args.library_key ?? "").trim().toLowerCase();
      const cards = oneOff ? [cardFor(saved, oneOff) ?? { key: oneOff }] : saved;
      const several = cards.length > 1;
      // The cache holds the best answer across the reader's cards. A one-off
      // look at some other library, or at one card of several, isn't that.
      const cacheable = !oneOff || (saved.length === 1 && saved[0].key === oneOff);
      const tag = await scope.getAffiliateTag();

      if (!cards.length) {
        return {
          needs: "library_key",
          next_step:
            isEbook(scope)
              ? "Ask the reader which library they borrow from, then call set_libby_key with its Libby code " +
                "(the slug in their libbyapp.com URL, e.g. 'lapl') and call this again. If they don't use Libby, " +
                "present the Kindle links on their own."
              : "Ask the listener which library they borrow from, then call set_libby_key with its Libby code " +
                "(the slug in their libbyapp.com URL, e.g. 'lapl') and call this again. If they don't use Libby, " +
                "present the Audible links on their own.",
          results: (args.books ?? []).map((b) => ({
            title: b.title, author: b.author ?? null,
            ...storeLinks(scope, b, tag), libby_url: libbyUrl(scope, b, null),
          })),
        };
      }

      const books = (args.books ?? []).slice(0, MAX_AVAILABILITY_BATCH);
      // Sequentially, 20 OverDrive round trips would blow the function's 30s
      // budget. Three books at a time, each asking its cards together, is what
      // the daily alerts run does too.
      const results = new Array(books.length);
      let anyWait = false;
      let anyFailed = false;
      let cursor = 0;
      const worker = async () => {
        while (cursor < books.length) {
          const i = cursor++;
          const b = books[i];
          // Best-effort per card; a dead upstream shouldn't fail the batch.
          const answers = await Promise.all(cards.map((card) =>
            libbyAvailability(card.key, b.title, b.author, cfgOf(scope).kind).then((avail) => ({ card, avail }), () => ({ card, avail: null }))));
          const best = bestAvailability(answers);
          const perCard = several
            ? { at_each_library: answers.map((a) => ({ library: cardLabel(a.card), library_key: a.card.key, ...cardAnswer(a.avail) })) }
            : {};
          if (answers.some((a) => !a.avail)) anyFailed = true;
          if (!best) {
            // No library answered. That is not "doesn't have it", so it is
            // neither reported nor cached as that.
            results[i] = {
              title: b.title, author: b.author ?? null,
              library_owns: null, available: null, libby_state: null, check_failed: true,
              ...storeLinks(scope, b, tag), libby_url: libbyUrl(scope, b, cards[0].key), ...perCard,
            };
            continue;
          }
          const { avail } = best;
          const state = toLibbyState(avail);
          if (state.libby_state === "wait") anyWait = true;
          results[i] = {
            title: b.title, author: b.author ?? null,
            // With several cards: the one these numbers and the link are for.
            ...(several ? { library: cardLabel(best.card), library_key: best.card.key } : {}),
            // Whether the public library has a copy to lend — NOT whether it is
            // on the listener's shelf (that is search_catalog's in_library).
            library_owns: !!avail?.owned, available: !!avail?.available,
            wait_days: avail?.waitDays ?? null, holds: avail?.holds ?? 0, copies: avail?.copies ?? 0,
            libby_state: state.libby_state,
            ...storeLinks(scope, b, tag),
            libby_url: libbyUrl(scope, b, best.card.key),
            ...perCard,
          };
          // Warm the same 24h cache the app's background refresh writes, so the
          // UI shows what the assistant just looked up.
          if (b.book_id && scope.canWrite && cacheable) {
            await scope.patchBook(b.book_id, { ...state, libby_card: best.card.key, libby_checked_at: new Date().toISOString() })
              .catch(() => {});
          }
        }
      };
      await Promise.all([worker(), worker(), worker()]);
      return ok({ ...(several ? severalCards(cards) : { library_key: cards[0].key }), results }, (anyWait
        ? "Present each with its links and wait. For anything with a wait, ask whether they placed a hold — if they did, call set_hold (adding the book first if it isn't in the library)."
        : `Present each with its ${isEbook(scope) ? "Kindle" : "Audible"} and Libby links.`)
        + (several ? " Say which library each answer is for; pass that library_key to set_hold." : "")
        + (anyFailed ? " Some checks failed: say that availability is unknown there, not that the library doesn't have it." : ""));
    },
  },

  {
    name: "add_books",
    write: true,
    description: "Add books to the library. Only when the listener asks for something to be added — recommendations stay in the conversation until they say so. Set enrich to fill missing narrator/runtime/cover/year from Audible.",
    inputSchema: {
      type: "object", required: ["books"],
      properties: {
        books: {
          type: "array", minItems: 1, maxItems: MAX_BULK,
          items: { type: "object", required: ["title"], properties: { ...BOOK_PROPS, series_id: { type: "string", description: "Attach as a volume of this series header." } } },
        },
        enrich: { type: "boolean", description: "Look each one up in Audible and fill missing metadata. Default false." },
        today: { type: "string", description: "The listener's local date, YYYY-MM-DD. Status changes auto-set listening dates from it; defaults to UTC." },
      },
    },
    async handler(scope, args) {
      scope.assertWritable();
      const todayStr = resolveToday(args);
      const rows = [];
      for (const b of args.books.slice(0, MAX_BULK)) {
        rows.push(await shapeBook(scope, b, { seriesId: b.series_id, todayStr, enrich: args.enrich }));
      }
      const created = await scope.insertBooks(rows);
      return { created: created.length, books: created.map(summarise) };
    },
  },

  {
    name: "update_books",
    write: true,
    description: "Change books already in the library — status, rating, loved, tags, notes, progress, dates, queue position. Status changes auto-set listening dates.",
    inputSchema: {
      type: "object", required: ["updates"],
      properties: {
        updates: {
          type: "array", minItems: 1, maxItems: MAX_BULK,
          items: {
            type: "object", required: ["book_id", "patch"],
            properties: { book_id: { type: "string" }, patch: { type: "object", properties: BOOK_PROPS } },
          },
        },
        today: { type: "string", description: "The listener's local date, YYYY-MM-DD." },
      },
    },
    async handler(scope, args) {
      scope.assertWritable();
      const todayStr = resolveToday(args);
      const updated = [];
      for (const u of args.updates.slice(0, MAX_BULK)) {
        const prev = await scope.getBook(u.book_id);
        const patch = cleanBook(withStatusEffects(u.patch ?? {}, prev, todayStr), scope);
        updated.push(await scope.patchBook(u.book_id, patch));
      }
      return { updated: updated.length, books: updated.map(summarise) };
    },
  },

  {
    name: "delete_book",
    write: true,
    description: "Remove a book from the library. Deleting a series header also removes its volumes — say how many when you report back.",
    inputSchema: {
      type: "object", required: ["book_id"], properties: { book_id: { type: "string" } },
    },
    async handler(scope, args) {
      scope.assertWritable();
      const book = await scope.getBook(args.book_id);
      const volumes = book.is_series
        ? (await loadAllBooks(scope, { order: "series_position" })).filter((b) => b.parent_id === book.id).length
        : 0;
      await scope.deleteBook(book.id);
      return { deleted: book.title, volumes_also_deleted: volumes };
    },
  },

  {
    name: "create_series",
    write: true,
    description: "Create a series header with its volumes. The header carries no rating or status of its own — both are derived from the volumes.",
    inputSchema: {
      type: "object", required: ["title"],
      properties: {
        title: { type: "string" }, author: { type: "string" },
        genre: { type: "string" }, subgenre: { type: "string" },
        cover_url: { type: "string" }, loved: { type: "boolean" },
        tags: { type: "array", items: { type: "string" } },
        volumes: { type: "array", maxItems: MAX_BULK, items: { type: "object", required: ["title"], properties: BOOK_PROPS } },
        today: { type: "string" },
      },
    },
    async handler(scope, args) {
      scope.assertWritable();
      const todayStr = resolveToday(args);
      // Shape every volume before writing anything, so a bad volume fails the
      // call with nothing saved.
      const shapedVolumes = [];
      for (const [i, v] of (args.volumes ?? []).slice(0, MAX_BULK).entries()) {
        const shaped = await shapeBook(scope, v, { todayStr });
        shapedVolumes.push({ ...shaped, is_series: false, series_position: shaped.series_position ?? i + 1 });
      }
      const [header] = await scope.insertBooks([
        cleanBook({
          title: args.title, author: args.author, genre: args.genre, subgenre: args.subgenre,
          cover_url: args.cover_url, loved: args.loved, tags: args.tags, is_series: true,
        }, scope),
      ]);
      let volumes = [];
      if (shapedVolumes.length) {
        try {
          volumes = await scope.insertBooks(shapedVolumes.map((r) => ({ ...r, parent_id: header.id })));
        } catch (e) {
          // The volumes went in as one insert, so none were saved: take the
          // header back out rather than leave an empty series behind.
          await scope.deleteBook(header.id).catch(() => {});
          throw e;
        }
      }
      return { series: summarise(header), volumes: volumes.map(summarise) };
    },
  },

  {
    name: "add_series_volumes",
    write: true,
    description:
      "Add volumes to an existing series. With fetch_missing, looks the series up in Audible and adds whatever volumes the library " +
      "doesn't have yet, as 'want to listen'. A volume already in the library as a standalone book is moved into the series instead " +
      "(its status and rating kept); one that belongs to another series is left there and listed in in_other_series.",
    inputSchema: {
      type: "object", required: ["series_id"],
      properties: {
        series_id: { type: "string" },
        volumes: { type: "array", maxItems: MAX_BULK, items: { type: "object", required: ["title"], properties: BOOK_PROPS } },
        series_asin: { type: "string" },
        fetch_missing: { type: "boolean" },
        today: { type: "string" },
      },
    },
    async handler(scope, args) {
      scope.assertWritable();
      const todayStr = resolveToday(args);
      const header = await scope.getBook(args.series_id);
      if (!header.is_series) throw new McpScopeError("That book is not a series header");
      const library = await loadAllBooks(scope, { order: "series_position" });
      const existing = library.filter((b) => b.parent_id === header.id);

      let incoming = args.volumes ?? [];
      let skipped = 0;
      const moved = [];
      const inOtherSeries = [];
      if (args.fetch_missing) {
        let asin = args.series_asin;
        if (!asin) {
          const { results } = await search(scope, `${header.title} ${header.author ?? ""}`.trim(), 5);
          asin = results?.find((r) => r.series?.asin)?.series?.asin;
        }
        if (!asin) throw new McpScopeError("Couldn't find that series in the catalogue — pass series_asin from a search_catalog result");
        const { volumes } = await series(scope, asin);

        // "Doesn't have yet" means anywhere in the library, not just in this
        // series. A copy already here is skipped; a standalone copy is moved
        // into the series (status, rating and dates untouched); a copy that is
        // a volume of some other series stays put and is reported, since moving
        // it would take it out of that series.
        const headersById = new Map(library.filter((b) => b.is_series).map((b) => [b.id, b]));
        const taken = new Set();
        const fresh = [];
        for (const v of volumes ?? []) {
          const copy = library.find((b) => !b.is_series && !taken.has(b.id) && sameVolume(b, v));
          if (!copy) { fresh.push(v); continue; }
          taken.add(copy.id);
          if (copy.parent_id === header.id) skipped++;
          else if (copy.parent_id) inOtherSeries.push({ title: copy.title, book_id: copy.id, series: headersById.get(copy.parent_id)?.title ?? null });
          else {
            const patched = await scope.patchBook(copy.id, { parent_id: header.id, series_position: v.position ?? copy.series_position ?? null });
            moved.push(summarise(patched));
          }
        }
        incoming = fresh.map((v) => copyFields(cfgOf(scope), "seriesCopy", v, {
          description: trimDescription(v.description), series_position: v.position,
          genre: header.genre, subgenre: header.subgenre,
          goodreads_rating: v.public_rating?.average ?? null,
          // Ebook volumes stamp no source and carry no ASIN (R4-02).
          ...(isEbook(scope) ? { status: "wanttoread", asin: null } : { status: "wanttoread", source: "audible" }),
        }));
      }

      const report = { skipped, moved, in_other_series: inOtherSeries };
      if (!incoming.length) {
        return { added: 0, ...report, volumes: [], note: "Nothing new to add — the library already has every volume." };
      }
      const rows = [];
      for (const [i, v] of incoming.slice(0, MAX_BULK).entries()) {
        const shaped = await shapeBook(scope, v, { todayStr });
        rows.push({ ...shaped, parent_id: header.id, is_series: false, series_position: shaped.series_position ?? existing.length + i + 1 });
      }
      const added = await scope.insertBooks(rows);
      return { added: added.length, ...report, volumes: added.map(summarise) };
    },
  },

  {
    name: "set_up_next",
    write: true,
    description: "Set, extend or clear the Up Next queue. 'replace' makes the given order the whole queue; 'append' adds to the end; 'remove' takes these off it.",
    inputSchema: {
      type: "object", required: ["book_ids"],
      properties: {
        book_ids: { type: "array", items: { type: "string" }, maxItems: MAX_BULK },
        mode: { type: "string", enum: ["replace", "append", "remove"], description: "Default 'replace'." },
      },
    },
    async handler(scope, args) {
      scope.assertWritable();
      const mode = args.mode ?? "replace";
      const ids = args.book_ids.slice(0, MAX_BULK).map((id) => assertUuid(id, "book id"));
      for (const id of ids) await scope.getBook(id); // ownership before any write

      const current = (await scope.selectBooks("queue_position=not.is.null", { order: "queue_position" }));
      if (mode === "remove") {
        for (const id of ids) await scope.patchBook(id, { queue_position: null });
      } else if (mode === "replace") {
        for (const b of current) if (!ids.includes(b.id)) await scope.patchBook(b.id, { queue_position: null });
        for (const [i, id] of ids.entries()) await scope.patchBook(id, { queue_position: i + 1 });
      } else {
        let n = current.length ? Math.max(...current.map((b) => b.queue_position ?? 0)) : 0;
        for (const id of ids) if (!current.some((b) => b.id === id)) await scope.patchBook(id, { queue_position: ++n });
      }
      // PostgREST has no transactions, so return the real resulting order
      // rather than the order we intended — a partial run stays visible.
      const queue = await scope.selectBooks("queue_position=not.is.null", { order: "queue_position" });
      return { queue: queue.map(summarise) };
    },
  },

  {
    name: "set_hold",
    write: true,
    description:
      "Record that the listener placed a Libby hold, so it shows on their Holds tab and counts down. Call this whenever they say " +
      "they placed or joined a hold. Pass weeks: null to clear one. If the book isn't in the library yet, add it first.",
    inputSchema: {
      type: "object", required: ["book_id"],
      properties: {
        book_id: { type: "string" },
        weeks: { type: ["integer", "null"], minimum: 1, maximum: 104, description: "The wait Libby quoted, in weeks. null clears the hold." },
        hold_date: { type: "string", description: "When it was placed, YYYY-MM-DD. Defaults to today." },
        library_key: { type: "string", description: "Which of their library cards the hold is on, by its Libby code. Only needed when they have several cards." },
        today: { type: "string" },
      },
    },
    async handler(scope, args) {
      scope.assertWritable();
      const book = await scope.getBook(args.book_id);
      if (args.weeks == null) {
        // hold_weeks and hold_date move together — the books_hold_pair check
        // rejects one without the other.
        const cleared = await scope.patchBook(book.id, { hold_weeks: null, hold_date: null, hold_card: null });
        return { cleared: true, book: summarise(cleared) };
      }
      const cards = cardsFromPrefs((await scope.getSettings())?.settings ?? {});
      const named = String(args.library_key ?? "").trim().toLowerCase();
      if (named && !cardFor(cards, named)) {
        throw new McpScopeError(`"${named}" isn't one of their saved library cards${cards.length ? ` (${cards.map((c) => c.key).join(", ")})` : ""}. Nothing was saved.`);
      }
      const patch = { hold_weeks: args.weeks, hold_date: args.hold_date || resolveToday(args), ...(named ? { hold_card: named } : {}) };
      // Mirrors saveHold in App.jsx: you don't place a hold on something you
      // haven't decided on, so a suggestion becomes a want.
      if (book.status === "recommended") patch.status = "wanttoread";
      const updated = await scope.patchBook(book.id, patch);
      const out = { book: summarise(updated), weeks_left: holdWeeksLeft(updated) };
      if (cards.length < 2) return out;
      const on = cardFor(cards, updated.hold_card);
      return on
        ? { ...out, library: cardLabel(on), library_key: on.key }
        : ok({ ...out, ...severalCards(cards) }, "The hold is saved, but not which card it is on, so it counts against the first one. Ask which library it's at, then call set_hold again with library_key.");
    },
  },

  {
    name: "mark_borrowed",
    write: true,
    description:
      "The listener's Libby hold came through and they have the book. Clears the hold, marks it as being listened to now, " +
      "and takes it out of Up Next — it is no longer something to get to. Reach for this whenever they " +
      "say a hold arrived, that a book is ready, or that they just borrowed something.",
    inputSchema: {
      type: "object", required: ["book_id"],
      properties: {
        book_id: { type: "string" },
        today: { type: "string", description: "The listener's local date, YYYY-MM-DD." },
      },
    },
    async handler(scope, args) {
      scope.assertWritable();
      const book = await scope.getBook(args.book_id);

      // The queue slot goes, the way it does when a book is started by hand: a
      // borrowed book is no longer something to get to, it is the thing being
      // listened to, and the app's drawer lists it above the queue rather than
      // in it. A kept slot would also outlive the book — nothing clears
      // queue_position on finishing, so it would resurface at the head of the
      // queue as a read book.
      const updated = await scope.patchBook(book.id, {
        hold_weeks: null,
        hold_date: null,
        hold_card: null,
        status: "reading",
        date_started: book.date_started || resolveToday(args),
        queue_position: null,
      });
      const queue = await scope.selectBooks("queue_position=not.is.null", { order: "queue_position" });
      return ok(
        { book: summarise(updated), hold_cleared: true, queue: queue.map(summarise) },
        isEbook(scope) ? "The hold is cleared and it's marked as being read." : "The hold is cleared and it's marked as being listened to."
      );
    },
  },

  {
    name: "log_reread",
    write: true,
    description: "Record that the listener went through a book again. Increments their re-listen count (which is what the stats and listening hours use) and, if you give dates, files a dated entry too.",
    inputSchema: {
      type: "object", required: ["book_id"],
      properties: {
        book_id: { type: "string" },
        date_started: { type: "string", description: "YYYY-MM-DD" },
        date_finished: { type: "string", description: "YYYY-MM-DD" },
      },
    },
    async handler(scope, args) {
      scope.assertWritable();
      const book = await scope.getBook(args.book_id);
      const updated = await scope.patchBook(book.id, { reread_count: (book.reread_count ?? 0) + 1 });
      let logged = false;
      if (args.date_started || args.date_finished) {
        await scope.insertRead(book.id, {
          date_started: args.date_started ?? null,
          date_finished: args.date_finished ?? null,
        });
        logged = true;
      }
      return {
        book: summarise(updated), reread_count: updated.reread_count, dated_entry_logged: logged,
        ...(isEbook(scope)
          ? {
            pages_read: effortWithRereads(updated, null, EBOOK),
            ...(updated.status !== "read" && {
              note: `pages_read counts finished books only. This one is '${updated.status}', so it shows 0 until it is marked finished.`,
            }),
          }
          : {
            listened_minutes: effortWithRereads(updated),
            ...(updated.status !== "read" && {
              note: `listened_minutes counts finished books only. This one is '${updated.status}', so it shows 0 until it is marked finished.`,
            }),
          }),
      };
    },
  },

  {
    name: "update_library",
    write: true,
    description: "Rename this library, or change its age group. The age group decides what is appropriate to recommend, so confirm before changing it.",
    inputSchema: {
      type: "object",
      properties: {
        name: { type: "string" },
        age_group: { type: "string", enum: ["adult", "teens", "children"] },
      },
    },
    async handler(scope, args) {
      scope.assertWritable();
      const patch = {};
      if (args.name) patch.name = args.name;
      if (args.age_group) patch.age_group = args.age_group;
      if (!Object.keys(patch).length) throw new McpScopeError("Give a name or an age_group to change");
      return { library: await scope.patchProfile(patch) };
    },
  },

  {
    name: "set_libby_key",
    write: true,
    description:
      "Save which library the listener borrows from, so availability checks work. The code is the slug in their libbyapp.com " +
      "URL (e.g. 'lapl' for Los Angeles Public Library). Confirm it with them before saving — a wrong code reports every book as " +
      "not stocked, which looks like a real answer. NOTE: this setting is account-wide, not per library.",
    inputSchema: {
      type: "object",
      properties: {
        libby_key: { type: ["string", "null"], description: "The library slug, or null to clear it." },
      },
    },
    async handler(scope, args) {
      scope.assertWritable();
      const key = args.libby_key == null ? null : String(args.libby_key).trim().toLowerCase();
      if (!key) {
        // The saved cards, not this one code, are what gets checked, so
        // clearing has to clear them. One is plainly what was meant; several,
        // with their names and hold limits, are not this tool's to discard.
        const cards = cardsFromPrefs((await scope.getSettings())?.settings ?? {});
        if (cards.length > 1) {
          throw new McpScopeError(`They have ${cards.length} library cards saved (${cards.map(cardLabel).join(", ")}). Nothing was changed. Cards can be removed in the app's Settings.`);
        }
        await scope.mergeSettings(prefsForCards([]));
      } else {
        await scope.mergeSettings({ libby_key: key });
      }
      return ok(
        { libby_key: key || null, scope: "account-wide" },
        key ? "Now call check_availability again." : "Libby lookups are off until a code is set."
      );
    },
  },
];

export const TOOLS_BY_NAME = new Map(TOOLS.map((t) => [t.name, t]));

// ---------------------------------------------------- the ebook tool surface
// The same tools, names and handlers (the handlers read the kind from the
// scope); what differs is what the client reads: descriptions in reading
// vocabulary, "the ebook catalogue", and schemas from the ebook field list
// (page_count; no narrator or duration). Written out rather than produced by
// word substitution, so each one reads as if it had been written for ebooks.
const EBOOK_DESCRIPTIONS = {
  get_taste_profile:
    "Call this FIRST, before answering, whenever the reader asks what to read next, " +
    "asks for a recommendation, asks for something 'like X', or describes a mood they want matched. " +
    "Returns their reading profile as a ready-to-use prompt block: favourite books (loved or rated 5★) and authors, genres, " +
    "what they are reading now, what they abandoned, and every title they already own (never " +
    "recommend those). This server does no inference — reason from this block yourself.",
  get_book: "One book in full, with its series siblings and re-read history. Give book_id, or title for a fuzzy match.",
  get_stats: "Reading statistics: pages, books finished, top authors/genres, rating distribution, how their ratings compare to the crowd, hidden gems, re-reads and DNFs.",
  get_shelves:
    "Books to browse, with no AI choosing them: the next volume of each series they have started, and more by authors they rate well. " +
    "Built from their library and the ebook catalogue's own listings; anything owned or turned down is already left out. Use it when " +
    "they want to browse, ask what's next in their series or what else an author they love has written, or don't want AI picks. For a " +
    "recommendation, call get_taste_profile.",
  search_catalog:
    "Look a book up in the ebook catalogue. Use this to verify that every book you are about to recommend actually exists, " +
    "and to get its real page count, cover and crowd rating. Results carry a Kindle link, a Libby link, and an " +
    "in_library flag so you never pitch something the reader already owns.",
  get_series_volumes: "Every volume of a series from the ebook catalogue, in order. Needs the series id (series.asin) from a search_catalog result.",
  check_availability:
    "Whether the reader's library lends these ebooks on Libby, and how long the wait is. Checks every library card they " +
    "have saved and answers with the best one. Call this on every book you are about to recommend. If no library code is set it returns needs:'library_key' — ask the reader which library they " +
    "borrow from, call set_libby_key, and try again. Anything with a wait: ask whether they placed a hold, and record it with set_hold.",
  add_books: "Add books to the library. Only when the reader asks for something to be added — recommendations stay in the conversation until they say so. Set enrich to fill missing page count/cover/year from the ebook catalogue.",
  update_books: "Change books already in the library — status, rating, loved, tags, notes, progress, dates, queue position. Status changes auto-set reading dates.",
  add_series_volumes:
    "Add volumes to an existing series. With fetch_missing, looks the series up in the ebook catalogue and adds whatever volumes the library " +
    "doesn't have yet, as 'want to read'. A volume already in the library as a standalone book is moved into the series instead " +
    "(its status and rating kept); one that belongs to another series is left there and listed in in_other_series.",
  set_hold:
    "Record that the reader placed a Libby hold, so it shows on their Holds tab and counts down. Call this whenever they say " +
    "they placed or joined a hold. Pass weeks: null to clear one. If the book isn't in the library yet, add it first.",
  mark_borrowed:
    "The reader's Libby hold came through and they have the book. Clears the hold, marks it as being read now, " +
    "and takes it out of Up Next — it is no longer something to get to. Reach for this whenever they " +
    "say a hold arrived, that a book is ready, or that they just borrowed something.",
  log_reread: "Record that the reader went through a book again. Increments their re-read count (which is what the stats and pages read use) and, if you give dates, files a dated entry too.",
  set_libby_key:
    "Save which library the reader borrows from, so availability checks work. The code is the slug in their libbyapp.com " +
    "URL (e.g. 'lapl' for Los Angeles Public Library). Confirm it with them before saving — a wrong code reports every book as " +
    "not stocked, which looks like a real answer. NOTE: this setting is account-wide, not per library.",
};

// Rewrites one tool's input schema for ebooks: the book properties come from
// the ebook field list, and the few audiobook-specific properties change.
function ebookSchema(name, schema) {
  const json = JSON.parse(JSON.stringify(schema));
  // Wherever a set of book properties appears (books[], volumes[],
  // updates[].patch), at any depth.
  const swapProps = (node) => {
    if (!node || typeof node !== "object") return;
    if (node.properties && sameKeys(node.properties, BOOK_PROPS)) node.properties = ebookProps(node.properties);
    for (const v of Object.values(node)) swapProps(v);
  };
  const sameKeys = (a, b) => Object.keys(b).every((k) => k in a);
  // Book properties, keeping anything the tool adds (series_id).
  const ebookProps = (props) => {
    const extra = Object.fromEntries(Object.entries(props).filter(([k]) => !(k in BOOK_PROPS)));
    return { ...JSON.parse(JSON.stringify(EBOOK_PROPS)), ...extra };
  };
  swapProps(json);
  const p = json.properties ?? {};
  if (name === "list_books") {
    delete p.narrator;
    p.search.description = "Free text over title, author and tags.";
    p.sort.enum = p.sort.enum.map((x) => (x === "duration" ? "length" : x));
  }
  if (name === "get_series_volumes") p.series_asin.description = "The series id: series.asin on a search_catalog result.";
  if (name === "add_series_volumes") p.series_asin = { type: "string", description: "The series id: series.asin on a search_catalog result." };
  if (p.enrich) p.enrich.description = "Look each one up in the ebook catalogue and fill missing metadata. Default false.";
  if (p.today?.description) {
    p.today.description = p.today.description
      .replace("The listener's local date", "The reader's local date")
      .replace("auto-set listening dates", "auto-set reading dates");
  }
  return json;
}

const EBOOK_TOOLS = TOOLS.map((t) => ({
  ...t,
  description: EBOOK_DESCRIPTIONS[t.name] ?? t.description,
  inputSchema: ebookSchema(t.name, t.inputSchema),
}));

const EBOOK_SERVER_INSTRUCTIONS = [
  "This server is one person's ebook library. It stores data and looks books up; it performs no AI inference of its own.",
  "",
  "FIRST USE IN A CONVERSATION: before doing anything else, introduce yourself with the text below,",
  "then carry on with what they asked. Say it ONCE per conversation and never repeat it — a second",
  "telling reads as though you have forgotten the first. Keep the meaning; the wording can flex to fit",
  "the moment.",
  "---",
  "Work with your ebook library directly in this chat, so you don't have to click around the app.",
  "",
  "I know your taste. Ask me what you should read next and I'll read your actual shelf — your",
  "five-star books, the authors you keep coming back to, what you abandoned and why — and recommend",
  "from that. I'll never suggest something you already own.",
  "",
  "I update your shelf as we talk. Tell me \"finished Project Hail Mary, five stars,\" or \"add the rest",
  "of that series,\" or \"put that one on hold, six weeks\" — and it all lands in the app.",
  "---",
  "",
  "When they ask what to read next, or for a recommendation, or for something like a book they loved:",
  "call get_taste_profile FIRST, reason from the block it returns yourself, verify every pick with search_catalog,",
  "then call check_availability and present each pick with its Kindle and Libby links.",
  "Honour the AUDIENCE RULE that get_taste_profile returns — some of these libraries belong to children.",
  "Never recommend a book already on the owned list.",
  "",
  "Do not write recommendations into the library. Add a book only when the reader asks you to.",
  "If they say they placed a Libby hold, record it with set_hold so it counts down on their Holds tab.",
].join("\n");

// The one string every client reads before it decides which tools to use, so it
// carries the design intent rather than a feature list.
export const SERVER_INSTRUCTIONS = [
  "This server is one person's audiobook library. It stores data and looks books up; it performs no AI inference of its own.",
  "",
  "FIRST USE IN A CONVERSATION: before doing anything else, introduce yourself with the text below,",
  "then carry on with what they asked. Say it ONCE per conversation and never repeat it — a second",
  "telling reads as though you have forgotten the first. Keep the meaning; the wording can flex to fit",
  "the moment.",
  "---",
  "Work with your audiobook library directly in this chat, so you don't have to click around the app.",
  "",
  "I know your taste. Ask me what you should listen to next and I'll read your actual shelf — your",
  "five-star books, the narrators you keep coming back to, what you abandoned and why — and recommend",
  "from that. I'll never suggest something you already own.",
  "",
  "I update your shelf as we talk. Tell me \"finished Project Hail Mary, five stars,\" or \"add the rest",
  "of that series,\" or \"put that one on hold, six weeks\" — and it all lands in the app.",
  "---",
  "",
  "When they ask what to listen to next, or for a recommendation, or for something like a book they loved:",
  "call get_taste_profile FIRST, reason from the block it returns yourself, verify every pick with search_catalog,",
  "then call check_availability and present each pick with its Audible and Libby links.",
  "Honour the AUDIENCE RULE that get_taste_profile returns — some of these libraries belong to children.",
  "Never recommend a book already on the owned list.",
  "",
  "Do not write recommendations into the library. Add a book only when the listener asks you to.",
  "If they say they placed a Libby hold, record it with set_hold so it counts down on their Holds tab.",
].join("\n");

// An MCP prompt is the deterministic version of the workflow above: the
// listener invokes it directly, so it does not depend on the model choosing to
// call get_taste_profile first.
export const PROMPTS = [
  {
    name: "recommend_from_my_library",
    description: "Ask for an audiobook recommendation grounded in this library's taste profile.",
    arguments: [
      { name: "mood", description: "What they're in the mood for. Optional.", required: false },
      { name: "count", description: "How many suggestions. Defaults to 5.", required: false },
    ],
    async build(scope, args = {}) {
      const [profile, rows, blockedNarrators, rejected] = await Promise.all([
        scope.getProfile(), loadAllBooks(scope), scope.listBlockedNarrators(), scope.listTurnedDown(),
      ]);
      const block = renderTasteBlock(buildTasteProfile(profile, rows, { blockedNarrators, rejected }));
      const count = Number(args.count) > 0 ? Number(args.count) : 5;
      const mood = args.mood ? ` They're in the mood for: ${args.mood}.` : "";
      return {
        description: `Audiobook recommendations for ${profile.name}`,
        messages: [{
          role: "user",
          content: {
            type: "text",
            text: `${block}\n\n---\n\nUsing the profile above, suggest ${count} audiobooks I'd love.${mood} ` +
              `Ground each one in a specific book or author I already love and say which. Verify each with search_catalog, ` +
              `check availability with check_availability, and give me the Audible and Libby links.`,
          },
        }],
      };
    },
  },
];

const EBOOK_PROMPTS = [
  {
    name: "recommend_from_my_library",
    description: "Ask for an ebook recommendation grounded in this library's taste profile.",
    arguments: PROMPTS[0].arguments,
    async build(scope, args = {}) {
      const [profile, rows, rejected] = await Promise.all([scope.getProfile(), loadAllBooks(scope), scope.listTurnedDown()]);
      const block = renderTasteBlock(buildTasteProfile(profile, rows, { config: EBOOK, rejected }), EBOOK);
      const count = Number(args.count) > 0 ? Number(args.count) : 5;
      const mood = args.mood ? ` They're in the mood for: ${args.mood}.` : "";
      return {
        description: `Ebook recommendations for ${profile.name}`,
        messages: [{
          role: "user",
          content: {
            type: "text",
            text: `${block}\n\n---\n\nUsing the profile above, suggest ${count} ebooks I'd love.${mood} ` +
              `Ground each one in a specific book or author I already love and say which. Verify each with search_catalog, ` +
              `check availability with check_availability, and give me the Kindle and Libby links.`,
          },
        }],
      };
    },
  },
];

// What the server shows a client, per kind (R7-02). The audiobook surface is
// the constants above, unchanged.
const EBOOK_TOOLS_BY_NAME = new Map(EBOOK_TOOLS.map((t) => [t.name, t]));
export function mcpSurface(config = BOOK_CONFIG) {
  return config.kind === "ebook"
    ? { tools: EBOOK_TOOLS, toolsByName: EBOOK_TOOLS_BY_NAME, prompts: EBOOK_PROMPTS, instructions: EBOOK_SERVER_INSTRUCTIONS }
    : { tools: TOOLS, toolsByName: TOOLS_BY_NAME, prompts: PROMPTS, instructions: SERVER_INSTRUCTIONS };
}
