// The audiobook kind: AudioLib's contents. Data only and Node-safe (the MCP
// server and the AI prompts read it). Every sentence here is AudioLib's text as
// it was before the kind config existed; R0's prompt and URL snapshots and the
// invariance job hold it to that. (Plan Part D, R2)
import strings from "./audiobook.strings.js";

export default {
  kind: "audiobook",
  strings,

  // This kind's own book columns, beyond src/kinds/sharedFields.js. (R3)
  fields: [
    { key: "narrator" },
    { key: "duration_minutes" },
  ],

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

    mappingSystem(validStatuses) {
      return `You map the columns of an unknown book-list CSV onto a fixed set of fields. You are given the header row and a few sample data rows (pipe-separated).

Our fields (map each to the source COLUMN NAME exactly as it appears in the header, or omit if absent):
- title (required), author, status, rating (0-5 personal rating), date_finished, date_started, year (publication year), isbn, asin, narrator, duration_minutes, series_title, series_position, notes, tags, read_count (total times read), goodreads_rating (community/average rating).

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
