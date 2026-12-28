// The library's sort orders and their section headings (plan R3-03, P-17).
// Moved out of App.jsx so they can be tested; the length heading and the
// length sort read the kind's effort config.
import { getStatus, calcSeriesRating } from "./bookUtils.js";
import { kindConfig, DEFAULT_KIND } from "../kinds/index.js";

// Best public rating attached to an entry (series use their best volume).
export const crowdRating = (b) =>
  Math.max(
    Number(b.goodreads_rating) || 0,
    ...(b.books ?? []).map((c) => Number(c.goodreads_rating) || 0)
  );

// Sorting by anything other than status/rating orders books by a value that
// isn't otherwise visible on the card (crowd rating, date added, first
// letter, length) — so those sorts get section headings to surface it.
// Status and rating are visible on every card, so they get headings only
// where asked (see `every`).
// Bucketing must stay monotonic with each comparator in sortEntries below so
// same-bucket entries land adjacently and headings never repeat.
//
// every: label the status and rating sorts as well. The card and cover grids
// ask for this, so each status or star rating starts on a row of its own; in
// the list those two are already a column, so it leaves them unlabelled.
// statusLabel: the kind's word for a status key ("Want to Listen").
export function sortGroupLabel(sortBy, b, config = kindConfig(DEFAULT_KIND), { every = false, statusLabel = (s) => s } = {}) {
  switch (sortBy) {
    case "status":
      return every ? statusLabel(getStatus(b)) ?? null : null;
    case "rating": {
      if (!every) return null;
      const r = Math.round(calcSeriesRating(b) * 2) / 2;
      return r > 0 ? `${r} star${r === 1 ? "" : "s"}` : "Not rated";
    }
    case "crowd": {
      const r = crowdRating(b);
      if (!(r > 0)) return "Crowd: unrated";
      return `Crowd: ${(Math.round(r * 2) / 2).toFixed(1).replace(/\.0$/, "")}`;
    }
    case "title": {
      const c = (b.title ?? "").trim()[0]?.toUpperCase() ?? "";
      return `Title: ${/[A-Z]/.test(c) ? c : "#"}`;
    }
    case "author": {
      const c = (b.author ?? "").trim()[0]?.toUpperCase() ?? "";
      return `Author: ${/[A-Z]/.test(c) ? c : "#"}`;
    }
    case "recent": {
      if (!b.created_at) return "Added: unknown";
      return `Added: ${new Date(b.created_at).toLocaleDateString(undefined, { month: "long", year: "numeric" })}`;
    }
    case "duration":
      return config.effort.bucket(b);
    default:
      return null;
  }
}

// What is in hand first, then what is wanted, then what was suggested; the
// finished shelf after those, and abandoned books last (Em, 2026-12-28).
const STATUS_ORDER = { reading: 0, wanttoread: 1, recommended: 2, read: 3, dnf: 4 };

// The comparator for a sort order.
export function compareEntries(sortBy, config = kindConfig(DEFAULT_KIND)) {
  const effort = (b) => config.effort.of(b) ?? 0;
  return (a, b) => {
    const sa = STATUS_ORDER[getStatus(a)] ?? 2, sb = STATUS_ORDER[getStatus(b)] ?? 2;
    const ra = calcSeriesRating(a), rb = calcSeriesRating(b);
    switch (sortBy) {
      case "rating": return rb - ra || (a.title ?? "").localeCompare(b.title ?? "");
      case "crowd": return crowdRating(b) - crowdRating(a) || (a.title ?? "").localeCompare(b.title ?? "");
      case "title": return (a.title ?? "").localeCompare(b.title ?? "");
      case "author": return (a.author ?? "").localeCompare(b.author ?? "");
      case "recent": return new Date(b.created_at) - new Date(a.created_at);
      case "duration": return effort(b) - effort(a);
      case "status":
      default: return sa - sb || rb - ra;
    }
  };
}
