// The ebook kind: StoryLib's contents (plan R6-02). Same shape as
// audiobook.js; the differences are the deliberate ones in Part B (DIFF-02..13).
import { withTag } from "../lib/commission.js";
import strings from "./ebook.strings.js";

const pages = (n) => `${Number(n).toLocaleString("en-US")} ${Number(n) === 1 ? "page" : "pages"}`;

export default {
  kind: "ebook",
  strings,

  // Ebooks have a page count where audiobooks have a length (D-09), and no
  // secondary creator (D-10).
  fields: [
    { key: "page_count", type: "integer", label: "Pages", mapHint: "number of pages",
      in: { mappable: 10, export: 10, fill: 5, summary: 13, form: { at: 11, empty: null },
        mcp: { at: 18, schema: { type: "integer", minimum: 1 } },
        importEnrich: 2, refresh: 2, catalogMcp: 4, seriesCopy: 5, shareCopy: 7 } },
  ],

  // Length in pages (D-09).
  effort: {
    column: "page_count",
    of: (book) => book.page_count,
    short: (book) => (book.page_count ? pages(book.page_count) : null),
    // The list view's length column: "320 p" (P-23).
    listShort: (book) => (book.page_count ? `${book.page_count} p` : null),
    rough: (book) => (book.page_count ? `${book.page_count} p` : null),
    total: (sum) => sum,
    // The big number on a stat card, and the same with its unit ("… total").
    totalValue: (sum) => Number(sum).toLocaleString("en-US"),
    totalShort: (sum) => pages(sum),
    goalPlaceholder: "e.g. 5000",
    goalType: "pages",
    unit: "pages",
    bucket(book) {
      if (book.is_series) return "Length: series";
      const p = book.page_count;
      if (!p) return "Length: unknown";
      if (p < 200) return "Length: under 200 pages";
      if (p < 400) return "Length: 200–400 pages";
      if (p < 600) return "Length: 400–600 pages";
      return "Length: 600+ pages";
    },
  },

  // Absolute thresholds are compared with the catalogue's crowd ratings.
  // Ebook ratings come mostly from Open Library (D-08 after the rerun), which
  // averages 0.46★ below Audible on the same books (spike 1c), so each is the
  // audiobook value less that, rounded: 3.8 → 3.3, 4 → 3.5, 4.5 → 4.0 (P-113).
  // Relative ones measure your distance from the crowd and are not rescaled.
  crowd: {
    absolute: { lukewarm: 3.3, pick: 3.5, filter: 4 },
    relative: { agree: 0.5, gem: 1, contrarian: 0.5, flat: 0.3 },
  },

  links: {
    // Kindle: an Amazon search limited to the Kindle Store, with the same
    // affiliate tag (D-05).
    storeName: "Kindle",
    store(book, affiliateTag = null) {
      const q = encodeURIComponent(`${book.title} ${book.author ?? ""}`.trim()).replace(/%20/g, "+");
      const url = `https://www.amazon.com/s?k=${q}&i=digital-text`;
      return withTag(url, affiliateTag);
    },
  },

  libby: {
    searchSegment: "books",       // spike item 4: "ebooks" is silently ignored
    timelineFormat: "ebook",      // F-13: cover.format on ebook loans
    csvNeedsReview: true,         // the CSV can't say which loans were ebooks
  },

  // Google Books allows 100 requests a minute and each lookup also asks
  // Audible and Open Library, so lookups are spaced well apart (R4-03).
  metadata: {
    source: "google_books",
    refreshPaceMs: 700,
    importPaceMs: 700,
    // Refresh metadata also fills these, beyond the registry's "refresh" list
    // (P-84: ebooks have an ISBN where audiobooks have an ASIN).
    refreshExtra: ["isbn"],
  },

  // The landing page mockup's cover art, from the ebook catalogue (R6-03),
  // keyed by title.
  landingCovers: {
    "Project Hail Mary": "https://books.google.com/books/content?id=CnSJEQAAQBAJ&printsec=frontcover&img=1&zoom=1&source=gbs_api",
    "It Ends with Us": "https://books.google.com/books/content?id=peTPCgAAQBAJ&printsec=frontcover&img=1&zoom=1&source=gbs_api",
    "Dune": "https://books.google.com/books/content?id=nrRKDwAAQBAJ&printsec=frontcover&img=1&zoom=1&source=gbs_api",
    "The Martian": "https://books.google.com/books/content?id=oGGMDQAAQBAJ&printsec=frontcover&img=1&zoom=1&source=gbs_api",
    "The Way of Kings": "https://books.google.com/books/content?id=d-nv9nnEnVwC&printsec=frontcover&img=1&zoom=1&source=gbs_api",
    "A Game of Thrones": "https://books.google.com/books/content?id=hXNvadj27ekC&printsec=frontcover&img=1&zoom=1&source=gbs_api",
    "Where the Crawdads Sing": "https://books.google.com/books/content?id=ey5lDwAAQBAJ&printsec=frontcover&img=1&zoom=1&source=gbs_api",
    "Wool": "https://books.google.com/books/content?id=xQp-oAEACAAJ&printsec=frontcover&img=1&zoom=1&source=gbs_api",
    "The Hunger Games": "https://books.google.com/books/content?id=Yz8Fnw0PlEQC&printsec=frontcover&img=1&zoom=1&source=gbs_api",
    "Harry Potter and the Sorcerer's Stone": "https://books.google.com/books/content?id=fo4rzdaHDAwC&printsec=frontcover&img=1&zoom=1&source=gbs_api",
    "Dungeon Crawler Carl": "https://books.google.com/books/content?id=506EEQAAQBAJ&printsec=frontcover&img=1&zoom=1&source=gbs_api",
  },

  // How a catalogue series volume is identified in lists: Audible's product id; an ebook volume's asin is null on purpose (R4-02).
  series: { volumeKey: "id" },

  // Per-brand preference names (D-06, D-15). user_settings keys, except
  // storePromoDay, which is a localStorage key.
  prefs: {
    storeSubscriber: "kindle_unlimited_subscriber",
    storePromoDay: "kindle_promo_day",
    mcpPromoDismissedAt: "mcp_promo_dismissed_at_ebook",
  },

  import: {
    // D-11: an Audible export into an ebook library is refused.
    refuseFormats: ["audible", "audible-csv"],
    refuseMessage: "This looks like an Audible library export. StoryLib holds ebooks — import audiobooks into AudioLib at audiolib.io.",
    storeGuideUrl: null,
    // Paste a list reads the first 10,000 characters; StoryLib says when it
    // stopped there (P-89), since a Kindle page is long.
    pasteLimitNote: "Only the first part was read — paste the rest separately.",
  },

  // Every AI prompt sentence (R2-03). ai.js and the MCP server assemble them.
  prompts: {
    audience: {
      adult:
        "IMPORTANT: This library belongs to an adult. Recommend ebooks written for adults, fiction or nonfiction as the request and their taste suggest. Never recommend children's books, picture books, or middle-grade fiction unless explicitly requested.",
      children:
        "AUDIENCE: This library belongs to a child. Only recommend age-appropriate books for children. Exclude all teen, adult, or mature content — no violence, horror, romance, or adult themes of any kind.",
      teens:
        "AUDIENCE: This library belongs to a teenager. Only recommend Young Adult (YA) books. Age-appropriate fantasy, sci-fi, adventure, and coming-of-age are welcome. Exclude explicit sexual content, extreme gore, and adult-only themes.",
    },

    // See the audiobook kind for what tasteBlock and candidates are.
    recommenderSystem({ tasteBlock, candidates }) {
      return `You are an ebook recommendation engine. Recommend for the reader described below, who reads ebooks on Kindle and Libby.

${tasteBlock}

HOW TO CHOOSE
- Answer the request first, and use the profile to choose within it.
- Ground every pick in specific books, authors or patterns from the profile, and say which in "why".
- Weigh what they rated low, abandoned and turned down as much as what they loved.
- Never recommend a book on the owned or turned-down lists, nor another edition of one.
- For a series they have not started, recommend its first book.
- Prefer the book that fits best over the most famous one. Every pick is checked against a book catalogue before it is shown and dropped if it is not there, so name only real books that exist as ebooks, with their exact titles and authors.
- Give ${candidates} candidates, best first, unless the request asks for a specific number.

Return JSON only, no markdown:
{"headline":"one short, punchy, enthusiastic sentence reacting to what they asked for — make them excited to scroll; no emoji","recommendations":[{"title":"","author":"","year":"","why":"one direct line","similarity":"most like: [title]","genre":"Science Fiction","subgenre":""}],"note":""}`;
    },

    autoRecommendQuery({ isEmpty, recGenres, excludeTitles }) {
      return isEmpty
    ? `This library is brand new and completely empty — assume NOTHING about taste. Recommend broadly beloved, very highly rated books. Be a little random and surprising in your picks rather than defaulting to the single most famous option.${recGenres.length ? ` They must be from a COMPLETELY different genre than: ${recGenres.join(", ")}.` : ""} Do not suggest: ${excludeTitles.join(", ") || "none"}.`
    : `No particular request: recommend the ebooks this reader is most likely to love next, judging by the whole profile.${excludeTitles.length ? ` Do not suggest: ${excludeTitles.join(", ")}.` : ""}`;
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
