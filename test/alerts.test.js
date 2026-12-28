// Alerts: who is emailed about what, once, and how the link that turns them
// off is made and checked. Runs with no database, library or mail provider.
import test from "node:test";
import assert from "node:assert/strict";
import {
  runAlerts, judge, composeEmail, offToken, readOffToken, handleAlertsOff, supabaseDb, resendSender,
  SITES, MAX_LISTED,
} from "../api/_lib/alerts-core.js";

const SECRET = "test-secret";
const ACCOUNT = "11111111-1111-4111-8111-111111111111";
const cards = [{ key: "spl", name: "Seattle", limit: null }, { key: "kcls", name: "King County", limit: null }];
const SHELF = { owned: true, available: true };
const WAIT = { owned: true, available: false, waitDays: 20 };
const want = (id, extra = {}) => ({ id, profile_id: "p1", title: `Book ${id}`, author: "A. Writer", status: "wanttoread", ...extra });
const held = (id, hold_card = null) => want(id, { hold_date: "2026-12-01", hold_weeks: 6, hold_card });

test("a wanted book alerts when any card has it; a held book only when the hold's own card does", () => {
  const at = (spl, kcls) => [{ card: cards[0], avail: spl }, { card: cards[1], avail: kcls }];
  assert.deepEqual(judge(want("a"), at(WAIT, SHELF), cards).alert, { kind: "available", card: cards[1] });
  assert.equal(judge(want("a"), at(WAIT, { owned: false }), cards).alert, null);
  assert.equal(judge(held("h", "spl"), at(WAIT, SHELF), cards).alert, null);
  assert.deepEqual(judge(held("h", "kcls"), at(WAIT, SHELF), cards).alert, { kind: "hold_ready", card: cards[1] });
  // A hold from before cards belongs to the first.
  assert.equal(judge(held("h"), at(SHELF, WAIT), cards).alert.card.key, "spl");
  // The availability to cache is the best across cards either way.
  assert.deepEqual(judge(held("h", "spl"), at(WAIT, SHELF), cards).patch, { libby_state: "available", libby_wait_days: 0, libby_card: "kcls" });
  // No library answered: nothing is known, nothing is said.
  assert.equal(judge(want("a"), at(null, null), cards), null);
});

// A fake world: one account, its books, and what the libraries say.
function world({ settings = { alerts: true, libby_cards: cards }, books = [], sent = [], shelf = {}, failSend = false, email = "reader@example.com" } = {}) {
  const log = { patched: [], recorded: [], forgotten: [], mails: [], asked: 0 };
  return {
    log,
    deps: {
      secret: SECRET,
      now: () => new Date("2026-12-28T15:00:00Z"),
      db: {
        optedIn: async () => [{ account_id: ACCOUNT, settings }],
        email: async () => email,
        profiles: async () => [{ id: "p1", kind: "audiobook" }, { id: "p2", kind: "ebook" }],
        books: async () => books,
        sent: async () => sent,
        patchBook: async (id, patch) => { log.patched.push([id, patch]); },
        record: async (rows) => { log.recorded.push(...rows); },
        forget: async (id) => { log.forgotten.push(id); },
      },
      // shelf: { "<card>:<title>": answer }; anything else has a wait.
      availability: async (card, title) => {
        log.asked++;
        const a = shelf[`${card}:${title}`];
        if (a === "down") throw new Error("library unreachable");
        return a ?? WAIT;
      },
      send: async (mail) => { if (failSend) throw new Error("refused"); log.mails.push(mail); },
    },
  };
}

test("one email lists what is newly available, and each book is recorded as told", async () => {
  const w = world({
    books: [want("a"), want("b"), held("h", "kcls")],
    shelf: { "kcls:Book a": SHELF, "kcls:Book h": SHELF },
  });
  const out = await runAlerts(w.deps);
  assert.deepEqual(out, { accounts: 1, checked: 3, emails: 1, alerts: 2, failed: 0 });
  const [mail] = w.log.mails;
  assert.equal(mail.to, "reader@example.com");
  assert.equal(mail.from, SITES.audiobook.from);
  assert.equal(mail.subject, "1 hold may be ready, and 1 book you want can be borrowed");
  assert.match(mail.text, /Book a, A\. Writer at King County/);
  assert.doesNotMatch(mail.text, /Book b/);
  assert.equal(readOffToken(new URL(mail.offUrl).searchParams.get("off"), SECRET), ACCOUNT);
  const byId = (x, y) => x.book_id.localeCompare(y.book_id);
  assert.deepEqual([...w.log.recorded].sort(byId), [{ book_id: "a", kind: "available" }, { book_id: "h", kind: "hold_ready" }]);
  // Every checked book has its availability cached, with when.
  assert.equal(w.log.patched.length, 3);
  assert.equal(w.log.patched[0][1].libby_checked_at, "2026-12-28T15:00:00.000Z");
});

test("a book already told about is not told again, and is forgotten once it is gone", async () => {
  const w = world({
    books: [want("a"), want("b")],
    sent: [{ book_id: "a", kind: "available" }, { book_id: "b", kind: "available" }],
    shelf: { "spl:Book a": SHELF }, // b is no longer on the shelf
  });
  const out = await runAlerts(w.deps);
  assert.equal(out.emails, 0);
  assert.deepEqual(w.log.mails, []);
  assert.deepEqual(w.log.forgotten, ["b"]);
});

test("alerts off, or no library card, and nothing is asked of anyone", async () => {
  for (const settings of [{ alerts: false, libby_cards: cards }, { alerts: true }, { alerts: "true", libby_cards: cards }]) {
    const w = world({ settings, books: [want("a")], shelf: { "spl:Book a": SHELF } });
    const out = await runAlerts(w.deps);
    assert.equal(out.emails, 0);
    assert.equal(w.log.asked, 0);
  }
});

test("a library that cannot be reached says nothing; a refused email records nothing", async () => {
  const down = world({ books: [want("a")], sent: [{ book_id: "a", kind: "available" }], shelf: { "spl:Book a": "down", "kcls:Book a": "down" } });
  assert.equal((await runAlerts(down.deps)).checked, 0);
  assert.deepEqual(down.log.forgotten, []); // not forgotten on a failed check
  assert.deepEqual(down.log.patched, []);

  const refused = world({ books: [want("a")], shelf: { "spl:Book a": SHELF }, failSend: true });
  const out = await runAlerts(refused.deps);
  assert.deepEqual([out.emails, out.failed], [0, 1]);
  assert.deepEqual(refused.log.recorded, []); // so tomorrow tries again
});

test("ebooks go out from StoryLib, in an email of their own", async () => {
  const w = world({
    books: [want("a"), want("e", { profile_id: "p2" })],
    shelf: { "spl:Book a": SHELF, "spl:Book e": SHELF },
  });
  await runAlerts(w.deps);
  assert.deepEqual(w.log.mails.map((m) => m.from).sort(), [SITES.audiobook.from, SITES.ebook.from].sort());
  const story = w.log.mails.find((m) => m.from === SITES.ebook.from);
  assert.match(story.offUrl, /^https:\/\/storylib\.io\/api\/alerts\?off=/);
  assert.match(story.text, /Book e/);
  assert.doesNotMatch(story.text, /Book a/);
});

test("the email escapes what it is given and caps a long list", () => {
  const items = Array.from({ length: MAX_LISTED + 4 }, (_, i) => ({ book: { title: `T${i} <b>&`, author: "A" }, kind: "available", card: cards[0] }));
  const mail = composeEmail({ site: SITES.audiobook, kind: "audiobook", items, several: false, offUrl: "https://audiolib.io/api/alerts?off=x" });
  assert.equal(mail.subject, `${items.length} books you want are available to borrow`);
  assert.match(mail.html, /T0 &lt;b&gt;&amp;/);
  assert.doesNotMatch(mail.html, /<b>&/);
  assert.match(mail.text, /and 4 more/);
  assert.doesNotMatch(mail.text, / at Seattle/); // one card: no need to name it
  const one = composeEmail({ site: SITES.audiobook, kind: "audiobook", items: [{ book: { title: "Dune" }, kind: "hold_ready", card: cards[0] }], several: true, offUrl: "x" });
  assert.equal(one.subject, "Your hold on Dune may be ready");
});

test("the link that turns alerts off cannot be made without the secret", () => {
  const token = offToken(ACCOUNT, SECRET);
  assert.equal(readOffToken(token, SECRET), ACCOUNT);
  assert.equal(readOffToken(token, "another-secret"), null);
  assert.equal(readOffToken(`22222222-2222-4222-8222-222222222222.${token.split(".")[1]}`, SECRET), null);
  for (const bad of [null, "", ACCOUNT, `${ACCOUNT}.zz`, "x.y.z"]) assert.equal(readOffToken(bad, SECRET), null);
});

function fakeRes() {
  return { statusCode: 200, headers: {}, body: "", setHeader(k, v) { this.headers[k] = v; }, end(b) { this.body = b; } };
}

test("opening the link changes nothing; only the button, or a mail app's one click, does", async () => {
  const calls = [];
  const db = { setAlerts: async (id, on) => { calls.push([id, on]); return true; } };
  const url = `/api/alerts?off=${offToken(ACCOUNT, SECRET)}`;

  const get = fakeRes();
  await handleAlertsOff({ method: "GET", url }, get, { secret: SECRET, db });
  assert.equal(get.statusCode, 200);
  assert.match(get.body, /<form method="post"/);
  assert.deepEqual(calls, []);
  assert.equal(get.headers["Cache-Control"], "no-store");

  const post = fakeRes();
  await handleAlertsOff({ method: "POST", url }, post, { secret: SECRET, db });
  assert.match(post.body, /Alerts are off/);
  assert.deepEqual(calls, [[ACCOUNT, false]]);

  const bad = fakeRes();
  await handleAlertsOff({ method: "POST", url: "/api/alerts?off=nope" }, bad, { secret: SECRET, db });
  assert.equal(bad.statusCode, 400);
  assert.equal(calls.length, 1);
});

test("the database and mail adapters ask for what they should, and nothing carries the key in a URL", async () => {
  const seen = [];
  const fetchImpl = async (url, init) => {
    seen.push({ url: String(url), init });
    return { ok: true, status: 200, json: async () => [{ settings: { alerts: true, libby_key: "spl" }, email: "reader@example.com" }] };
  };
  const db = supabaseDb("https://x.supabase.co", "service-key", fetchImpl);
  await db.optedIn();
  assert.match(seen[0].url, /user_settings\?select=account_id,settings&settings->>alerts=eq\.true/);
  await db.books(["p1"], 60);
  assert.match(seen[1].url, /is_series=is\.false&status=in\.\(wanttoread,recommended\)/);
  await db.setAlerts(ACCOUNT, false);
  const off = seen.at(-1);
  assert.match(off.url, /\/rpc\/merge_user_settings$/);
  assert.equal(off.init.method, "POST");
  // Only alerts is sent; the database keeps the other settings.
  assert.deepEqual(JSON.parse(off.init.body), { p_account: ACCOUNT, p_patch: { alerts: false } });
  assert.ok(seen.every((s) => !s.url.includes("service-key")));

  const mails = [];
  const send = resendSender("mail-key", async (url, init) => { mails.push({ url, init }); return { ok: true, status: 200 }; });
  await send({ from: "AudioLib <alerts@audiolib.io>", to: "reader@example.com", subject: "s", html: "<p>h</p>", text: "t", replyTo: "hello@storylib.io", offUrl: "https://audiolib.io/api/alerts?off=x" });
  const body = JSON.parse(mails[0].init.body);
  assert.equal(mails[0].url, "https://api.resend.com/emails");
  assert.deepEqual(body.to, ["reader@example.com"]);
  assert.equal(body.headers["List-Unsubscribe"], "<https://audiolib.io/api/alerts?off=x>");
  assert.equal(body.headers["List-Unsubscribe-Post"], "List-Unsubscribe=One-Click");
  await assert.rejects(resendSender("k", async () => ({ ok: false, status: 422 }))({ to: "x" }), /refused/);
});
