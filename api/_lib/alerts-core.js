// Alerts: an email when a wanted book can be borrowed, or a hold has very
// likely come through (plan "Phase 5").
//
// Once a day (api/alerts-run.js, a private scheduled function) this looks at
// every account that has turned alerts on in Settings (user_settings.settings
// .alerts), asks the account's library cards about each book it is waiting
// for, and sends one email per account and site listing what changed.
//
// Rules it keeps:
//   - Opt-in. An account with alerts off, or with no library card, is skipped
//     before anything is asked about it.
//   - Once per change. book_alerts holds one row per book and kind that has
//     been emailed. The row goes when the book stops being available, so the
//     next time it comes free is a new alert.
//   - A failed library check says nothing. The book keeps whatever was known.
//   - Recorded before it is sent. A book that cannot be recorded is not sent,
//     so a database fault can delay an email but never repeat one. Recording
//     returns only the rows that were new, so two runs at once cannot both
//     send. A failed send takes its record back, and tomorrow's run tries again.
//   - Capped: at most MAX_EMAILS a run and MAX_BOOKS books an account.
//   - Addresses are read from public.accounts with the service key, passed to
//     the mail provider, and never logged or returned.
//
// Everything that reaches outside (the database, the libraries, the mail
// provider) comes in through `deps`, so the tests run it with none of them.
import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import { cardsFromPrefs, cardFor, cardLabel, bestAvailability } from "../../src/lib/libbyCards.js";
import { toLibbyState, LIBBY_TRACKED_STATUSES } from "../../src/lib/libbyStatus.js";
import { hasHold, libbySearchUrl } from "../../src/lib/bookUtils.js";
import { holdDaysLeft } from "../../src/lib/holdQueue.js";
import { kindConfig } from "../../src/kinds/index.js";

export const MAX_EMAILS = 50;
export const MAX_BOOKS = 60;
export const MAX_LISTED = 15;
const CONCURRENCY = 3;

// The two sites. Replies go to an address that can receive: audiolib.io has
// no mailbox of its own.
export const SITES = {
  audiobook: { name: "AudioLib", from: "AudioLib <alerts@audiolib.io>", url: "https://audiolib.io" },
  ebook: { name: "StoryLib", from: "StoryLib <alerts@storylib.io>", url: "https://storylib.io" },
};
export const REPLY_TO = "hello@storylib.io";

// ---- the unsubscribe link ---------------------------------------------------
// <account id>.<HMAC of it>, keyed from the Supabase secret so no further
// secret has to exist. Knowing an account id is not enough to make one.
const sign = (accountId, secret) => createHmac("sha256", secret).update(`alerts-off:${accountId}`).digest("hex");
export const offToken = (accountId, secret) => `${accountId}.${sign(accountId, secret)}`;
export function readOffToken(token, secret) {
  const [accountId, sig] = String(token ?? "").split(".");
  if (!/^[0-9a-f-]{36}$/i.test(accountId ?? "") || !/^[0-9a-f]{64}$/.test(sig ?? "")) return null;
  const want = Buffer.from(sign(accountId, secret), "hex");
  const got = Buffer.from(sig, "hex");
  return want.length === got.length && timingSafeEqual(want, got) ? accountId : null;
}

// ---- has a hold's wait dropped sharply? --------------------------------------
// The rule is wait_drop's, below. Returns { days, left } or null.
export const DROP_SHARE = 0.5;
export const DROP_DAYS = 14;
export function waitDrop(book, avail, now = Date.now()) {
  const raw = avail?.waitDays;
  const days = raw == null || raw === "" ? NaN : Number(raw);
  const left = holdDaysLeft(book, now);
  if (!avail?.owned || avail.available || !Number.isFinite(days) || left == null) return null;
  return days <= left * DROP_SHARE && left - days >= DROP_DAYS ? { days, left } : null;
}

// ---- what to say about one book ----------------------------------------------
// answers: [{ card, avail }] from every card (avail null where the check
// failed). Returns null when no library answered; otherwise
// { patch, alert }: patch is the availability to cache on the book (the same
// columns the browser writes), alert is null or { kind, card }.
//   available   a wanted or recommended book, not on hold, with a copy on the
//               shelf at one of the cards.
//   hold_ready  a held book with a copy on the shelf at the card the hold is
//               on (the first card when the hold names none).
//   wait_drop   a held book whose library now quotes a far shorter wait than
//               is left of the one recorded: at most half, and at least two
//               weeks less. The library's figure is for a hold placed today,
//               so a reader already in the queue should wait no longer.
export function judge(book, answers, cards, now = Date.now()) {
  const best = bestAvailability(answers);
  if (!best) return null;
  const patch = { ...toLibbyState(best.avail), libby_card: best.card.key };
  if (!LIBBY_TRACKED_STATUSES.includes(book.status)) return { patch, alert: null };
  if (hasHold(book)) {
    const card = cardFor(cards, book.hold_card) ?? cards[0];
    const mine = best.answers.find((a) => a.card.key === card?.key)?.avail;
    if (mine?.owned && mine.available) return { patch, alert: { kind: "hold_ready", card } };
    const drop = waitDrop(book, mine, now);
    return { patch, alert: drop ? { kind: "wait_drop", card, ...drop } : null };
  }
  return { patch, alert: best.avail.owned && best.avail.available ? { kind: "available", card: best.card } : null };
}

// ---- the email ----------------------------------------------------------------
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

const span = (days) => {
  const [n, unit] = days < 14 ? [Math.max(1, Math.round(days)), "day"] : [Math.round(days / 7), "week"];
  return `${n} ${unit}${n === 1 ? "" : "s"}`;
};

// items: [{ book, kind, card }] (a wait_drop also has days and left), all of one site. several: the account has
// more than one card, so each line names its library.
export function composeEmail({ site, kind, items, several, offUrl }) {
  const segment = kindConfig(kind).libby.searchSegment;
  const ready = items.filter((i) => i.kind === "hold_ready");
  const free = items.filter((i) => i.kind === "available");
  const sooner = items.filter((i) => i.kind === "wait_drop");
  const count = (n, one, many) => `${n} ${n === 1 ? one : many}`;
  // One kind of news is named; several are counted.
  const parts = [
    ready.length && `${count(ready.length, "hold", "holds")} may be ready`,
    sooner.length && `${count(sooner.length, "hold", "holds")} may come sooner`,
    free.length && `${count(free.length, "book", "books")} you want can be borrowed`,
  ].filter(Boolean);
  const holdNews = (list, what) => (list.length === 1 ? `Your hold on ${list[0].book.title} may ${what}` : `${list.length} of your holds may ${what}`);
  const subject = parts.length > 1 ? `${parts.slice(0, -1).join(", ")}, and ${parts.at(-1)}`
    : ready.length ? holdNews(ready, "be ready")
      : sooner.length ? holdNews(sooner, "come sooner")
        : (free.length === 1 ? `${free[0].book.title} is available to borrow` : `${free.length} books you want are available to borrow`);

  const line = (i) => ({
    title: i.book.title, author: i.book.author ?? "",
    where: (several ? ` at ${cardLabel(i.card)}` : "")
      + (i.kind === "wait_drop" ? `: about ${span(i.days)} for a new hold today; yours had about ${span(i.left)} left` : ""),
    url: libbySearchUrl(i.book, i.card?.key, segment),
  });
  const section = (heading, list) => {
    if (!list.length) return { text: "", html: "" };
    const shown = list.slice(0, MAX_LISTED).map(line);
    const more = list.length - shown.length;
    return {
      text: [heading, ...shown.map((l) => `- ${l.title}${l.author ? `, ${l.author}` : ""}${l.where}\n  ${l.url}`),
        more > 0 ? `and ${more} more` : null, ""].filter((x) => x != null).join("\n"),
      html: `<h2 style="font-size:15px;margin:20px 0 8px">${esc(heading)}</h2><ul style="padding-left:18px;margin:0">${
        shown.map((l) => `<li style="margin:0 0 6px"><a href="${esc(l.url)}">${esc(l.title)}</a>${l.author ? `, ${esc(l.author)}` : ""}${esc(l.where)}</li>`).join("")
      }</ul>${more > 0 ? `<p style="margin:6px 0 0">and ${more} more</p>` : ""}`,
    };
  };
  const a = section("Holds that may be ready (copies are on the shelf)", ready);
  const s = section("Holds that may come sooner (the library's wait has dropped)", sooner);
  const b = section("Available to borrow now", free);
  const why = `You are getting this because alerts are on in ${site.name}'s Settings. Libraries are checked once a day, so a copy may be gone by the time you look.`;
  return {
    subject,
    text: [a.text, s.text, b.text, `Open ${site.name}: ${site.url}`, "", why, `Turn alerts off: ${offUrl}`].filter((x) => x !== "").join("\n"),
    html: `<div style="font-family:system-ui,-apple-system,Segoe UI,sans-serif;font-size:14px;line-height:1.5;color:#18181b;max-width:560px">${a.html}${s.html}${b.html}`
      + `<p style="margin:20px 0 0"><a href="${esc(site.url)}">Open ${esc(site.name)}</a></p>`
      + `<p style="margin:20px 0 0;font-size:12px;color:#71717a">${esc(why)} <a href="${esc(offUrl)}">Turn alerts off</a>.</p></div>`,
  };
}

async function mapLimit(items, limit, fn) {
  let next = 0;
  const worker = async () => { while (next < items.length) await fn(items[next++]); };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
}

// ---- the run ------------------------------------------------------------------
// deps:
//   db.optedIn()                     -> [{ account_id, settings }]
//   db.email(accountId)              -> address or null
//   db.profiles(accountId)           -> [{ id, kind }]
//   db.books(profileIds, limit)      -> book rows still being waited for
//   db.sent(bookIds)                 -> [{ book_id, kind, sent_at }]
//   db.patchBook(id, patch), db.forget(bookId, kinds)
//   db.claim(rows)                   -> the rows newly recorded, of those given
//   db.release(rows)                 takes those records back
//   availability(cardKey, title, author, kind) -> the library's answer
//   send({ from, to, subject, html, text, replyTo, offUrl }) -> resolves when accepted
//   secret: keys the unsubscribe link; siteUrl(kind) for it.
// Returns counts only: { accounts, checked, emails, alerts, failed }.
export async function runAlerts({ db, availability, send, secret, now = () => new Date() }) {
  const out = { accounts: 0, checked: 0, emails: 0, alerts: 0, failed: 0 };
  for (const row of await db.optedIn()) {
    if (out.emails >= MAX_EMAILS) break;
    if (row.settings?.alerts !== true) continue;
    const cards = cardsFromPrefs(row.settings);
    if (!cards.length) continue;
    out.accounts++;
    try {
      const profiles = await db.profiles(row.account_id);
      if (!profiles.length) continue;
      const kindOf = new Map(profiles.map((p) => [p.id, p.kind ?? "audiobook"]));
      const books = await db.books(profiles.map((p) => p.id), MAX_BOOKS);
      if (!books.length) continue;
      const already = new Map((await db.sent(books.map((b) => b.id))).map((r) => [`${r.book_id}:${r.kind}`, r.sent_at ?? ""]));

      const fresh = []; // { book, kind, card, site }
      await mapLimit(books, CONCURRENCY, async (book) => {
        const kind = kindOf.get(book.profile_id) ?? "audiobook";
        const answers = await Promise.all(cards.map((card) =>
          availability(card.key, book.title, book.author, kind).then((avail) => ({ card, avail }), () => ({ card, avail: null }))));
        const verdict = judge(book, answers, cards, now().getTime());
        if (!verdict) return; // no library answered: nothing is known
        out.checked++;
        await db.patchBook(book.id, { ...verdict.patch, libby_checked_at: now().toISOString() }).catch(() => {});
        const alert = verdict.alert;
        // What no longer holds is forgotten, so the next time is told: a copy
        // on the shelf when there is none, a shorter wait when that hold is
        // over. A wait drifting back up is not enough: it would drop again
        // and be told twice.
        const over = (k) => (k === "wait_drop"
          ? !hasHold(book) || already.get(`${book.id}:${k}`).slice(0, 10) < book.hold_date
          : !alert || alert.kind === "wait_drop");
        const had = ["available", "hold_ready", "wait_drop"].filter((k) => already.has(`${book.id}:${k}`));
        const gone = had.filter(over);
        if (gone.length) await db.forget(book.id, gone).catch(() => {});
        if (alert && (!had.includes(alert.kind) || gone.includes(alert.kind))) fresh.push({ book, ...alert, site: kind });
      });
      if (!fresh.length) continue;

      const to = await db.email(row.account_id);
      if (!to) continue;
      for (const kind of Object.keys(SITES)) {
        const found = fresh.filter((f) => f.site === kind);
        if (!found.length || out.emails >= MAX_EMAILS) continue;
        let claimed;
        try {
          claimed = await db.claim(found.map((i) => ({ book_id: i.book.id, kind: i.kind })));
        } catch {
          out.failed++; // not recorded, so not sent: tomorrow's run tries again
          continue;
        }
        const mine = new Set(claimed.map((r) => `${r.book_id}:${r.kind}`));
        const items = found.filter((i) => mine.has(`${i.book.id}:${i.kind}`));
        if (!items.length) continue; // another run has them
        const site = SITES[kind];
        const offUrl = `${site.url}/api/alerts?off=${offToken(row.account_id, secret)}`;
        const mail = composeEmail({ site, kind, items, several: cards.length > 1, offUrl });
        try {
          await send({ from: site.from, to, replyTo: REPLY_TO, offUrl, ...mail });
          out.emails++;
          out.alerts += items.length;
        } catch {
          out.failed++;
          // Not sent: take the record back so tomorrow's run tries again. Worth
          // a second go, as a record left behind would silence these books
          // until they next come free.
          await db.release(claimed).catch(() => db.release(claimed)).catch(() => {});
        }
      }
    } catch {
      out.failed++; // one account's trouble must not stop the rest
    }
  }
  return out;
}

// ---- the real outside world ----------------------------------------------------
export function supabaseDb(supabaseUrl, secret, fetchImpl = fetch) {
  const headers = { apikey: secret, Authorization: `Bearer ${secret}`, "Content-Type": "application/json" };
  const rest = async (path, init = {}) => {
    const r = await fetchImpl(`${supabaseUrl}/rest/v1/${path}`, { ...init, headers: { ...headers, ...(init.headers ?? {}) } });
    if (!r.ok) throw new Error(`Database request failed (${r.status})`);
    return r.status === 204 ? null : r.json().catch(() => null);
  };
  const list = (ids) => `(${ids.map((id) => `"${id}"`).join(",")})`;
  return {
    optedIn: () => rest("user_settings?select=account_id,settings&settings->>alerts=eq.true&limit=1000"),
    email: async (id) => (await rest(`accounts?select=email&id=eq.${id}`))?.[0]?.email ?? null,
    profiles: (id) => rest(`profiles?select=id,kind&account_id=eq.${id}`),
    books: (profileIds, limit) => rest(
      `books?select=id,profile_id,title,author,status,hold_date,hold_weeks,hold_card`
      + `&profile_id=in.${list(profileIds)}&is_series=is.false&status=in.(wanttoread,recommended)`
      // Held books first, so the cap never drops one; then the newest.
      + `&order=hold_date.desc.nullslast,created_at.desc&limit=${limit}`),
    sent: (bookIds) => rest(`book_alerts?select=book_id,kind,sent_at&book_id=in.${list(bookIds)}`),
    patchBook: (id, patch) => rest(`books?id=eq.${id}`, { method: "PATCH", body: JSON.stringify(patch), headers: { Prefer: "return=minimal" } }),
    // ignore-duplicates with return=representation: only new rows come back.
    // An unreadable reply must fail, not pass for "none were new".
    claim: async (rows) => {
      const added = await rest("book_alerts?on_conflict=book_id,kind&select=book_id,kind", {
        method: "POST", body: JSON.stringify(rows), headers: { Prefer: "return=representation,resolution=ignore-duplicates" },
      });
      if (!Array.isArray(added)) throw new Error("Database reply was not readable");
      return added;
    },
    release: async (rows) => {
      for (const kind of new Set(rows.map((r) => r.kind))) {
        const ids = rows.filter((r) => r.kind === kind).map((r) => r.book_id);
        await rest(`book_alerts?kind=eq.${kind}&book_id=in.${list(ids)}`, { method: "DELETE", headers: { Prefer: "return=minimal" } });
      }
    },
    forget: (bookId, kinds) => rest(`book_alerts?book_id=eq.${bookId}&kind=in.(${kinds.join(",")})`, { method: "DELETE", headers: { Prefer: "return=minimal" } }),
    // For the unsubscribe link: the one setting, merged in the database.
    setAlerts: (accountId, on) => rest("rpc/merge_user_settings", {
      method: "POST", body: JSON.stringify({ p_account: accountId, p_patch: { alerts: on } }),
    }),
  };
}

// Resend's send endpoint. The List-Unsubscribe pair is what lets a mail app
// show its own unsubscribe button and use it with one POST.
//
// No answer, or a 5xx, doesn't say whether the email went, so it is asked once
// more with the same Idempotency-Key: Resend sends one email per key (kept 24
// hours). A 409 on that second ask means the first is already being handled.
export function resendSender(apiKey, fetchImpl = fetch) {
  return async ({ from, to, subject, html, text, replyTo, offUrl }) => {
    const request = {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json", "Idempotency-Key": randomUUID() },
      body: JSON.stringify({
        from, to: [to], subject, html, text, reply_to: replyTo,
        headers: { "List-Unsubscribe": `<${offUrl}>`, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" },
      }),
    };
    const first = await fetchImpl("https://api.resend.com/emails", request).catch(() => null);
    if (first && first.status < 500) {
      if (!first.ok) throw new Error(`Mail provider refused the message (${first.status})`);
      return;
    }
    const r = await fetchImpl("https://api.resend.com/emails", request);
    if (!r.ok && r.status !== 409) throw new Error(`Mail provider refused the message (${r.status})`);
  };
}

// ---- the unsubscribe page (api/alerts.js) ---------------------------------------
// GET shows a button; only POST changes anything, so a mail scanner that
// follows links cannot turn someone's alerts off. A mail app's one-click
// unsubscribe arrives as a POST to the same address.
const page = (title, body) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${esc(title)}</title></head>`
  + `<body style="font-family:system-ui,-apple-system,Segoe UI,sans-serif;max-width:420px;margin:15vh auto;padding:0 20px;color:#18181b"><h1 style="font-size:20px">${esc(title)}</h1>${body}</body></html>`;

export async function handleAlertsOff(req, res, { secret, db }) {
  const reply = (status, html) => {
    res.statusCode = status;
    res.setHeader("Content-Type", "text/html; charset=utf-8");
    res.setHeader("Cache-Control", "no-store");
    res.end(html);
  };
  if (!secret) return reply(500, page("Alerts", "<p>This page is not set up.</p>"));
  const url = new URL(req.url, "http://x");
  const token = url.searchParams.get("off");
  const accountId = readOffToken(token, secret);
  if (!accountId) return reply(400, page("That link is not valid", "<p>Turn alerts off in Settings instead.</p>"));
  if (req.method === "POST") {
    try {
      await db.setAlerts(accountId, false);
      return reply(200, page("Alerts are off", "<p>You won't get these emails again. You can turn them back on in Settings.</p>"));
    } catch {
      return reply(502, page("That didn't work", "<p>Try again in a minute, or turn alerts off in Settings.</p>"));
    }
  }
  return reply(200, page("Turn email alerts off?",
    `<form method="post" action="/api/alerts?off=${esc(token)}"><button style="font:inherit;padding:10px 16px;border-radius:8px;border:0;background:#18181b;color:#fff;cursor:pointer">Turn alerts off</button></form>`));
}
