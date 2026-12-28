// Data layer over the v2 relational schema. All access is scoped to the
// signed-in user by RLS; this module never needs to filter by account.
import supabase from "./supabase.js";
import { cleanFields } from "./bookUtils.js";
import { kindConfig } from "../kinds/index.js";

// Every library is an audiobook library until R5 gives profiles a kind.
// Book writes keep only the columns of the library's kind. AudioLib is the
// default; StoryLib passes its config (or uses booksFor), or the page count
// would be dropped on every save.
const BOOK_CONFIG = kindConfig("audiobook");

function throwOn(error) {
  if (error) throw new Error(error.message);
}

// ---- profiles ----

export async function listProfiles(accountId) {
  // Always scope to the calling user — admins see all rows via RLS but should
  // only see their own libraries in the switcher.
  let q = supabase.from("profiles").select("*").order("sort_order").order("created_at");
  if (accountId) q = q.eq("account_id", accountId);
  const { data, error } = await q;
  throwOn(error);
  return data;
}

// kind is the brand's (brand.defaultKind). It is always sent: the column has
// no default since R9-02, so an insert without it fails.
export async function createProfile(name, ageGroup = "adult", kind = "audiobook") {
  const { data, error } = await supabase
    .from("profiles")
    .insert({ name, age_group: ageGroup, kind })
    .select()
    .single();
  throwOn(error);
  return data;
}

export async function updateProfile(id, patch) {
  const { data, error } = await supabase
    .from("profiles").update(patch).eq("id", id).select().single();
  throwOn(error);
  return data;
}

export async function deleteProfile(id) {
  const { error } = await supabase.from("profiles").delete().eq("id", id);
  throwOn(error);
}

// ---- books ----

// Returns the app's in-memory shape: top-level entries ordered for display,
// with series headers carrying `books: [children sorted by series_position]`.
export async function loadBooks(profileId) {
  const { data, error } = await supabase
    .from("books")
    .select("*")
    .eq("profile_id", profileId)
    .order("created_at");
  throwOn(error);
  const byParent = new Map();
  for (const b of data) {
    if (b.parent_id) {
      if (!byParent.has(b.parent_id)) byParent.set(b.parent_id, []);
      byParent.get(b.parent_id).push(b);
    }
  }
  return data
    .filter((b) => !b.parent_id)
    .map((b) =>
      b.is_series
        ? {
            ...b,
            books: (byParent.get(b.id) ?? []).sort(
              (a, c) => (a.series_position ?? 0) - (c.series_position ?? 0)
            ),
          }
        : b
    );
}

export async function createBook(fields, config = BOOK_CONFIG) {
  const { data, error } = await supabase
    .from("books").insert(cleanFields(fields, config)).select().single();
  throwOn(error);
  return data;
}

export async function createBooks(rows, config = BOOK_CONFIG) {
  const { data, error } = await supabase
    .from("books").insert(rows.map((r) => cleanFields(r, config))).select();
  throwOn(error);
  return data;
}

export async function updateBook(id, patch, config = BOOK_CONFIG) {
  const { data, error } = await supabase
    .from("books").update(cleanFields(patch, config)).eq("id", id).select().single();
  throwOn(error);
  return data;
}

export async function deleteBook(id) {
  const { error } = await supabase.from("books").delete().eq("id", id);
  throwOn(error);
}

// ---- up-next queue ----

export async function setQueuePositions(entries) {
  // entries: [{id, queue_position}] — small N, sequential updates are fine.
  for (const { id, queue_position } of entries) {
    const { error } = await supabase.from("books").update({ queue_position }).eq("id", id);
    throwOn(error);
  }
}

// ---- re-listen history ----

export async function listReads(bookId) {
  const { data, error } = await supabase
    .from("book_reads").select("*").eq("book_id", bookId).order("created_at");
  throwOn(error);
  return data;
}

export async function addRead(bookId, dateStarted, dateFinished) {
  const { error } = await supabase
    .from("book_reads")
    .insert({ book_id: bookId, date_started: dateStarted, date_finished: dateFinished });
  throwOn(error);
}

// ---- goals ----

export async function listGoals(profileId) {
  const { data, error } = await supabase
    .from("reading_goals").select("*").eq("profile_id", profileId);
  throwOn(error);
  return data;
}

export async function setGoal(profileId, year, goalType, target) {
  if (!target) {
    const { error } = await supabase
      .from("reading_goals").delete()
      .eq("profile_id", profileId).eq("year", year).eq("goal_type", goalType);
    throwOn(error);
    return null;
  }
  const { data, error } = await supabase
    .from("reading_goals")
    .upsert(
      { profile_id: profileId, year, goal_type: goalType, target },
      { onConflict: "profile_id,year,goal_type" }
    )
    .select()
    .single();
  throwOn(error);
  return data;
}

// ---- rejected recommendations ----

// Oldest first, each { title, reason } (reason null when none was given).
export async function listRejected(profileId) {
  const { data, error } = await supabase
    .from("rejected_recommendations").select("title, reason")
    .eq("profile_id", profileId).order("created_at");
  throwOn(error);
  return data.map((r) => ({ title: r.title, reason: r.reason ?? null }));
}

export async function addRejected(profileId, title) {
  const { error } = await supabase
    .from("rejected_recommendations")
    .insert({ profile_id: profileId, title });
  // Unique index violation just means it's already there.
  if (error && !`${error.message}`.includes("duplicate")) throw new Error(error.message);
}

// Why a pick was turned down, added after the fact. The index is on
// lower(title), so the match is case-insensitive too.
export async function setRejectedReason(profileId, title, reason) {
  const { error } = await supabase
    .from("rejected_recommendations")
    .update({ reason: String(reason).slice(0, 200) })
    .eq("profile_id", profileId).ilike("title", title.replace(/[%_\\]/g, "\\$&"));
  throwOn(error);
}

// ---- narrators never to suggest (src/lib/narrators.js) ----

export async function listBlockedNarrators(profileId) {
  const { data, error } = await supabase
    .from("blocked_narrators").select("name")
    .eq("profile_id", profileId).order("created_at");
  throwOn(error);
  return data.map((r) => r.name);
}

export async function blockNarrator(profileId, name) {
  const { error } = await supabase
    .from("blocked_narrators").insert({ profile_id: profileId, name });
  if (error && error.code !== "23505") throw new Error(error.message); // 23505: already blocked
}

export async function unblockNarrator(profileId, name) {
  const { error } = await supabase
    .from("blocked_narrators").delete().eq("profile_id", profileId).eq("name", name);
  throwOn(error);
}

// ---- saved searches (Recommend-tab requests and their picks) ----

export const SAVED_SEARCHES = 20;

// Newest first: [{ id, query, filters, headline, picks, created_at }].
export async function listSearches(profileId) {
  const { data, error } = await supabase
    .from("recommendation_searches").select("id, query, filters, headline, picks, created_at")
    .eq("profile_id", profileId).order("created_at", { ascending: false }).limit(SAVED_SEARCHES);
  throwOn(error);
  return data;
}

// Saves (or, with the same id, replaces) a search, then drops all but the
// newest SAVED_SEARCHES of the library.
export async function saveSearch(profileId, { id, query, filters, headline, picks }) {
  const { error } = await supabase
    .from("recommendation_searches")
    .upsert({ id, profile_id: profileId, query: query.slice(0, 1000), filters, headline, picks });
  throwOn(error);
  const { data: old } = await supabase
    .from("recommendation_searches").select("id")
    .eq("profile_id", profileId).order("created_at", { ascending: false }).range(SAVED_SEARCHES, SAVED_SEARCHES + 50);
  if (old?.length) await supabase.from("recommendation_searches").delete().in("id", old.map((r) => r.id));
}

export async function deleteSearch(id) {
  const { error } = await supabase.from("recommendation_searches").delete().eq("id", id);
  throwOn(error);
}

// ---- recommendation events (what was shown, and what became of it) ----

// rows: [{ search_id, source, title, author, asin, rank, verified, model,
// prompt_version, outcome?, book_id? }]. Returns the saved rows.
export async function logRecommendations(profileId, rows) {
  if (!rows.length) return [];
  const { data, error } = await supabase
    .from("recommendation_events")
    .insert(rows.map((r) => ({ ...r, profile_id: profileId })))
    .select("id, title");
  throwOn(error);
  return data;
}

export async function setRecommendationOutcome(eventId, outcome, bookId = null) {
  const { error } = await supabase
    .from("recommendation_events")
    .update({ outcome, outcome_at: new Date().toISOString(), ...(bookId ? { book_id: bookId } : {}) })
    .eq("id", eventId);
  throwOn(error);
}

// Every event the caller may read (the admin: everyone's), each with the
// rating and status of the book it became. For the Admin tab's report.
export async function listRecommendationEvents() {
  const rows = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await supabase
      .from("recommendation_events")
      .select("outcome, verified, source, model, prompt_version, created_at, books(rating, status)")
      .order("created_at", { ascending: false })
      .range(from, from + 999);
    throwOn(error);
    rows.push(...data);
    if (data.length < 1000) return rows;
  }
}

// ---- snapshots (one per profile per session; keep the newest 30) ----

const snapshotted = new Set();

export async function snapshot(profileId, books) {
  if (snapshotted.has(profileId)) return;
  snapshotted.add(profileId);
  try {
    await supabase.from("library_snapshots").insert({ profile_id: profileId, data: books });
    const { data } = await supabase
      .from("library_snapshots")
      .select("id")
      .eq("profile_id", profileId)
      .order("created_at", { ascending: false })
      .range(30, 1000);
    if (data?.length) {
      await supabase.from("library_snapshots").delete().in("id", data.map((s) => s.id));
    }
  } catch (e) {
    console.warn("Snapshot failed:", e.message);
  }
}

// ---- settings ----

export async function getUserSettings(accountId) {
  const { data, error } = await supabase
    .from("user_settings").select("*").eq("account_id", accountId).maybeSingle();
  throwOn(error);
  return data ?? { account_id: accountId, theme: null, default_profile_id: null, settings: {} };
}

export async function saveUserSettings(accountId, patch) {
  const { error } = await supabase
    .from("user_settings")
    .upsert({ account_id: accountId, ...patch }, { onConflict: "account_id" });
  throwOn(error);
}

// Saves only the keys in patch and keeps the rest as stored, so a tab left open
// cannot write back a setting that was changed somewhere else since.
export async function mergeUserSettings(accountId, patch) {
  const { error } = await supabase.rpc("merge_user_settings", { p_account: accountId, p_patch: patch });
  throwOn(error);
}

export async function getAppSettings() {
  const { data, error } = await supabase.from("app_settings").select("key,value");
  throwOn(error);
  return Object.fromEntries((data ?? []).map((r) => [r.key, r.value]));
}

export async function setAppSetting(key, value) {
  const { error } = await supabase
    .from("app_settings").upsert({ key, value }, { onConflict: "key" });
  throwOn(error);
}

// ---- account ----

export async function getAccount(accountId) {
  const { data, error } = await supabase
    .from("accounts").select("*").eq("id", accountId).maybeSingle();
  throwOn(error);
  return data;
}

// ---- feedback (contact us) ----

// brand is written only when it isn't AudioLib (D-17): a NULL brand reads as
// AudioLib, so AudioLib's insert is unchanged.
export async function createFeedback(email, message, brand = "audiolib") {
  const { error } = await supabase.from("feedback").insert({ email, message, ...(brand !== "audiolib" ? { brand } : {}) });
  throwOn(error);
}

// Admin only — RLS restricts select to public.is_admin().
// Each app's Admin lists only its own feedback (D-17): AudioLib's is NULL or
// 'audiolib'.
export async function listFeedback(brand = "audiolib") {
  let q = supabase.from("feedback").select("*").order("created_at", { ascending: false });
  q = brand === "audiolib" ? q.or("brand.is.null,brand.eq.audiolib") : q.eq("brand", brand);
  const { data, error } = await q;
  throwOn(error);
  return data;
}

// ---- MCP access tokens ----
// Bound to one library each. The raw token is generated here, in the browser,
// and only its sha256 is ever sent anywhere — this app has no backend, and a
// mint endpoint would put the secret through a serverless function where it can
// land in a request log. RLS supplies and validates account_id.

function base64url(bytes) {
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

async function sha256Hex(text) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export async function listMcpTokens(profileId) {
  const { data, error } = await supabase
    .from("mcp_tokens").select("*").eq("profile_id", profileId).order("created_at", { ascending: false });
  throwOn(error);
  return data;
}

// Returns { row, token }. `token` is the only time the raw value exists outside
// the caller's memory — it is never stored and cannot be recovered.
export async function createMcpToken(profileId, { name, expiresAt = null, canWrite = true }) {
  const raw = `alib_${base64url(crypto.getRandomValues(new Uint8Array(32)))}`;
  const { data, error } = await supabase
    .from("mcp_tokens")
    .insert({
      profile_id: profileId,
      name,
      token_prefix: raw.slice(0, 13),
      token_hash: await sha256Hex(raw),
      can_write: canWrite,
      expires_at: expiresAt,
    })
    .select()
    .single();
  throwOn(error);
  return { row: data, token: raw };
}

export async function revokeMcpToken(id) {
  const { error } = await supabase
    .from("mcp_tokens").update({ revoked_at: new Date().toISOString() }).eq("id", id);
  throwOn(error);
}

export async function deleteMcpToken(id) {
  const { error } = await supabase.from("mcp_tokens").delete().eq("id", id);
  throwOn(error);
}

// The three book writes bound to one kind's config.
export function booksFor(config) {
  return {
    createBook: (fields) => createBook(fields, config),
    createBooks: (rows) => createBooks(rows, config),
    updateBook: (id, patch) => updateBook(id, patch, config),
  };
}
