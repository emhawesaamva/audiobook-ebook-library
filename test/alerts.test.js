// Alerts: who is emailed about what, once, and how the link that turns them
// off is made and checked. Runs with no database, library or mail provider.
import test from "node:test";
import assert from "node:assert/strict";
import {
  runAlerts, judge, waitDrop, composeEmail, offToken, readOffToken, handleAlertsOff, supabaseDb, resendSender,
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
function world({ settings = { alerts: true, libby_cards: cards }, books = [], sent = [], shelf = {}, failSend = false, failClaim = false, taken = [], email = "reader@example.com" } = {}) {
  const log = { patched: [], recorded: [], released: [], forgotten: [], mails: [], asked: 0 };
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
        // taken: rows another run recorded after this one read `sent`.
        claim: async (rows) => {
          if (failClaim) throw new Error("database down");
          const added = rows.filter((r) => !taken.includes(r.book_id));
          log.recorded.push(...added);
          return added;
        },
        release: async (rows) => {
          log.released.push(...rows);
          log.recorded = log.recorded.filter((x) => !rows.some((r) => r.book_id === x.book_id && r.kind === x.kind));
        },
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
  assert.deepEqual(out, { accounts: 1, checked: 3, emails: 1, alerts: 2, new_books: 0, failed: 0 });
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

test("a hold's wait has dropped sharply at half or less, and two weeks less, of what was left", () => {
  const now = new Date("2026-12-28T15:00:00").getTime();
  const hold = (weeks) => want("h", { hold_date: "2026-12-28", hold_weeks: weeks });
  const at = (waitDays, extra = {}) => ({ owned: true, available: false, waitDays, ...extra });
  assert.deepEqual(waitDrop(hold(8), at(28), now), { days: 28, left: 56 });
  assert.equal(waitDrop(hold(8), at(29), now), null);       // not half
  assert.equal(waitDrop(hold(3), at(8), now), null);        // half, but under two weeks less
  assert.deepEqual(waitDrop(hold(4), at(14), now), { days: 14, left: 28 });
  assert.equal(waitDrop(hold(8), at(null), now), null);     // no estimate is not zero days
  assert.equal(waitDrop(hold(8), at(5, { owned: false }), now), null);
  assert.equal(waitDrop(want("w"), at(5), now), null);      // no hold
  // Judged at the hold's own card, and a copy on the shelf outranks it.
  const answers = (spl, kcls) => [{ card: cards[0], avail: spl }, { card: cards[1], avail: kcls }];
  const h = { ...hold(10), hold_card: "spl" };
  assert.equal(judge(h, answers(at(70), at(7)), cards, now).alert, null);
  assert.deepEqual(judge(h, answers(at(21), at(70)), cards, now).alert, { kind: "wait_drop", card: cards[0], days: 21, left: 70 });
  assert.equal(judge(h, answers(SHELF, at(7)), cards, now).alert.kind, "hold_ready");
});

test("a shorter wait is told once a hold, however it moves after", async () => {
  // Now is 2026-12-28; ten weeks from 2026-12-20 leaves about nine.
  const book = want("h", { hold_date: "2026-12-20", hold_weeks: 10, hold_card: "spl" });
  const days = (n) => ({ "spl:Book h": { owned: true, available: false, waitDays: n } });
  const told = (sent_at) => [{ book_id: "h", kind: "wait_drop", sent_at }];

  const first = world({ books: [book], shelf: days(14) });
  assert.equal((await runAlerts(first.deps)).alerts, 1);
  assert.equal(first.log.mails[0].subject, "Your hold on Book h may come sooner");
  assert.match(first.log.mails[0].text, /at Seattle: about 2 weeks for a new hold today; yours had about 9 weeks left/);

  for (const n of [14, 60]) { // still short, or back up: neither sent nor forgotten
    const again = world({ books: [book], shelf: days(n), sent: told("2026-12-27T15:00:00Z") });
    assert.equal((await runAlerts(again.deps)).emails, 0);
    assert.deepEqual(again.log.forgotten, []);
  }
  // Told about an earlier hold: this one is new.
  const newer = world({ books: [book], shelf: days(14), sent: told("2026-12-01T15:00:00Z") });
  assert.equal((await runAlerts(newer.deps)).alerts, 1);
  // The hold is over: forgotten.
  const over = world({ books: [want("h")], sent: told("2026-12-27T15:00:00Z") });
  await runAlerts(over.deps);
  assert.deepEqual(over.log.forgotten, ["h"]);
});

test("the subject counts each kind of news", () => {
  const item = (kind) => ({ book: { title: "T" }, kind, card: cards[0], days: 5, left: 40 });
  const subject = (...kinds) => composeEmail({ site: SITES.audiobook, kind: "audiobook", items: kinds.map(item), several: false, offUrl: "x" }).subject;
  assert.equal(subject("hold_ready", "wait_drop", "available"), "1 hold may be ready, 1 hold may come sooner, and 1 book you want can be borrowed");
  assert.equal(subject("wait_drop", "wait_drop"), "2 of your holds may come sooner");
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
  assert.deepEqual(refused.log.released, [{ book_id: "a", kind: "available" }]);
});

test("a book that cannot be recorded is not emailed, so it cannot be emailed twice", async () => {
  const w = world({ books: [want("a")], shelf: { "spl:Book a": SHELF }, failClaim: true });
  const out = await runAlerts(w.deps);
  assert.deepEqual(w.log.mails, []);
  assert.deepEqual([out.emails, out.failed], [0, 1]);
});

test("two runs at once: each book goes out from the run that recorded it", async () => {
  const shelf = { "spl:Book a": SHELF, "spl:Book b": SHELF };
  const some = world({ books: [want("a"), want("b")], shelf, taken: ["a"] });
  assert.equal((await runAlerts(some.deps)).alerts, 1);
  assert.doesNotMatch(some.log.mails[0].text, /Book a/);
  const none = world({ books: [want("a"), want("b")], shelf, taken: ["a", "b"] });
  assert.deepEqual([(await runAlerts(none.deps)).failed, none.log.mails.length], [0, 0]);
});

test("a send with no clear answer is asked once more under the same key; a refusal is not", async () => {
  const run = async (...replies) => {
    const keys = [];
    const send = resendSender("k", async (_url, init) => {
      keys.push(init.headers["Idempotency-Key"]);
      const status = replies.shift();
      if (!status) throw new Error("timed out");
      return { ok: status < 300, status };
    });
    const ok = await send({ to: "x" }).then(() => true, () => false);
    return { ok, keys };
  };
  for (const [replies, ok] of [[[null, 200], true], [[500, 200], true], [[null, 409], true], [[null, null], false], [[503, 422], false]]) {
    const r = await run(...replies);
    assert.equal(r.ok, ok);
    assert.equal(r.keys.length, 2);
    assert.ok(r.keys[0] && r.keys[0] === r.keys[1]);
  }
  assert.deepEqual([(await run(422)).keys.length, (await run(200)).keys.length], [1, 1]);
  assert.notEqual((await run(200)).keys[0], (await run(200)).keys[0]);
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
  assert.match(seen[0].url, /user_settings\?select=account_id,settings&or=\(settings->>alerts\.eq\.true,settings->>new_books\.eq\.true\)/);
  await db.books(["p1"], 60);
  assert.match(seen[1].url, /is_series=is\.false&status=in\.\(wanttoread,recommended\)/);
  await db.setAlerts(ACCOUNT, false);
  const off = seen.at(-1);
  assert.match(off.url, /\/rpc\/merge_user_settings$/);
  assert.equal(off.init.method, "POST");
  // Only the alert settings are sent; the database keeps the others.
  assert.deepEqual(JSON.parse(off.init.body), { p_account: ACCOUNT, p_patch: { alerts: false, new_books: false } });
  await db.claim([{ book_id: "b1", kind: "available" }]);
  assert.equal(seen.at(-1).init.headers.Prefer, "return=representation,resolution=ignore-duplicates");
  await db.release([{ book_id: "b1", kind: "available" }, { book_id: "b2", kind: "available" }]);
  assert.match(seen.at(-1).url, /book_alerts\?kind=eq\.available&book_id=in\.\("b1","b2"\)$/);
  assert.equal(seen.at(-1).init.method, "DELETE");
  const unreadable = supabaseDb("https://x.supabase.co", "k", async () => ({ ok: true, status: 201, json: async () => { throw new Error("cut off"); } }));
  await assert.rejects(unreadable.claim([{ book_id: "b1", kind: "available" }]), /not readable/);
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
