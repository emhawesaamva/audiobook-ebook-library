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
// Bucketing must stay monotonic with each comparator in sortEntries below so
// same-bucket entries land adjacently and headings never repeat.
export function sortGroupLabel(sortBy, b, config = kindConfig(DEFAULT_KIND)) {
  switch (sortBy) {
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
    default: // status, rating — already visible on every card, no heading
      return null;
  }
}

const STATUS_ORDER = { recommended: 0, wanttoread: 1, reading: 2, read: 3, dnf: 4 };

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
