// Claude integration: book recommendations and quick book identification.
// Requests go to /v1/messages, proxied server-side so the API key never
// reaches the browser (Vite dev proxy locally, Vercel function in prod).
import { buildTasteProfile, renderTasteBlock, ownedTitles, flatRows } from "./tasteProfile.js";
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

// The same request, answered as a stream. onText(textSoFar) is called as the
// answer grows. Resolves to the shape claudeFetch gives ({ content, stop_reason }
// or { error }), so callers read both alike. If the proxy answers in one piece
// instead (an error, or the Gemini fallback), that reply is returned as is.
export async function claudeStream(body, onText) {
  const token = await accessToken();
  const r = await fetch("/v1/messages", {
    method: "POST",
    headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify({ ...body, stream: true }),
  });
  const type = r.headers?.get?.("content-type") ?? "";
  if (!/event-stream/i.test(type) || !r.body?.getReader) {
    const text = await r.text();
    try { return JSON.parse(text); }
    catch { throw new Error(text.slice(0, 120)); }
  }

  const reader = r.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "", text = "", stopReason = null, error = null;
  const take = (line) => {
    if (!line.startsWith("data:")) return;
    let ev;
    try { ev = JSON.parse(line.slice(5)); } catch { return; }
    if (ev.type === "content_block_delta" && ev.delta?.type === "text_delta") {
      text += ev.delta.text ?? "";
      onText?.(text);
    } else if (ev.type === "message_delta" && ev.delta?.stop_reason) {
      stopReason = ev.delta.stop_reason;
    } else if (ev.type === "error") {
      error = ev.error ?? { message: "The stream ended with an error" };
    }
  };
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split("\n");
    buffer = lines.pop();
    lines.forEach((l) => take(l.trim()));
  }
  take(buffer.trim());
  // An error after some text: keep the text. The caller decides what is usable.
  if (error && !text) return { error };
  return { content: [{ type: "text", text }], stop_reason: stopReason ?? (error ? "error" : null) };
}

// The recommendations already complete in a partly written answer: every
// closed object in the "recommendations" array so far, in order.
export function partialRecommendations(txt) {
  const key = txt.indexOf('"recommendations"');
  const open = key < 0 ? -1 : txt.indexOf("[", key);
  if (open < 0) return [];
  const out = [];
  let depth = 0, start = -1, inStr = false, esc = false;
  for (let i = open + 1; i < txt.length; i++) {
    const c = txt[i];
    if (esc) { esc = false; continue; }
    if (c === "\\" && inStr) { esc = true; continue; }
    if (c === '"') { inStr = !inStr; continue; }
    if (inStr) continue;
    if (c === "{") { if (depth === 0) start = i; depth++; }
    else if (c === "}") {
      depth--;
      if (depth === 0 && start !== -1) {
        try { out.push(JSON.parse(txt.slice(start, i + 1))); } catch { /* not valid yet */ }
        start = -1;
      }
    } else if (c === "]" && depth === 0) break;
  }
  return out;
}

// The headline, once the model has finished writing it.
export function partialHeadline(txt) {
  const m = /"headline"\s*:\s*("(?:[^"\\]|\\.)*")/.exec(txt);
  if (!m) return "";
  try { return JSON.parse(m[1]); } catch { return ""; }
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
// auto-recommend background job. Returns { recommendations: [...], note,
// headline }. The picks are candidates: nothing here has checked that they
// exist. src/lib/recommend.js verifies them against the catalogue before any
// is shown or saved.

// How many owned titles go into the prompt. Same default as the MCP's
// get_taste_profile, and for the same reason: past a few hundred titles the
// prompt grows without the picks getting better.
export const OWNED_TITLES_CAP = 400;

// The owned titles for a library in the app's nested shape (series carry
// .books). The rule itself lives with the taste profile.
export function ownedTitlesForPrompt(books, cap = OWNED_TITLES_CAP) {
  return ownedTitles(flatRows(books), cap).titles;
}

// Picks shown per request, and candidates asked for to get them. Candidates
// that aren't in the catalogue, or are already owned, are dropped, so the
// model is asked for more than the screen needs.
export const DEFAULT_PICKS = 6;
export const CANDIDATES = 15;

// Stamped on every recommendation event, so results can be compared across
// changes to the prompts or the profile. Bump it when either changes what the
// model is told.
export const PROMPT_VERSION = "2026-12-28";

// Output budget for a search. The default model reasons before it answers and
// that reasoning is charged against max_tokens, so the budget has to cover the
// thinking as well as the JSON. At 4000 a request for 15 candidates was cut off
// mid-answer and nothing could be parsed. max_tokens is a cap, not a target:
// an answer that needs less costs no more.
export const SEARCH_MAX_TOKENS = 16000;
export const AUTO_MAX_TOKENS = 8000;
export const DEFAULT_MODEL = "claude-sonnet-5";

// How hard the model reasons before it answers. Its own default is "high",
// and on a search that reasoning is most of the wait before the first pick.
// A search runs at "medium"; the auto-recommender, which wants one book and
// has nobody waiting on its wording, at "low". app_settings.search_effort
// overrides the search's level without a deploy.
export const EFFORTS = ["low", "medium", "high"];
export const SEARCH_EFFORT = "medium";
export const AUTO_EFFORT = "low";
// Models that take output_config.effort. Older ones reject the field, and the
// model is a setting, so it is only sent where it is known to be accepted.
export const takesEffort = (model) => /^claude-(fable|mythos|opus|sonnet|haiku)-5|^claude-(opus|sonnet)-4-[678]/.test(model ?? "");

// The taste profile exactly as the model receives it. The Recommend tab shows
// this to the reader, so what is said about them is never hidden.
// rejected: recommendations this reader turned down (title or { title, reason }).
export function tasteBlockFor({ books, profileName, ageGroup, rejected = [], blockedNarrators = [], config = kindConfig(DEFAULT_KIND) }) {
  const profile = buildTasteProfile(
    { name: profileName, age_group: ageGroup || "adult" },
    flatRows(books),
    { config, rejected, blockedNarrators, maxTitles: OWNED_TITLES_CAP },
  );
  return renderTasteBlock(profile, config, { instructions: false });
}

//
// With onPick the answer is streamed: onPick(pick) is called for each
// candidate as soon as the model has finished writing it, and
// onHeadline(text) once for the headline. Every candidate is passed to onPick
// exactly once, streamed or not, before the promise resolves.
export async function fetchRecommendations({
  books, profileName, ageGroup, query, model, rejected = [], blockedNarrators = [],
  candidates = CANDIDATES, maxTokens = SEARCH_MAX_TOKENS, config = kindConfig(DEFAULT_KIND),
  effort, onPick, onHeadline,
}) {
  const sys = config.prompts.recommenderSystem({
    tasteBlock: tasteBlockFor({ books, profileName, ageGroup, rejected, blockedNarrators, config }),
    candidates,
  });

  const request = {
    model: model || DEFAULT_MODEL,
    max_tokens: maxTokens,
    system: sys,
    messages: [{ role: "user", content: query }],
  };
  const level = EFFORTS.includes(effort) ? effort : SEARCH_EFFORT;
  if (takesEffort(request.model)) request.output_config = { effort: level };
  const usable = (r) => r?.title && r?.author;
  let sent = 0, headline = "";
  const emit = (text) => {
    if (!headline && onHeadline) { headline = partialHeadline(text); if (headline) onHeadline(headline); }
    const ready = partialRecommendations(text);
    for (; sent < ready.length; sent++) if (usable(ready[sent])) onPick(ready[sent]);
  };

  const d = onPick ? await claudeStream(request, emit) : await claudeFetch(request);

  if (d.error) throw new Error(d.error.message);
  const allText = (d.content ?? []).filter((b) => b.type === "text").map((b) => b.text).join("\n");
  if (onPick) emit(allText);
  const jsonStr = extractJSON(allText);
  // A stream that broke off after some picks: those picks stand.
  if (!jsonStr && sent > 0) {
    return { recommendations: partialRecommendations(allText).filter(usable), note: "", headline: partialHeadline(allText), cutOff: true };
  }
  // Say when the answer was cut off: that is a budget problem on our side, and
  // "no JSON" alone sends whoever reads the log looking at the prompt.
  if (!jsonStr) throw new Error(d.stop_reason === "max_tokens"
    ? "No JSON found in response: cut off at max_tokens"
    : "No JSON found in response");
  const parsed = JSON.parse(jsonStr);
  const recs = (parsed.recommendations ?? []).filter((r) => r.title && r.author);
  return { recommendations: recs, note: parsed.note ?? "", headline: parsed.headline ?? "" };
}

// The auto-recommender's request (App.jsx keeps 2 "recommended" books per
// library). Cold start (empty library): no assumptions about taste — pull
// highly rated crowd-pleasers, each from a different genre, with some
// randomness so every new library starts differently. Otherwise the taste
// profile in the system prompt says everything the request needs.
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
