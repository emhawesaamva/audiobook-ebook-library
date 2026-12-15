// Claude integration: book recommendations and quick book identification.
// Requests go to /v1/messages, proxied server-side so the API key never
// reaches the browser (Vite dev proxy locally, Vercel function in prod).
import { getStatus, audienceInstruction, flattenBooks, titleKey } from "./bookUtils.js";
import { kindConfig, DEFAULT_KIND } from "../kinds/index.js";
import { fieldList, mappingFieldText } from "../kinds/fields.js";
import { VALID_STATUSES } from "./csv.js";

// The proxy only answers signed-in callers. main.jsx registers a function that
// returns the current Supabase access token; this module doesn't import the
// Supabase client itself, so it stays loadable in node tests.
let accessToken = async () => null;
export function setAiAccessToken(fn) { accessToken = fn; }

export async function claudeFetch(body, extraHeaders = {}) {
  const token = await accessToken();
  const r = await fetch("/v1/messages", {
    method: "POST",
    headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}), ...extraHeaders },
    body: JSON.stringify(body),
  });
  const text = await r.text();
  try { return JSON.parse(text); }
  catch { throw new Error(text.slice(0, 120)); }
}

export function extractJSON(txt) {
  let depth = 0, start = -1, inStr = false, esc = false;
  for (let i = 0; i < txt.length; i++) {
    const c = txt[i];
    if (esc) { esc = false; continue; }
    if (c === "\\" && inStr) { esc = true; continue; }
    if (c === '"') { inStr = !inStr; continue; }
    if (inStr) continue;
    if (c === "{") { if (depth === 0) start = i; depth++; }
    else if (c === "}") { depth--; if (depth === 0 && start !== -1) return txt.slice(start, i + 1); }
  }
  return null;
}

// Provider error text is not user-facing copy. Anthropic and Gemini both return
// messages written for whoever holds the API key: quota metric names, model ids,
// billing links, "please check your plan and billing details". Worse, when
// Anthropic credit runs out we fail over to Gemini (see api/_lib/messages-core.js),
// so passing the raw message through told users "This model is currently
// experiencing high demand" — a sentence that only makes sense if you know you
// were just moved onto a different provider mid-request. Map onto our own copy
// instead, and never name a vendor.
//
// Returns { text, retryable }: `retryable` distinguishes "come back in a minute"
// from failures no amount of retrying will fix, so callers can decide whether
// offering another go is honest.
export function friendlyAiError(message) {
  const m = String(message ?? "");

  // Order matters: the credit-exhausted 400 also mentions billing details, and
  // the free-tier 429 mentions both quota and a plan.
  if (/credit balance is too low/i.test(m))
    return { text: "Recommendations are temporarily unavailable. Try again later.", retryable: true };

  if (/quota|rate.?limit|too many requests|resource.?exhausted|\b429\b/i.test(m))
    return { text: "Too many recommendation requests just now. Give it a minute and try again.", retryable: true };

  if (/high demand|overloaded|unavailable|try again later|\b503\b|\b529\b/i.test(m))
    return { text: "The recommendation service is busy right now. Try again in a minute.", retryable: true };

  // A bad or missing key is our configuration, not something the user can wait out.
  if (/api key|unauthenticated|unauthorized|authentication|permission denied|\b401\b|\b403\b/i.test(m))
    return { text: "Recommendations aren't working right now — something on our end needs fixing. Retrying won't help.", retryable: false };

  // Empty or unparseable answers: the Gemini fallback's "returned no content",
  // and our own "No JSON found in response". A second attempt often works.
  if (/no content|no json|couldn't make sense/i.test(m))
    return { text: "The recommendation service didn't send anything back. Try again.", retryable: true };

  // Anything unrecognised — including HTML error pages from the proxy — gets the
  // generic line rather than a vendor string echoed at the user.
  return { text: "Couldn't get recommendations just now. Try again in a moment.", retryable: true };
}

// Shared recommendation engine used by the manual search UI and the
// auto-recommend background job. Returns { recommendations: [...], note }.
// How many owned titles go into the prompt. Same default as the MCP's
// get_taste_profile, and for the same reason: past a few hundred titles the
// prompt grows without the picks getting better.
export const OWNED_TITLES_CAP = 400;

// Every title already on the shelf, series and their volumes included, once
// each. Over the cap, favourites are always kept and the rest are the most
// recently added. Without this the model happily suggested books the listener
// already owned, the app dropped them after the fact, and a big library could
// end up with one pick on screen (bug triage item 12).
export function ownedTitlesForPrompt(books, cap = OWNED_TITLES_CAP) {
  const all = [...books, ...flattenBooks(books)];
  const seen = new Set();
  const uniq = (list) => list.filter((b) => {
    const k = titleKey(b.title);
    if (!k || seen.has(k)) return false;
    seen.add(k);
    return true;
  });
  const favourites = uniq(all.filter((b) => b.loved || Number(b.rating) >= 5));
  const rest = uniq([...all].sort((a, b) => ((a.created_at ?? "") < (b.created_at ?? "") ? 1 : -1)));
  return [...favourites, ...rest].slice(0, Math.max(cap, favourites.length)).map((b) => b.title);
}

// Picks asked for when the request doesn't name a number.
export const DEFAULT_PICKS = 6;

export async function fetchRecommendations({ books, profileName, ageGroup, query, model, maxTokens = 4000, config = kindConfig(DEFAULT_KIND) }) {
  const lovedBooks = books.filter((b) => b.loved || Number(b.rating) >= 5);
  const loved = lovedBooks.map((b) => b.title).join(", ");
  const lovedAuthors = [...new Set(lovedBooks.map((b) => b.author).filter(Boolean))];
  const lovedGenres = [...new Set(lovedBooks.map((b) => b.subgenre || b.genre).filter(Boolean))];
  const reading = books.filter((b) => getStatus(b) === "reading").map((b) => b.title).join(", ");
  const audience = audienceInstruction(ageGroup, config) ?? config.prompts.audience.adult;
  const owned = ownedTitlesForPrompt(books);

  const sys = config.prompts.recommenderSystem({ profileName, audience, loved, lovedAuthors, lovedGenres, reading, owned, picks: DEFAULT_PICKS });

  const d = await claudeFetch({
    model: model || "claude-sonnet-5",
    max_tokens: maxTokens,
    system: sys,
    messages: [{ role: "user", content: query }],
  });

  if (d.error) throw new Error(d.error.message);
  const allText = (d.content ?? []).filter((b) => b.type === "text").map((b) => b.text).join("\n");
  const jsonStr = extractJSON(allText);
  if (!jsonStr) throw new Error("No JSON found in response");
  const parsed = JSON.parse(jsonStr);
  const recs = (parsed.recommendations ?? []).filter((r) => r.title && r.author);
  return { recommendations: recs, note: parsed.note ?? "", headline: parsed.headline ?? "" };
}

// The auto-recommender's one-book query (App.jsx keeps 2 "recommended" books
// per library). Cold start (empty library): no assumptions about taste — pull
// highly rated crowd-pleasers, each from a different genre, with some
// randomness so every new library starts differently.
export function autoRecommendQuery(args, config = kindConfig(DEFAULT_KIND)) {
  return config.prompts.autoRecommendQuery(args);
}

// Turn arbitrary pasted text (notes-app lists, numbered lists, random junk)
// into a structured book list for the paste importer.
// Paste a list reads this many characters (P-89).
export const PASTE_LIMIT = 10000;

export async function identifyBookList(text, config = kindConfig(DEFAULT_KIND)) {
  const d = await claudeFetch({
    model: "claude-haiku-4-5-20251001",
    max_tokens: 4000,
    system: config.prompts.identifyListSystem,
    messages: [{ role: "user", content: text.slice(0, PASTE_LIMIT) }],
  });
  if (d.error) throw new Error(d.error.message);
  const allText = (d.content ?? []).filter((b) => b.type === "text").map((b) => b.text).join("\n");
  const json = extractJSON(allText);
  if (!json) throw new Error("Couldn't make sense of that list");
  const parsed = JSON.parse(json);
  return {
    books: (parsed.books ?? []).filter((b) => b.title?.trim()),
    note: parsed.note ?? "",
  };
}

// ---- AI-assisted imports: column mapping (tier 2) & row repair (tier 3) ----

// Pure validation of Claude's mapping response. Exported for testing. Keeps only
// recognized fields mapped to non-empty column names, and only status
// translations whose target is a valid status. Throws if no usable mapping.
export function parseMappingResponse(text, config = kindConfig(DEFAULT_KIND)) {
  const mappable = fieldList(config, "mappable");
  const json = extractJSON(text);
  if (!json) throw new Error("Couldn't read the file's structure");
  const parsed = JSON.parse(json);

  const mapping = {};
  for (const [field, col] of Object.entries(parsed.mapping ?? {})) {
    if (mappable.includes(field) && typeof col === "string" && col.trim())
      mapping[field] = col.trim();
  }
  if (!mapping.title) throw new Error("Couldn't find a title column in this file");

  const statusMap = {};
  for (const [raw, status] of Object.entries(parsed.statusMap ?? {})) {
    if (VALID_STATUSES.includes(status)) statusMap[String(raw).toLowerCase().trim()] = status;
  }
  return { mapping, statusMap, note: parsed.note ?? "" };
}

// Tier 2: ask Claude to map an unknown CSV's columns onto our fields. Sends only
// the header + a small sample of rows (not the whole file) — one cheap call
// regardless of library size. Returns { mapping, statusMap, note }.
export async function inferImportMapping({ header, sampleRows }, config = kindConfig(DEFAULT_KIND)) {
  const sample = [header, ...sampleRows.slice(0, 5)]
    .map((row) => row.map((c) => (c ?? "").slice(0, 80)).join(" | "))
    .join("\n");

  const d = await claudeFetch({
    model: "claude-haiku-4-5-20251001",
    max_tokens: 1500,
    system: config.prompts.mappingSystem(VALID_STATUSES, mappingFieldText(config)),
    messages: [{ role: "user", content: sample }],
  });
  if (d.error) throw new Error(d.error.message);
  const allText = (d.content ?? []).filter((b) => b.type === "text").map((b) => b.text).join("\n");
  return parseMappingResponse(allText, config);
}

// Pure merge of repaired rows back into the full book list. Exported for testing.
// `repaired` aligns to `flagged` order; each entry's fields overwrite the
// original at flagged[i].index. Clears _unparsed on touched rows.
export function mergeRepairedRows(books, flagged, repaired) {
  const out = books.slice();
  flagged.forEach((f, i) => {
    const fix = repaired[i];
    const merged = { ...out[f.index] };
    if (fix && typeof fix === "object") {
      for (const [k, v] of Object.entries(fix)) {
        if (v !== null && v !== undefined && v !== "") merged[k] = v;
      }
    }
    delete merged._unparsed; // internal marker — never persists past repair
    out[f.index] = merged;
  });
  return out;
}

// Tier 3: send only the detectably-malformed rows to Claude for normalization.
// Returns the full book list with those rows repaired. Best-effort: on any
// failure the original books are returned unchanged.
export async function repairImportRows(books, flagged, config = kindConfig(DEFAULT_KIND)) {
  if (!flagged.length) return books;
  const payload = flagged.map((f, i) => ({
    i,
    problems: f.reasons,
    row: { ...f.book, _unparsed: undefined },
  }));

  try {
    const d = await claudeFetch({
      model: "claude-haiku-4-5-20251001",
      max_tokens: 4000,
      system: config.prompts.repairSystem(VALID_STATUSES),
      messages: [{ role: "user", content: JSON.stringify(payload) }],
    });
    if (d.error) throw new Error(d.error.message);
    const allText = (d.content ?? []).filter((b) => b.type === "text").map((b) => b.text).join("\n");
    const json = extractJSON(allText);
    if (!json) return books;
    const parsed = JSON.parse(json);
    const rows = parsed.rows ?? [];
    // Reorder by "i" so merge aligns with flagged order even if Claude reorders.
    const byIndex = new Map(rows.filter((r) => Number.isInteger(r.i)).map((r) => [r.i, r]));
    const aligned = flagged.map((_, i) => byIndex.get(i) ?? null);
    return mergeRepairedRows(books, flagged, aligned);
  } catch {
    return books; // best-effort; fall back to the (skipped/null) parsed rows
  }
}

// Quick identification of a book from a free-text description (Add form).
export async function identifyBook(query, profileName, config = kindConfig(DEFAULT_KIND)) {
  const d = await claudeFetch({
    model: "claude-haiku-4-5-20251001",
    max_tokens: 500,
    system: config.prompts.identifyBookSystem(profileName),
    messages: [{ role: "user", content: query }],
  });
  if (d.error) throw new Error(d.error.message);
  const txt = d.content?.find((b) => b.type === "text")?.text ?? "";
  const parsed = JSON.parse(txt.replace(/```json|```/g, "").trim());
  if (parsed.error) return null;
  return parsed;
}
