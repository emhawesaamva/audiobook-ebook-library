// Book fields every kind has (plan Part D, R3-01). A kind adds its own in
// config.fields (the audiobook kind: narrator, duration_minutes). Plain data:
// every field list the app, the importers, the exporter and the MCP server use
// is derived from these by src/kinds/fields.js, never declared elsewhere.
//
// Per field:
//   key       the column name (or, with column: false, an import/export-only
//             name: series_title, read_count, or the MCP summary's id)
//   label     the import preview's name for it (mappable fields)
//   type      text | number | integer | boolean | date | tags
//   in        the lists the field belongs to, each with its position there,
//             so every derived list keeps its order:
//               mappable     a generic CSV can be mapped onto it (import preview order)
//               export       a CSV export column
//               fill         merged on re-import when the existing row lacks it
//               form         the book form's empty state, with `empty`
//               summary      the MCP's compact book shape
//               mcp          an MCP write-tool property, with `schema`
//               importEnrich copied from the catalogue by an enriching import
//               refresh      filled by Refresh metadata when missing
//               catalogMcp   copied from the catalogue by the MCP's enrich option
//               seriesCopy   copied from an Audible series volume by fetch_missing
//               shareCopy    copied by the shared page's "Add to my library"
//   mapHint   the AI mapping prompt's gloss, e.g. "required"
//
// Membership values are a position number, or { at, ...options } where a list
// needs more (form: empty; mcp: schema; importEnrich: orNull).

export const SHARED_FIELDS = [
  { key: "id", column: false, in: { summary: 1 } },
  { key: "profile_id" },
  { key: "parent_id", in: { summary: 10 } },
  { key: "is_series", type: "boolean", in: { summary: 11, form: { at: 21, empty: false } } },
  { key: "title", type: "text", label: "Title", mapHint: "required",
    in: { mappable: 1, export: 1, summary: 2, form: { at: 1, empty: "" }, mcp: { at: 1, schema: { type: "string" } }, seriesCopy: 1, shareCopy: 1 } },
  { key: "author", type: "text", label: "Author",
    in: { mappable: 2, export: 2, summary: 3, form: { at: 2, empty: "" }, mcp: { at: 2, schema: { type: "string" } }, catalogMcp: 1, seriesCopy: 2, shareCopy: 2 } },
  { key: "genre", type: "text",
    in: { export: 4, summary: 8, form: { at: 4, empty: "Science Fiction" }, mcp: { at: 4, schema: { type: "string" } }, importEnrich: 6, catalogMcp: 7, seriesCopy: 10, shareCopy: 4 } },
  { key: "subgenre", type: "text",
    in: { export: 5, form: { at: 5, empty: "" }, mcp: { at: 5, schema: { type: "string" } }, importEnrich: 7, catalogMcp: 8, seriesCopy: 11, shareCopy: 5 } },
  { key: "status", type: "text", label: "Status",
    in: { mappable: 3, export: 6, summary: 5, form: { at: 6, empty: "wanttoread" }, mcp: { at: 14, schema: { type: "string", enum: "$STATUSES" } }, seriesCopy: 13 } },
  { key: "rating", type: "number", label: "Your rating", mapHint: "0-5 personal rating",
    in: { mappable: 4, export: 7, summary: 6, form: { at: 7, empty: null }, mcp: { at: 15, schema: { type: "number", minimum: 0, maximum: 5, description: "0-5 in half-star steps." } } } },
  { key: "loved", type: "boolean",
    in: { export: 8, summary: 7, form: { at: 8, empty: false }, mcp: { at: 16, schema: { type: "boolean" } } } },
  { key: "notes", type: "text", label: "Notes/review",
    in: { mappable: 14, export: 15, form: { at: 9, empty: "" }, mcp: { at: 7, schema: { type: "string" } } } },
  { key: "year", type: "integer", label: "Year", mapHint: "publication year",
    in: { mappable: 7, export: 9, fill: 3, form: { at: 10, empty: null }, mcp: { at: 17, schema: { type: "integer" } }, importEnrich: 5, refresh: 3, catalogMcp: 3, seriesCopy: 4, shareCopy: 8 } },
  { key: "goodreads_rating", type: "number", label: "Avg rating", mapHint: "community/average rating",
    in: { mappable: 17, export: 20, fill: 9, mcp: { at: 12, schema: { type: "number" } }, refresh: 6, catalogMcp: 9, seriesCopy: 12, shareCopy: 10 } },
  { key: "goodreads_url", type: "text",
    in: { export: 21, mcp: { at: 11, schema: { type: "string" } }, shareCopy: 11 } },
  { key: "cover_url", type: "text",
    in: { fill: 6, form: { at: 12, empty: null }, mcp: { at: 8, schema: { type: "string" } }, importEnrich: 3, refresh: 4, catalogMcp: 5, seriesCopy: 6, shareCopy: 6 } },
  { key: "description", type: "text",
    in: { fill: 10, form: { at: 15, empty: null }, mcp: { at: 6, schema: { type: "string" } }, catalogMcp: 10, seriesCopy: 8 } },
  { key: "date_started", type: "date", label: "Date started",
    in: { mappable: 6, export: 11, fill: 1, form: { at: 16, empty: null }, mcp: { at: 24, schema: { type: "string", description: "YYYY-MM-DD" } } } },
  { key: "date_finished", type: "date", label: "Date finished",
    in: { mappable: 5, export: 12, fill: 2, form: { at: 17, empty: null }, mcp: { at: 25, schema: { type: "string", description: "YYYY-MM-DD" } } } },
  { key: "isbn", type: "text", label: "ISBN",
    in: { mappable: 8, export: 18, fill: 8, form: { at: 14, empty: null }, mcp: { at: 9, schema: { type: "string" } } } },
  { key: "asin", type: "text", label: "ASIN",
    in: { mappable: 9, export: 19, fill: 7, form: { at: 13, empty: null }, mcp: { at: 10, schema: { type: "string" } }, importEnrich: 4, refresh: 5, catalogMcp: 6, seriesCopy: 7, shareCopy: 9 } },
  { key: "series_title", column: false, type: "text", label: "Series", in: { mappable: 12, export: 13 } },
  { key: "series_position", type: "number", label: "Series #",
    in: { mappable: 13, export: 14, summary: 9, mcp: { at: 21, schema: { type: "number" } }, seriesCopy: 9 } },
  { key: "progress_percent", type: "integer", in: { mcp: { at: 19, schema: { type: "integer", minimum: 0, maximum: 100 } } } },
  { key: "dnf_reason", type: "text", in: { form: { at: 18, empty: "" }, mcp: { at: 20, schema: { type: "string" } } } },
  { key: "recommended_by", type: "text",
    in: { export: 16, form: { at: 19, empty: "" }, mcp: { at: 13, schema: { type: "string", description: "Who suggested it — a person's name, or an assistant's." } } } },
  { key: "queue_position", type: "integer",
    in: { summary: 12, mcp: { at: 26, schema: { type: ["integer", "null"], description: "Up Next order; null removes it from the queue." } } } },
  { key: "reread_count", type: "integer" },
  { key: "read_count", column: false, type: "integer", label: "Times read", mapHint: "total times read", in: { mappable: 16 } },
  { key: "tags", type: "tags", label: "Tags",
    in: { mappable: 15, export: 17, form: { at: 20, empty: [] }, mcp: { at: 22, schema: { type: "array", items: { type: "string" } } } } },
  { key: "hold_weeks" }, { key: "hold_date" }, { key: "hold_card" },
  { key: "libby_state" }, { key: "libby_wait_days" }, { key: "libby_checked_at" }, { key: "libby_card" },
  { key: "source", type: "text", in: { mcp: { at: 23, schema: { type: "string", enum: "$SOURCES" } }, catalogMcp: 11, seriesCopy: 14 } },
];

// Every column a kind's books can be written with.
export function bookColumns(config) {
  return new Set([...SHARED_FIELDS, ...config.fields].filter((f) => f.column !== false).map((f) => f.key));
}
