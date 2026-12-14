// The audiobook kind: AudioLib's contents. Data only and Node-safe (the MCP
// server and the AI prompts read it). Every sentence here is AudioLib's text as
// it was before the kind config existed; R0's prompt and URL snapshots and the
// invariance job hold it to that. (Plan Part D, R2)
import strings from "./audiobook.strings.js";
import { fmtDuration } from "./format.js";

export default {
  kind: "audiobook",
  strings,

  // This kind's own book fields, beyond src/kinds/sharedFields.js (same
  // shape; see that file). (R3-01)
  fields: [
    // The secondary creator (R3-04): shown on cards, searched, tallied in
    // Stats and edited in the form. A kind without one shows none of that.
    { key: "narrator", type: "text", label: "Narrator", role: "secondaryCreator",
      in: { mappable: 10, export: 3, fill: 4, summary: 4, form: { at: 3, empty: "" }, mcp: { at: 3, schema: { type: "string" } },
        importEnrich: { at: 1, orNull: true }, refresh: 1, catalogMcp: 2, seriesCopy: 3, shareCopy: 3 } },
    // The length column (R3-03; config.effort reads it).
    { key: "duration_minutes", type: "integer", label: "Duration",
      in: { mappable: 11, export: 10, fill: 5, summary: 13, form: { at: 11, empty: null }, mcp: { at: 18, schema: { type: "integer", minimum: 1 } },
        importEnrich: 2, refresh: 2, catalogMcp: 4, seriesCopy: 5, shareCopy: 7 } },
  ],

  // How long a book is (plan R3-03): minutes, shown as hours. Everything that
  // shows, sorts, buckets or totals length reads this, never the column.
  effort: {
    column: "duration_minutes",
    of: (book) => book.duration_minutes,
    // The list view's length column (the same as short for audiobooks).
    listShort: (book) => fmtDuration(book.duration_minutes),
    // "10h 5m" on cards, list rows, the series panel and Up Next; null if unknown.
    short: (book) => fmtDuration(book.duration_minutes),
    // "10h" beside a catalogue volume in the add form.
    rough: (book) => (book.duration_minutes ? `${Math.round(book.duration_minutes / 60)}h` : null),
    // A sum of minutes as the number shown in goals and stat cards (hours).
    total: (sum) => Math.round(sum / 60),
    // The big number on a stat card, and the same with its unit ("… total").
    totalValue: (sum) => `${Math.round(sum / 60)}h`,
    totalShort: (sum) => `${Math.round(sum / 60)}h`,
    goalPlaceholder: "e.g. 200",
    goalType: "hours",
    unit: "hours",
    // The "Length" sort's section heading.
    bucket(book) {
      if (book.is_series) return "Length: series";
      const m = book.duration_minutes;
      if (!m) return "Length: unknown";
      const h = Math.floor(m / 60);
      if (h < 5) return "Length: under 5h";
      if (h < 10) return "Length: 5–10h";
      if (h < 15) return "Length: 10–15h";
      if (h < 20) return "Length: 15–20h";
      return "Length: 20h+";
    },
  },

  // Crowd-rating thresholds (plan R3-05). Absolute ones are compared with a
  // crowd rating, so they depend on the catalogue's scale; relative ones are
  // compared with a difference between your rating and the crowd's, so they
  // don't.
  crowd: {
    absolute: {
      lukewarm: 3.8,   // a wanted book below this gets the "lukewarm" note
      pick: 4,         // the crowd-pick nudge's minimum
      filter: 4.5,     // the Crowd filter ("Crowd 4.5+")
    },
    relative: {
      agree: 0.5,      // within this of the crowd counts as agreeing
      gem: 1,          // this far above the crowd is a hidden gem
      contrarian: 0.5, // an author you rate this far off, on average
      flat: 0.3,       // a series whose crowd ratings vary less than this holds steady
    },
  },

  links: {
    // The store link (Audible search, with the affiliate tag). R2-05.
    storeName: "Audible",
    store(book, affiliateTag = null) {
      const q = encodeURIComponent(`${book.title} ${book.author ?? ""}`.trim()).replace(/%20/g, "+");
      const url = `https://www.audible.com/search?keywords=${q}`;
      return affiliateTag ? `${url}&tag=${affiliateTag}` : url;
    },
  },

  libby: {
    // The Libby search path segment that limits results to this format. R2-05.
    searchSegment: "audiobooks",
    // Libby's JSON timeline marks each loan's format in cover.format; an import
    // keeps this kind's and skips the rest (R4-03; confirmed by F-13).
    timelineFormat: "audiobook",
    // Libby's CSV says nothing about format, so a kind that can't tell its own
    // loans from the others' sends CSV imports through the preview (R4-03).
    csvNeedsReview: false,
  },

  // The catalogue (R4). `source` is what the metadata API reports for this
  // kind's results; Refresh metadata and import enrichment pace their lookups
  // to stay inside its rate limits (refresh: today's 180 ms; imports: none).
  metadata: {
    source: "audible",
    refreshPaceMs: 180,
    importPaceMs: 0,
    refreshExtra: [],
  },

  // Import formats this kind refuses, with the message shown (R4-03, D-11).
  // The landing page mockup's cover art by title; empty keeps the Audible
  // covers Landing.jsx was built with.
  landingCovers: {},

  // How a catalogue series volume is identified in lists: the catalogue's ASIN.
  series: { volumeKey: "asin" },

  // Per-brand preference names (D-06, D-15). user_settings keys, except
  // storePromoDay, which is a localStorage key.
  prefs: {
    storeSubscriber: "audible_subscriber",
    storePromoDay: "audible_promo_day",
    mcpPromoDismissedAt: "mcp_promo_dismissed_at",
  },

  import: {
    refuseFormats: [],
    refuseMessage: null,
    // The store guide's documentation link (ImportGuides).
    storeGuideUrl: "https://joonaspaakko.gitbook.io/audible-library-extractor/gallery/csv-export",
    // AudioLib reads the first 10,000 characters of a paste without comment.
    pasteLimitNote: null,
  },

  // Every AI prompt sentence (R2-03). ai.js and the MCP server assemble them.
  prompts: {
    audience: {
      adult:
        "IMPORTANT: Recommend adult fiction audiobooks only. Interpret all queries in the context of adult literature — never recommend children's books, picture books, or middle-grade fiction unless explicitly requested.",
      children:
        "AUDIENCE: This library belongs to a child. Only recommend age-appropriate audiobooks for children. Exclude all teen, adult, or mature content — no violence, horror, romance, or adult themes of any kind.",
      teens:
        "AUDIENCE: This library belongs to a teenager. Only recommend Young Adult (YA) audiobooks. Age-appropriate fantasy, sci-fi, adventure, and coming-of-age are welcome. Exclude explicit sexual content, extreme gore, and adult-only themes.",
    },

    // owned: titles already on the shelf (never recommend them); picks: how
    // many to give when the request doesn't say.
    recommenderSystem({ profileName, audience, loved, lovedAuthors, lovedGenres, reading, owned = [], picks }) {
      return `You are an audiobook recommendation engine for ${profileName}. They listen exclusively on Audible.

${audience}

LOVED BOOKS: ${loved || "not yet established"}
LOVED AUTHORS: ${lovedAuthors.join(", ") || "not yet established"}
ENJOYED GENRES: ${lovedGenres.join(", ") || "not yet established — default to adult fiction"}
READING NOW: ${reading || "nothing"}
${owned.length ? `\nALREADY OWNED — never recommend any of these: ${owned.join(" · ")}\n` : ""}
Only recommend real, well-known audiobooks you are confident exist. Give ${picks} recommendations unless the request asks for a different number.

Return JSON only, no markdown:
{"headline":"one short, punchy, enthusiastic sentence reacting to what they asked for — make them excited to scroll; no emoji","recommendations":[{"title":"","author":"","year":"","why":"one direct line","similarity":"most like: [title]","genre":"Science Fiction","subgenre":""}],"note":""}`;
    },

    autoRecommendQuery({ isEmpty, recGenres, lovedAuthors, excludeTitles }) {
      return isEmpty
    ? `This library is brand new and completely empty — assume NOTHING about taste. Recommend one broadly beloved, very highly rated audiobook. Be a little random and surprising in your pick rather than defaulting to the single most famous option.${recGenres.length ? ` It must be from a COMPLETELY different genre than: ${recGenres.join(", ")}.` : ""} Do not suggest: ${excludeTitles.join(", ") || "none"}.`
    : `Find me an audiobook ${lovedAuthors.length ? `similar to books by these loved authors: ${lovedAuthors.join(", ")}` : "that is highly rated and popular"}. Already in my library — do not suggest these: ${excludeTitles.join(", ") || "none"}. Return one well-known match.`;
    },

    identifyBookSystem(profileName) {
      return `Identify the most likely audiobook from the user's description. ${profileName} listens on Audible. Return JSON only, no markdown:
{"title":"","author":"","genre":"","subgenre":"","series":false,"seriesName":""}
genre: one of Science Fiction, Fantasy, Horror, Thriller, Mystery, Romance, Historical Fiction, Literary Fiction, Nonfiction, Memoir, Biography, Young Adult, Children, Other.
subgenre: short descriptor like "Cyberpunk", "Space Opera", "Grimdark", "High Fantasy", or similar.
series/seriesName: whether the book is part of a series and its name.
If you cannot identify the book, return {"error":"not found"}.`;
    },

    identifyListSystem: `You convert messy pasted text into a structured list of books. The text may have numbering, bullets, emoji, dates, page numbers, half-remembered titles, or commentary mixed in. Extract every book you can identify.

Return JSON only, no markdown:
{"books":[{"title":"","author":null,"status":null}],"note":""}

Rules:
- title: the book's proper title with correct capitalization; fix obvious typos.
- author: the author if stated or if you are confident who wrote that well-known book; otherwise null. Never guess obscure attributions.
- status: ONLY when the text clearly signals it — "read"/"finished" -> "read", "reading"/"currently" -> "reading", "want"/"to read"/"tbr" -> "wanttoread". Otherwise null.
- Skip lines that are clearly not books; if you skip things or are unsure about an entry, say so briefly in note.
- Never invent books that are not in the text.`,

    // fieldText: the kind's mappable fields, from src/kinds/fields.js mappingFieldText.
    mappingSystem(validStatuses, fieldText) {
      return `You map the columns of an unknown book-list CSV onto a fixed set of fields. You are given the header row and a few sample data rows (pipe-separated).

Our fields (map each to the source COLUMN NAME exactly as it appears in the header, or omit if absent):
- ${fieldText}.

Also provide statusMap: translate each distinct raw value in the status column to one of: ${validStatuses.join(", ")}. ("read"=finished, "reading"=in progress, "wanttoread"=to-read/TBR, "dnf"=did not finish, "recommended"=recommended to them).

Return JSON only, no markdown:
{"mapping":{"title":"<col>","author":"<col>"},"statusMap":{"<raw value>":"read"},"note":"anything ambiguous"}

Only include fields you are confident about. Use the exact column names from the header. If there is no status column, omit status and statusMap.`;
    },

    repairSystem(validStatuses) {
      return `You fix malformed book records from a library import. Each item has an index "i", a list of "problems", and the parsed "row". Return corrected rows.

Rules:
- Keep the same "i" for each row so it can be matched back.
- Fix only the flagged problems; preserve good values. Correct obvious title garbling, swap author/title if reversed, drop out-of-range numbers (set null), and convert any date to YYYY-MM-DD.
- status must be one of: ${validStatuses.join(", ")}.
- Never invent books not present in the input.

Return JSON only, no markdown:
{"rows":[{"i":0,"title":"","author":null,"status":null,"date_finished":null,"rating":null,"year":null}]}`;
    },
  },
};
