// Per-kind contents: strings, prompts, links, Libby settings. Data only and
// Node-safe (icons are in icons.jsx). The kind comes from the active library;
// until R5 every library is an audiobook library. (Plan Part D, R2-01)
import audiobook from "./audiobook.js";
import ebook from "./ebook.js";
import { makeT } from "./translate.js";

export const KINDS = { audiobook, ebook };
export const DEFAULT_KIND = "audiobook";

export function kindConfig(kind) {
  const c = KINDS[kind];
  if (!c) throw new Error(`Unknown kind: ${kind}`);
  return c;
}

// A t() bound to a kind's strings, for code outside React.
const tCache = new Map();
export function kindT(kind = DEFAULT_KIND) {
  if (!tCache.has(kind)) tCache.set(kind, makeT(kindConfig(kind).strings));
  return tCache.get(kind);
}
