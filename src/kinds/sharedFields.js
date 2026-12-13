// Book columns every kind has (plan Part D, R3-01). A kind adds its own in
// config.fields (the audiobook kind: narrator, duration_minutes). Each entry
// is plain data; the lists the app, the importers, the exporter and the MCP
// server use are all derived from these, never declared again elsewhere.
//
// R3-02 introduces the registry with the one property cleanFields needs:
// `key`, the column name. R3-01 adds the rest.
export const SHARED_FIELDS = [
  { key: "profile_id" }, { key: "parent_id" }, { key: "is_series" },
  { key: "title" }, { key: "author" }, { key: "genre" }, { key: "subgenre" },
  { key: "status" }, { key: "rating" }, { key: "loved" }, { key: "notes" },
  { key: "year" }, { key: "goodreads_rating" }, { key: "goodreads_url" },
  { key: "cover_url" }, { key: "description" },
  { key: "date_started" }, { key: "date_finished" },
  { key: "isbn" }, { key: "asin" }, { key: "series_position" },
  { key: "progress_percent" }, { key: "dnf_reason" }, { key: "recommended_by" },
  { key: "queue_position" }, { key: "reread_count" }, { key: "tags" },
  { key: "hold_weeks" }, { key: "hold_date" },
  { key: "libby_state" }, { key: "libby_wait_days" }, { key: "libby_checked_at" },
  { key: "source" },
];

// Every column a kind's books can be written with: shared first, then the
// kind's own.
export function bookColumns(config) {
  return new Set([...SHARED_FIELDS, ...config.fields].map((f) => f.key));
}
