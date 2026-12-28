// Comprehensive functional E2E coverage for AudioLib.io.
// Self-provisions a fresh test account, stubs the two paid/external APIs
// (Claude at /v1/messages and Audible at /api/metadata) so the run is fast,
// free, and deterministic, then exercises every practical user flow with
// assertions. Set USE_REAL_AI=1 to hit the real APIs instead.
//
// Requires: dev server on :5173 and .env with Supabase + Anthropic keys.
// Run: node scripts/ui-test/coverage.mjs
//
// OUT OF SCOPE (cannot be automated reliably / safely, verified by other means):
//   - Google OAuth sign-in (external provider)
//   - Email-confirmation signup completion + password-reset emails (need inbox)
//   - Live Audible search-prefill & metadata refresh (external; mobile-audit covers live)
//   - Live Claude recommendations (covered by test/ai-live.test.js + USE_REAL_AI here)
import { chromium } from "playwright";
import { mkdirSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { authAdmin, findUserByEmail, assertNotProduction, rest } from "../common.js";
import { captureContextOptions, captureLaunchOptions, setupCapture, captureStep } from "./capture.mjs";
import { checkStoryLibPage, report as reportBrandChecks } from "./brand-checks.mjs";

assertNotProduction("the E2E coverage suite");

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SHOTS = path.join(__dirname, "shots", "coverage");
const FIXTURES = path.join(__dirname, "fixtures");
mkdirSync(SHOTS, { recursive: true });
mkdirSync(FIXTURES, { recursive: true });

const BASE = process.env.UI_TEST_BASE || "http://localhost:5173";
// UI_TEST_BRAND=storylib runs the suite as StoryLib (plan R1-04): the first
// navigation carries ?app=<brand>, which the app remembers for the tab.
const BRAND = process.env.UI_TEST_BRAND || "audiolib";
const FIRST_URL = process.env.UI_TEST_BRAND ? `${BASE}/?app=${encodeURIComponent(BRAND)}` : BASE;
const BRAND_NAME = { audiolib: "AudioLib", storylib: "StoryLib" }[BRAND] ?? BRAND;
// Copy the app shows comes from the active kind's strings (plan R6-06), so
// both brands' runs look for their own words.
const { brandConfig } = await import("../../src/brand/index.js");
const { kindConfig } = await import("../../src/kinds/index.js");
const KIND = kindConfig(brandConfig(BRAND).defaultKind);
const S = KIND.strings;
const EMAIL = "coverage-test@library-integration.test";
const PASSWORD = "coverage-test-1234";
const STUB = process.env.USE_REAL_AI !== "1";

const results = [];
const consoleErrors = [];
let current = "startup";
let fatal = null; // set when the suite body throws, so the report can exit non-zero

async function step(name, fn) {
  current = name;
  console.log(`\n=== ${name} ===`);
  try {
    await fn();
    results.push({ name, status: "PASS" });
    console.log("  PASS");
    await captureStep(page, name);
    if (BRAND === "storylib") await checkStoryLibPage(page, name);
  } catch (e) {
    results.push({ name, status: "FAIL", detail: e.message.split("\n")[0] });
    console.log(`  FAIL: ${e.message.split("\n")[0]}`);
    // The locator a timeout was waiting for is on a later line.
    const waiting = e.message.split("\n").find((l) => /waiting for/.test(l));
    if (waiting) console.log(`    ${waiting.trim()}`);
    await page.screenshot({ path: path.join(SHOTS, `FAIL-${name}.png`), fullPage: true }).catch(() => {});
    // Self-recover: a step that bailed mid-flow may have left a modal open, which
    // would cascade into every later step. Close any stray dialog before moving on.
    await page.keyboard.press("Escape").catch(() => {});
    await page.keyboard.press("Escape").catch(() => {});
    await page.waitForTimeout(200);
  }
}

// ---- canned external responses ----
const msg = (text) => ({
  status: 200, contentType: "application/json",
  body: JSON.stringify({
    id: "msg_stub", type: "message", role: "assistant", model: "claude-haiku-4-5-20251001",
    content: [{ type: "text", text }], stop_reason: "end_turn", usage: { input_tokens: 1, output_tokens: 1 },
  }),
});
// The stubbed model's picks. Return several so that after the auto-recommender
// consumes a couple into the library, the manual query still has fresh ones to
// display. NOT_IN_CATALOGUE is one the stubbed catalogue doesn't have: the
// app checks every pick there (src/lib/recommend.js) and must drop it.
const NOT_IN_CATALOGUE = "A Fire Upon the Deep";
const REC_TITLES = [
  ["Leviathan Wakes", "James S. A. Corey"], [NOT_IN_CATALOGUE, "Vernor Vinge"],
  ["Hyperion", "Dan Simmons"], ["A Memory Called Empire", "Arkady Martine"],
  ["The Long Way to a Small, Angry Planet", "Becky Chambers"], ["Ancillary Justice", "Ann Leckie"],
];
const STUB_NARRATOR = "Stubbed Narrator";
const LIMIT_NARRATOR = "Limit Narrator";
// The default catalogue stub: nothing, except for a lookup of one of the
// model's picks, which the kind's own catalogue answers with that book.
const SHELF_AUTHOR = "Adored Author";
const SHELF_BOOK = "A Shelf Stub Book";
function stubMetadata(url) {
  const u = new URL(url);
  // The catalogue's listing for one author (the Recommend tab's shelves).
  if (u.searchParams.get("by") === "author" && u.searchParams.get("name") === SHELF_AUTHOR) {
    const ebook = u.searchParams.get("kind") === "ebook";
    return {
      source: ebook ? "google_books" : "audible",
      results: [
        { title: "Loved Stub", author: SHELF_AUTHOR, asin: null },   // on the shelf already: not listed
        { title: SHELF_BOOK, author: SHELF_AUTHOR, asin: ebook ? null : "B0SHELF1", narrator: ebook ? null : STUB_NARRATOR,
          duration_minutes: ebook ? null : 480, page_count: ebook ? 250 : null, cover_url: null, year: 2020, series: null,
          public_rating: { average: 4.2, count: 300, polarizing: false } },
      ],
    };
  }
  // The narrator limit asks what a named narrator has read: one of the
  // model's picks, in an edition only this listing has.
  if (u.searchParams.get("by") === "narrator") {
    return {
      source: "audible",
      results: u.searchParams.get("name") !== LIMIT_NARRATOR ? [] : [
        { title: "Ancillary Justice", author: "Ann Leckie", asin: "B0LIMIT1", narrator: LIMIT_NARRATOR, duration_minutes: 700, cover_url: null, year: 2009, series: null, public_rating: null },
      ],
    };
  }
  const q = (u.searchParams.get("q") ?? "").toLowerCase();
  const hit = u.searchParams.has("libby") || u.searchParams.has("series")
    ? null
    : REC_TITLES.find(([t]) => t !== NOT_IN_CATALOGUE && q.startsWith(t.toLowerCase()));
  if (!hit) return { results: [] };
  const ebook = u.searchParams.get("kind") === "ebook";
  const [title, author] = hit;
  return {
    source: ebook ? "google_books" : "audible",
    results: [{
      title, author, year: 2015, cover_url: null, isbn: null, genre: "Science Fiction", subgenre: "Space Opera",
      asin: ebook ? null : `B0STUB${REC_TITLES.indexOf(hit)}`,
      narrator: ebook ? null : STUB_NARRATOR, duration_minutes: ebook ? null : 600, page_count: ebook ? 320 : null,
      description: "A stubbed catalogue description.", public_rating: { average: 4.4, count: 1200, polarizing: false },
      series: null,
    }],
  };
}
function stubClaude(postData) {
  const p = postData || "";
  if (/recommendation engine/i.test(p)) {
    const titles = REC_TITLES;
    return msg(JSON.stringify({
      headline: "Great picks for you!",
      recommendations: titles.map(([title, author]) => ({ title, author, year: "2015", why: "Epic space opera.", similarity: "most like: Dune", genre: "Science Fiction", subgenre: "Space Opera" })),
      note: "",
    }));
  }
  if (/structured list of books/i.test(p))
    return msg(JSON.stringify({ books: [{ title: "The Martian", author: "Andy Weir", status: "read" }, { title: "Recursion", author: "Blake Crouch", status: null }], note: "" }));
  if (/map the columns/i.test(p))
    return msg(JSON.stringify({
      mapping: { title: "Book Name", author: "Penned By", status: "My Shelf", rating: "Stars", series_title: "Saga", series_position: "Vol" },
      statusMap: { finished: "read", reading: "reading", tbr: "wanttoread" }, note: "",
    }));
  if (/fix malformed/i.test(p)) return msg(JSON.stringify({ rows: [] }));
  return msg(JSON.stringify({ note: "" }));
}

// ---- AI-mapped import fixture (unknown headers + a 2-volume series) ----
const UNKNOWN_CSV = [
  "Book Name,Penned By,My Shelf,Stars,Saga,Vol",
  "Gardens of the Moon,Steven Erikson,finished,5,Malazan,1",
  "Deadhouse Gates,Steven Erikson,tbr,,Malazan,2",
  "Standalone Pick,Jane Doe,reading,4,,",
].join("\n");
const CSV_PATH = path.join(FIXTURES, "coverage-unknown.csv");
writeFileSync(CSV_PATH, UNKNOWN_CSV);

// ---- "Update" re-import fixture (recognized Goodreads format that overlaps
// the library) -> exercises the diff/UpdateConfirm flow. Re-lists two books
// already added via paste import (Recursion currently want-to-read; The Martian
// already read & unchanged) plus one brand-new title. Expect: 1 new, 1 changed.
const UPDATE_CSV = [
  "Title,Author,My Rating,Exclusive Shelf,Date Read,Average Rating",
  "Recursion,Blake Crouch,,read,2026/02/01,4.10",
  "The Martian,Andy Weir,,read,,",
  "The Three-Body Problem,Cixin Liu,,to-read,,",
].join("\n");
const UPDATE_CSV_PATH = path.join(FIXTURES, "coverage-update-goodreads.csv");
writeFileSync(UPDATE_CSV_PATH, UPDATE_CSV);

// ---- account ----
async function resetAccount() {
  const u = await findUserByEmail(EMAIL);
  if (u) await authAdmin(`users/${u.id}`, { method: "DELETE" });
  await authAdmin("users", { method: "POST", body: { email: EMAIL, password: PASSWORD, email_confirm: true } });
}

const browser = await chromium.launch({ channel: "chrome", headless: true, ...captureLaunchOptions });
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true, ...captureContextOptions });
const page = await ctx.newPage();
await setupCapture(page);
page.setDefaultTimeout(20000);
page.on("console", (m) => { if (m.type() === "error") consoleErrors.push(`[${current}] ${m.text().slice(0, 200)}`); });
page.on("pageerror", (e) => consoleErrors.push(`[${current}] PAGEERROR ${String(e).slice(0, 200)}`));

if (STUB) {
  await page.route("**/v1/messages", (r) => r.fulfill(stubClaude(r.request().postData())));
  await page.route("**/api/metadata**", (r) => r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(stubMetadata(r.request().url())) }));
  console.log("external APIs STUBBED (USE_REAL_AI=1 to run live)");
} else {
  // Forcing real AI in tests uses Gemini, not Anthropic — tag each AI request so
  // the proxy skips Anthropic entirely (see api/_lib/messages-core.js).
  await page.route("**/v1/messages", (r) =>
    r.continue({ headers: { ...r.request().headers(), "x-force-gemini": "1" } }));
  console.log("live AI forced via GEMINI");
}

// Outbound links (Libby, Audible, Goodreads) are target=_blank. Clicking one
// spawns a real tab that would try to load an external site; discard it so the
// suite stays offline and deterministic. The click still registers, which is
// what the hold prompt keys off.
ctx.on("page", (p) => p.close().catch(() => {}));

// The one-time "This book is on Audible" promo pops up asynchronously after the
// first add and overlays everything. Auto-dismiss it (permanently, via "Already
// a subscriber") whenever it appears so it never blocks a later action.
await page.addLocatorHandler(
  page.getByRole("button", { name: S["promo.subscriber"] }),
  async (btn) => { await btn.click(); }
);

// ---- helpers ----
const addBtn = () => page.getByRole("button", { name: "Add", exact: true }).first();
async function openSettings() {
  if (await page.getByText("Import & export").isVisible().catch(() => false)) return;
  await page.locator('button[aria-label="Settings"]').click();
  await page.getByText("Import & export").waitFor({ state: "visible" });
}
async function dismissWizard() {
  const skip = page.getByRole("button", { name: /Skip & explore|Finish/ });
  if (await skip.isVisible().catch(() => false)) { await skip.click().catch(() => {}); await page.waitForTimeout(300); }
  // Wizard is a dialog; Escape closes it if any step is still showing.
  if (await page.getByText(/Name your library|Who's it for|Bring in your books/).isVisible().catch(() => false)) {
    await page.keyboard.press("Escape").catch(() => {});
    await page.waitForTimeout(300);
  }
}
async function fillField(labelStart, value) {
  // Inputs are wrapped in <label> with the field name as leading text.
  await page.evaluate(({ labelStart, value }) => {
    const l = [...document.querySelectorAll("label")].find((x) => x.textContent.trim().startsWith(labelStart));
    const inp = l && (l.querySelector("input,textarea") || l.parentElement.querySelector("input,textarea"));
    if (inp) {
      // Use the setter matching the element type, or calling it throws "Illegal invocation".
      const proto = inp.tagName === "TEXTAREA" ? window.HTMLTextAreaElement.prototype : window.HTMLInputElement.prototype;
      Object.getOwnPropertyDescriptor(proto, "value").set.call(inp, value);
      inp.dispatchEvent(new Event("input", { bubbles: true }));
    }
  }, { labelStart, value });
}
async function addBookManually(title, { status } = {}) {
  await addBtn().click();
  await page.getByPlaceholder("Title, author, or series…").waitFor({ state: "visible" });
  await fillField("Title", title);
  if (status) await page.locator('select:has(option[value="wanttoread"])').first().selectOption(status);
  await page.getByRole("button", { name: "Add", exact: true }).last().click();
  // The Audible promo is auto-dismissed by the addLocatorHandler — no explicit
  // handling (doing both races the handler and hangs on the vanished button).
  await page.getByRole("button", { name: "Done", exact: true }).click().catch(() => {});
  await page.waitForTimeout(400);
}

try {
  await resetAccount();

  // ---------- AUTH ----------
  await step("landing-page", async () => {
    await page.goto(FIRST_URL, { waitUntil: "domcontentloaded" });
    if (!(await page.getByText(BRAND_NAME).first().isVisible())) throw new Error("landing brand not shown");
  });

  await step("signup-form-renders", async () => {
    await page.goto(BASE + "/signin", { waitUntil: "domcontentloaded" });
    await page.locator("input[type=email]").waitFor({ state: "visible" });
    await page.getByRole("button", { name: "Create account", exact: true }).click(); // toggle to signup
    // In signup mode the submit button becomes "Create account" and a back link appears.
    await page.getByText(/Back to sign in/i).waitFor({ state: "visible" });
  });

  await step("forgot-password-form-renders", async () => {
    await page.goto(BASE + "/signin", { waitUntil: "domcontentloaded" });
    await page.locator("input[type=email]").waitFor({ state: "visible" });
    await page.getByText(/Forgot password/i).click(); // toggle to reset
    if (!(await page.getByRole("button", { name: /Reset password/i }).isVisible())) throw new Error("reset submit missing");
  });

  await step("sign-in", async () => {
    await page.goto(BASE + "/signin", { waitUntil: "domcontentloaded" });
    await page.locator("input[type=email]").fill(EMAIL);
    await page.locator("input[type=password]").fill(PASSWORD);
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    await page.getByText("Create your first library").waitFor({ state: "visible", timeout: 30000 });
  });

  // ---------- LIBRARY CREATE + ONBOARDING WIZARD ----------
  await step("create-library", async () => {
    await page.getByPlaceholder("e.g. My Library").fill("Coverage Shelf");
    await page.getByRole("button", { name: "Create library" }).click();
    await page.getByText("Name your library").waitFor({ state: "visible" });
  });

  await step("onboarding-wizard-walk", async () => {
    await page.getByRole("button", { name: "Next" }).click();
    await page.getByText("Who's it for?").waitFor({ state: "visible" });
    await page.getByRole("button", { name: "Next" }).click();
    await page.getByText("Bring in your books").waitFor({ state: "visible" });
    await page.getByRole("button", { name: /Skip & explore|Finish/ }).click();
    await addBtn().waitFor({ state: "visible" });
  });

  // ---------- ADD BOOKS (manual) ----------
  await step("add-book-want", async () => {
    await addBookManually("Dune", { status: "wanttoread" });
    await page.getByText("Dune").first().waitFor({ state: "visible" });
  });

  await step("add-book-with-details-and-rating", async () => {
    await addBtn().click();
    await fillField("Title", "Project Hail Mary");
    await page.locator('select:has(option[value="wanttoread"])').first().selectOption("read");
    // half-star rating: click right half of 5th star
    const stars = page.locator("span.relative.inline-block");
    await stars.last().waitFor({ state: "visible" });
    const box = await stars.nth(4).boundingBox();
    await page.mouse.click(box.x + box.width * 0.8, box.y + box.height / 2);
    // More details -> notes
    await page.getByRole("button", { name: /More details/ }).click().catch(() => {});
    await fillField("Notes", "Loved the narration.");
    await page.getByRole("button", { name: "Add", exact: true }).last().click();
    // Audible promo auto-dismissed by the addLocatorHandler (no explicit handling).
    await page.getByRole("button", { name: "Done", exact: true }).click().catch(() => {});
    await page.getByText("Project Hail Mary").first().waitFor({ state: "visible" });
  });

  // ---------- VIEWS ----------
  await step("view-toggles", async () => {
    for (const v of ["covers", "list", "cards"]) {
      await page.locator(`button[title="${v}"]`).click();
      await page.waitForTimeout(300);
    }
  });

  // Desktop keeps click-through: one click both dismisses the open menu and
  // opens the next card's. (Touch deliberately does not — see the mobile audit's
  // card-menu-dismiss step.) Guards the document-mousedown path in ActionMenu.
  await step("card-menu-switches-between-cards", async () => {
    await page.locator('button[title="cards"]').click();
    await page.waitForTimeout(300);
    const menus = page.locator("[data-book-menu]");
    const card = (t) => page.locator('[data-book-card="book"]').filter({ hasText: t }).first();

    await card("Dune").click();
    await menus.first().waitFor({ state: "visible" });
    if (!(await card("Dune").locator("[data-book-menu]").isVisible()))
      throw new Error("clicking a card did not open its own menu");

    // Near the card's left edge: the grid starts each status on its own row, so
    // this card can sit directly under Dune, whose open menu (hung from Dune's
    // right edge) then covers its middle.
    await card("Project Hail Mary").click({ position: { x: 10, y: 10 } });
    await page.waitForTimeout(250);
    const open = await menus.count();
    if (open !== 1) throw new Error(`expected exactly 1 menu after switching cards, saw ${open}`);
    if (!(await card("Project Hail Mary").locator("[data-book-menu]").isVisible()))
      throw new Error("on desktop a click on a second card should open its menu, not just close the first");

    await page.keyboard.press("Escape");
    await page.waitForTimeout(200);
    if ((await menus.count()) !== 0) throw new Error("Escape did not close the action menu");
  });

  // ---------- FILTERS / SEARCH / SORT ----------
  await step("filter-pills", async () => {
    await page.getByRole("button", { name: S["status.read"], exact: true }).click();
    await page.getByText("Project Hail Mary").first().waitFor({ state: "visible" });
    if (await page.getByText(/^Dune$/).isVisible().catch(() => false)) throw new Error("Read filter should hide want-to-read Dune");
    await page.getByRole("button", { name: "All", exact: true }).click();
  });

  await step("search-box", async () => {
    await page.getByPlaceholder(S["library.searchPlaceholder"]).fill("hail");
    await page.getByText("Project Hail Mary").first().waitFor({ state: "visible" });
    await page.getByPlaceholder(S["library.searchPlaceholder"]).fill("");
  });

  await step("sort-and-rating-filter", async () => {
    await page.locator("select").filter({ hasText: /Sort:/ }).first().selectOption({ label: "Sort: Title A–Z" });
    await page.locator("select").filter({ hasText: "Any rating" }).first().selectOption("4");
    await page.getByText("Project Hail Mary").first().waitFor({ state: "visible" });
    // clear filters
    await page.getByRole("button", { name: "Clear filters" }).click().catch(() => {});
  });

  // ---------- EDIT + STATUS + DELETE ----------
  await step("edit-book-status-transition", async () => {
    await page.locator('button[title="cards"]').click();
    await page.getByText("Dune").first().click(); // opens action menu
    await page.getByRole("button", { name: /^Edit/ }).click();
    await page.locator('select:has(option[value="wanttoread"])').first().selectOption("reading");
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await page.getByRole("button", { name: S["status.reading"], exact: true }).click(); // filter to in-progress
    await page.getByText("Dune").first().waitFor({ state: "visible" });
    await page.getByRole("button", { name: "All", exact: true }).click();
  });

  await step("up-next-add-and-start", async () => {
    await page.getByText("Project Hail Mary").first().click();
    await page.getByRole("button", { name: /Add to Up Next/ }).click();
    await page.getByText(/UP NEXT|queued/i).first().waitFor({ state: "visible" });
  });

  await step("up-next-drawer-hover-and-pin", async () => {
    // Desktop drawer: hovering the handle peeks it open and leaving closes it;
    // a click pins it open until Escape or a click elsewhere.
    const handle = page.locator(`[data-upnext-drawer] > button[aria-label^='${S["upNext.nowTitle"]} and Up Next']`);
    const expanded = async () => (await handle.getAttribute("aria-expanded")) === "true";
    const away = async () => page.mouse.move(900, 40);
    await away();
    await page.waitForTimeout(350);
    if (await expanded()) throw new Error("drawer open before any hover");
    await handle.hover();
    await page.waitForTimeout(350);
    if (!(await expanded())) throw new Error("hovering the handle didn't open the drawer");
    await away();
    await page.waitForTimeout(350);
    if (await expanded()) throw new Error("drawer stayed open after the pointer left");
    await handle.click();
    await away();
    await page.waitForTimeout(350);
    if (!(await expanded())) throw new Error("a pinned drawer closed when the pointer left");
    await page.keyboard.press("Escape");
    await page.waitForTimeout(350);
    if (await expanded()) throw new Error("Escape didn't unpin the drawer");
    await handle.click();
    await away();
    await page.mouse.down();
    await page.mouse.up();
    await page.waitForTimeout(350);
    if (await expanded()) throw new Error("a click elsewhere didn't unpin the drawer");
  });

  await step("finishing-a-queued-book-takes-it-out-of-the-queue", async () => {
    // Up Next is what you have yet to get to, so a book you mark finished has to
    // leave it. Nothing else clears queue_position, so without this the queue
    // silently accumulates books that are already done.
    const queued = () => page.evaluate(() =>
      (document.querySelector("[data-upnext-drawer]")?.innerText ?? "").includes("Recursion"));

    await addBookManually("Recursion", { status: "wanttoread" });
    await page.locator("[data-book-card]").filter({ hasText: "Recursion" }).first().click();
    await page.getByRole("button", { name: /Add to Up Next/ }).click();
    await page.waitForTimeout(700);
    if (!(await queued())) throw new Error("Recursion never made it into Up Next");

    await page.locator("[data-book-card]").filter({ hasText: "Recursion" }).first().click();
    await page.getByRole("button", { name: /^Edit/ }).click();
    await page.locator('select:has(option[value="wanttoread"])').first().selectOption("read");
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await page.waitForTimeout(900);
    if (await queued()) throw new Error("a finished book is still sitting in Up Next");
  });

  await step("delete-book", async () => {
    // Delete Dune from its grid card. Scoped to [data-book-card] because the
    // drawer lists the same titles — Dune is being listened to by now, so it
    // also sits in Now Reading, and a bare text match would find that row
    // (rendered first, and off-screen while the drawer is closed) instead.
    const card = page.locator("[data-book-card]").filter({ hasText: "Dune" }).first();
    await card.click();
    await page.getByRole("button", { name: "Delete", exact: true }).click(); // menu -> confirm view
    await page.getByText(/Delete\s+"Dune"\?/).waitFor({ state: "visible" });
    await page.getByRole("button", { name: "Delete", exact: true }).click(); // confirm
    await page.waitForTimeout(700);
    if (await page.locator("[data-book-card]").filter({ hasText: "Dune" }).count()) throw new Error("book still present after delete");
  });

  // ---------- STATS ----------
  // ---------- LIBBY HOLDS ----------
  // No library code is configured on a fresh account, so HoldModal makes no
  // availability call and the wait field starts empty — deterministic without
  // depending on the stubbed metadata endpoint.
  await step("hold-prompt-opens-from-libby-link", async () => {
    await addBookManually("Piranesi", { status: "wanttoread" });
    await page.getByText("Piranesi").first().waitFor({ state: "visible" });
    await page.getByText("Piranesi").first().click(); // opens the action menu
    await page.getByRole("link", { name: "Libby" }).click();
    await page.getByText("Did you put this book on hold?").waitFor({ state: "visible" });
  });

  await step("hold-save", async () => {
    await page.locator("#hold-weeks").fill("10");
    await page.getByRole("button", { name: /Yes, save hold/ }).click();
    await page.getByText("Did you put this book on hold?").waitFor({ state: "hidden" });
  });

  await step("holds-tab-lists-the-hold", async () => {
    await page.getByRole("button", { name: "Libby Holds" }).click();
    await page.getByText("Piranesi").first().waitFor({ state: "visible" });
    // Saved today, so the full 10 weeks should still be outstanding.
    await page.getByText("10", { exact: true }).first().waitFor({ state: "visible" });
    // visible: the row also carries a phone-only copy of the countdown, hidden here.
    await page.getByText(/weeks left/i).filter({ visible: true }).first().waitFor({ state: "visible" });
  });

  await step("hold-edit-updates-the-countdown", async () => {
    await page.locator('button[aria-label^="Edit hold"]').first().click();
    await page.getByText("Edit hold").first().waitFor({ state: "visible" });
    await page.locator("#hold-weeks").fill("4");
    await page.getByRole("button", { name: "Save hold" }).click();
    await page.getByText("Edit hold").first().waitFor({ state: "hidden" });
    await page.getByText("4", { exact: true }).first().waitFor({ state: "visible" });
  });

  await step("hold-clear-empties-the-tab", async () => {
    await page.locator('button[aria-label^="Edit hold"]').first().click();
    await page.getByRole("button", { name: "Clear hold" }).click();
    await page.getByText(/No holds recorded yet/i).waitFor({ state: "visible" });
    await page.getByRole("button", { name: "Library", exact: true }).click();
  });

  await step("hold-from-the-card-menu", async () => {
    // The other way in: the pill says there's a wait, so the menu it sits above
    // offers the hold directly rather than only as the question that follows the
    // Libby link. Cancels rather than saves — the save path is covered above, and
    // the next step needs Piranesi hold-free.
    await page.getByPlaceholder(/Search title/).fill("Piranesi");
    await page.waitForTimeout(500);
    await page.locator("[data-book-card]").filter({ hasText: "Piranesi" }).first().click();
    const menu = page.locator("[data-book-menu]").first();
    if (!/Put on hold/.test(await menu.innerText())) throw new Error("no hold option in the card menu");

    await page.getByRole("button", { name: /Put on hold/ }).click();
    await page.getByText("Put this book on hold").waitFor({ state: "visible" });
    // It cannot place the hold for you, so it has to hand you the way there.
    await page.getByRole("link", { name: /Open it in Libby/ }).waitFor({ state: "visible" });
    await page.getByRole("button", { name: "Cancel", exact: true }).click();
    await page.getByText("Put this book on hold").waitFor({ state: "hidden" });
    await page.getByPlaceholder(/Search title/).fill("");
    await page.waitForTimeout(400);
  });

  await step("borrowed-clears-the-hold-starts-it-and-leaves-the-queue", async () => {
    // The moment a hold resolves. One button doing three things, so all three
    // get checked: the hold is gone, the book is being listened to now, and it
    // sits in the drawer's Now Reading section rather than in Up Next.
    //
    // Places its own hold first — the earlier hold steps deliberately end with
    // the tab empty, and reusing their hold would couple the two sequences.
    await page.getByRole("button", { name: "Library", exact: true }).click();
    await page.getByPlaceholder(/Search title/).fill("Piranesi");
    await page.waitForTimeout(500);
    await page.getByText("Piranesi").first().click();
    await page.getByRole("link", { name: "Libby" }).click();
    await page.getByText("Did you put this book on hold?").waitFor({ state: "visible" });
    await page.locator("#hold-weeks").fill("3");
    await page.getByRole("button", { name: /Yes, save hold/ }).click();
    await page.getByText("Did you put this book on hold?").waitFor({ state: "hidden" });
    await page.getByPlaceholder(/Search title/).fill("");
    await page.waitForTimeout(400);

    await page.getByRole("button", { name: "Libby Holds" }).click();
    await page.getByRole("button", { name: /^Borrowed$/ }).first().waitFor({ state: "visible" });
    await page.getByRole("button", { name: /^Borrowed$/ }).first().click();
    await page.waitForTimeout(1000);

    // Gone from Holds — the hold was cleared, not merely hidden.
    if (await page.getByRole("button", { name: /^Borrowed$/ }).first().isVisible().catch(() => false)) {
      throw new Error("still on the Holds tab after Borrowed");
    }

    // Status moved to listening-now, and it leads the Up Next queue.
    await page.getByRole("button", { name: "Library", exact: true }).click();
    await page.getByPlaceholder(/Search title/).fill("Piranesi");
    await page.waitForTimeout(600);
    await page.getByText("NOW", { exact: true }).first().waitFor({ state: "visible" });
    await page.getByPlaceholder(/Search title/).fill("");
    await page.waitForTimeout(400);

    // The drawer splits at its "Up Next" heading: everything above is Now
    // Reading, everything below is the queue. The borrowed book belongs in the
    // first half and nowhere in the second.
    const where = await page.evaluate(() => {
      const text = document.querySelector("[data-upnext-drawer]")?.innerText ?? "";
      const split = text.indexOf("UP NEXT");
      const [reading, next] = split < 0 ? [text, ""] : [text.slice(0, split), text.slice(split)];
      return { reading: /Piranesi/.test(reading), next: /Piranesi/.test(next) };
    });
    if (!where.reading) throw new Error("borrowed book is not in Now Reading");
    if (where.next) throw new Error("borrowed book is still listed in Up Next");
  });

  await step("stats-goals", async () => {
    await page.getByRole("button", { name: "Stats", exact: true }).click();
    await page.getByPlaceholder("e.g. 24").first().waitFor({ state: "visible" });
    const goal = page.getByPlaceholder("e.g. 24").first();
    await goal.fill("12");
    await page.getByRole("button", { name: "Set", exact: true }).first().click();
    await page.getByText(/book goal/i).first().waitFor({ state: "visible" });
  });

  // ---------- RECOMMEND (stubbed AI) ----------
  await step("recommend-flow", async () => {
    await page.getByRole("button", { name: "Recommend", exact: true }).click();
    const q = page.getByPlaceholder(/looking for|What are you/i).first();
    await q.waitFor({ state: "visible" });
    await q.fill("space opera");
    await page.getByRole("button", { name: /Find|Get recommendation/i }).first().click();
    // Results rendered when the "More recommendations" button appears (robust to
    // which titles the auto-recommender already consumed into the library).
    await page.getByRole("button", { name: /More recommendations/ }).waitFor({ state: "visible", timeout: 40000 });
    if (STUB) {
      // Every pick on screen came through the catalogue check: the one the
      // catalogue doesn't have is gone, and the rest carry catalogue details.
      const cards = page.locator("[data-pick]");
      if (!(await cards.count())) throw new Error("no picks shown");
      if (await page.getByText(NOT_IN_CATALOGUE).count()) throw new Error("a pick the catalogue doesn't have was shown");
      if (await page.locator("[data-picks-unchecked]").count()) throw new Error("picks shown as unchecked although the catalogue answered");
      const details = await page.locator("[data-pick-details]").first().textContent();
      const want = KIND.kind === "ebook" ? "320" : STUB_NARRATOR;
      if (!(details ?? "").includes(want)) throw new Error(`pick details missing "${want}": ${details}`);
      // "Not for me" takes a pick off the screen and records the rejection.
      const first = await cards.first().locator("span.font-semibold").first().textContent();
      await cards.first().getByRole("button", { name: "Not for me" }).click();
      await page.waitForTimeout(300);
      if (await cards.filter({ hasText: first }).count()) throw new Error("a rejected pick stayed on screen");
      // The optional "why?" row: giving a reason closes it.
      const why = page.locator("[data-reject-reason]");
      await why.waitFor({ state: "visible" });
      await why.getByRole("button", { name: "Too long" }).click();
      await why.waitFor({ state: "hidden" });
      // The reader can read the profile the model is sent, turned-down pick and reason included.
      await page.getByRole("button", { name: /What the recommender knows about you/ }).click();
      const sent = await page.locator("[data-taste-profile]").textContent();
      for (const want of ["AUDIENCE RULE", "ALREADY OWNED", `${first} — "Too long"`]) {
        if (!(sent ?? "").includes(want)) throw new Error(`the visible profile is missing "${want}"`);
      }
      await page.getByRole("button", { name: /What the recommender knows about you/ }).click();
      // The search was saved: after a reload it is listed, and reopening it
      // brings its picks back without the one turned down.
      await page.reload({ waitUntil: "domcontentloaded" });
      await page.getByRole("button", { name: "Recommend", exact: true }).click();
      const savedSearch = page.locator("[data-saved-searches]").getByRole("button", { name: /space opera/ }).first();
      await savedSearch.waitFor({ state: "visible" });
      await page.waitForTimeout(800); // the turned-down list loads alongside
      await savedSearch.click();
      await page.locator("[data-pick]").first().waitFor({ state: "visible" });
      if (await page.locator("[data-pick]").filter({ hasText: first }).count()) throw new Error("a reopened search brought back a turned-down pick");
      // "Don't like the narrator" offers never to suggest them again. Every
      // stub pick shares one narrator, so blocking them clears the screen.
      if (KIND.kind !== "ebook") {
        await page.locator("[data-pick]").first().getByRole("button", { name: "Not for me" }).click();
        await page.locator("[data-reject-reason]").getByRole("button", { name: "Don't like the narrator" }).click();
        await page.locator("[data-block-narrator]").getByRole("button", { name: STUB_NARRATOR, exact: true }).click();
        await page.locator("[data-block-narrator]").waitFor({ state: "hidden" });
        if (await page.locator("[data-pick]").filter({ hasText: STUB_NARRATOR }).count()) throw new Error("a pick by a blocked narrator stayed on screen");
        // Saved: after a reload the same search has none of their books.
        await page.reload({ waitUntil: "domcontentloaded" });
        await page.getByRole("button", { name: "Recommend", exact: true }).click();
        await savedSearch.waitFor({ state: "visible" });
        await page.waitForTimeout(800);
        await savedSearch.click();
        await page.waitForTimeout(300);
        if (await page.locator("[data-pick]").filter({ hasText: STUB_NARRATOR }).count()) throw new Error("a reopened search brought back a blocked narrator");
        // Settings lists them, and removing the name brings the picks back.
        await page.locator('button[aria-label="Settings"]').click();
        await page.getByRole("button", { name: `Allow ${STUB_NARRATOR} again` }).click();
        await page.locator("[data-blocked-narrators]").waitFor({ state: "detached" });
        await page.keyboard.press("Escape");
        await savedSearch.click();
        await page.locator("[data-pick]").filter({ hasText: STUB_NARRATOR }).first().waitFor({ state: "visible" });
        // Limited to a narrator, with nothing else asked: only their edition.
        const narrator = page.getByLabel("Narrator", { exact: true });
        await page.getByPlaceholder("What are you looking for?").fill("");
        await narrator.fill(LIMIT_NARRATOR);
        await narrator.press("Enter");
        await page.getByRole("button", { name: /More recommendations/ }).waitFor({ state: "visible", timeout: 40000 });
        const by = await page.locator("[data-pick-details]").allTextContents();
        if (by.length !== 1 || !by[0].includes(LIMIT_NARRATOR)) throw new Error(`the narrator limit let others through: ${JSON.stringify(by)}`);
        // A name the catalogue doesn't know is said, not searched for.
        await narrator.fill("Nobody Atall");
        await narrator.press("Enter");
        await page.getByText(/nothing read by “Nobody Atall”/).waitFor({ state: "visible" });
        await narrator.fill("");
      } else if (await page.getByLabel("Narrator", { exact: true }).count()) throw new Error("StoryLib offers a narrator limit");
    }
  });

  await step("ai-errors-are-friendly-and-only-offer-retry-when-it-helps", async () => {
    // Temporarily override the AI stub with real provider failures. The point is
    // that a user never sees vendor text, and is only invited to retry when
    // retrying could actually work.
    const q = page.getByPlaceholder(/looking for|What are you/i).first();
    const ask = () => page.getByRole("button", { name: /Find|Get recommendation/i }).first().click();

    // 1. A transient overload — Gemini's real wording.
    await page.route("**/v1/messages", (r) => r.fulfill({
      status: 200, contentType: "application/json",
      body: JSON.stringify({ type: "error", error: { type: "overloaded_error",
        message: "This model is currently experiencing high demand. Spikes in demand are usually temporary. Please try again later." } }),
    }));
    await q.fill("something bleak");
    await ask();
    const busy = page.getByText(/service is busy|Try again in a minute/i).first();
    await busy.waitFor({ state: "visible", timeout: 20000 });
    const shown = (await page.locator("body").innerText()).toLowerCase();
    for (const leak of ["gemini", "anthropic", "quota", "googleapis", "http"]) {
      if (shown.includes(leak)) throw new Error(`error text leaked "${leak}" to the user`);
    }
    await page.getByRole("button", { name: "Try again", exact: true }).waitFor({ state: "visible" });

    // 2. A bad key — nothing the user can do, so no retry button.
    await page.route("**/v1/messages", (r) => r.fulfill({
      status: 200, contentType: "application/json",
      body: JSON.stringify({ type: "error", error: { type: "authentication_error",
        message: "API key not valid. Please pass a valid API key." } }),
    }));
    await q.fill("something warm");
    await ask();
    await page.getByText(/something on our end|Retrying won't help/i).first().waitFor({ state: "visible", timeout: 20000 });
    if (await page.getByRole("button", { name: "Try again", exact: true }).isVisible().catch(() => false)) {
      throw new Error("offered Try again for an error that retrying cannot fix");
    }

    // Restore the normal stub for the rest of the run.
    await page.route("**/v1/messages", (r) => r.fulfill(stubClaude(r.request().postData())));
    await page.getByRole("button", { name: "Library", exact: true }).click();
    await page.waitForTimeout(400);
  });

  // ---------- IMPORT (Settings) ----------
  await step("open-settings", async () => {
    await page.getByRole("button", { name: "Library", exact: true }).click();
    await openSettings();
  });

  await step("import-ai-mapped-with-series", async () => {
    await openSettings();
    // ensure enrichment off so no metadata dependency
    const enrich = page.locator('input[type="checkbox"]').first();
    if (await enrich.isChecked().catch(() => false)) await enrich.uncheck();
    const [chooser] = await Promise.all([
      page.waitForEvent("filechooser"),
      page.getByRole("button", { name: /Import/ }).first().click(),
    ]);
    await chooser.setFiles(CSV_PATH);
    await page.getByText("Review before importing").waitFor({ state: "visible", timeout: 30000 });
    await page.getByRole("button", { name: /Looks right — import/ }).click();
    await page.getByText(/Imported \d+ books/).waitFor({ state: "visible", timeout: 30000 });
  });

  await step("series-grouped-from-import", async () => {
    // close settings, look for the Malazan series card
    await page.locator('button[aria-label="Close"]').first().click().catch(() => {});
    await page.getByRole("button", { name: "All", exact: true }).click().catch(() => {});
    await page.getByText(/series ›/).first().waitFor({ state: "visible", timeout: 10000 });
  });

  await step("series-volume-hold-prompt-sits-above-the-series-panel", async () => {
    // The reported bug: clicking Libby on a volume opened the "did you put this
    // book on hold?" prompt UNDERNEATH the series panel, so it was invisible
    // until you closed the series. Both dialogs were z-50 and stacked by DOM
    // order alone.
    await page.getByText(/series ›/).first().click();
    // The prompt only fires for a book you haven't borrowed yet (ActionMenu's
    // `holdable`), so pick the want-to-read volume, not the finished one.
    const volume = page.getByText("Deadhouse Gates").first();
    await volume.waitFor({ state: "visible" });
    await volume.click(); // opens the volume's action menu
    await page.getByRole("link", { name: "Libby" }).first().click();

    const prompt = page.getByText("Did you put this book on hold?");
    await prompt.waitFor({ state: "visible" });

    // Visible is not the claim — on top is. Hit-test the middle of the prompt's
    // own dialog: if the series panel were still above it, the point would
    // belong to the series panel instead.
    const onTop = await page.evaluate(() => {
      const heading = [...document.querySelectorAll("h2")]
        .find((h) => /Did you put this book on hold\?/.test(h.textContent));
      if (!heading) return "no prompt";
      const panel = heading.closest("div.fixed").querySelector("div.rounded-xl");
      const r = panel.getBoundingClientRect();
      const hit = document.elementFromPoint(r.left + r.width / 2, r.top + 20);
      return panel.contains(hit) ? "on top" : "covered";
    });
    if (onTop !== "on top") throw new Error(`hold prompt is ${onTop}`);

    // Escape must dismiss only the prompt, leaving the series panel behind it.
    await page.keyboard.press("Escape");
    await prompt.waitFor({ state: "hidden" });
    if (!(await page.getByRole("button", { name: /Fetch missing|Add volume/ }).first().isVisible().catch(() => false))) {
      // Fall back to any series-panel affordance; the point is it survived.
      const stillOpen = await page.locator("div.divide-y > div").first().isVisible().catch(() => false);
      if (!stillOpen) throw new Error("Escape closed the series panel too");
    }
    await page.locator('button[aria-label="Close"]').first().click().catch(() => {});
    await page.waitForTimeout(300);
  });

  // On for a new account; turning it off must last past a reload.
  await step("new-book-alerts-setting-saves", async () => {
    await openSettings();
    const box = () => page.locator("[data-new-books-setting] input");
    if (!(await box().isChecked())) throw new Error("new-book emails are off for a new account");
    await box().uncheck();
    await page.waitForTimeout(800);
    await page.reload();
    await addBtn().waitFor({ state: "visible" });
    await openSettings();
    if (await box().isChecked()) throw new Error("the choice was not saved");
    await page.locator('button[aria-label="Close"]').first().click().catch(() => {});
    await page.waitForTimeout(300);
  });

  await step("paste-import-stubbed", async () => {
    await openSettings();
    await page.getByRole("button", { name: /Paste a list/ }).click();
    await page.locator("textarea").first().waitFor({ state: "visible" });
    await page.locator("textarea").first().fill("the martian\nrecursion");
    await page.getByRole("button", { name: /Identify books/ }).click();
    await page.getByText(/The Martian/).first().waitFor({ state: "visible", timeout: 30000 });
    await page.getByRole("button", { name: /Looks right — import/ }).click();
    await page.waitForTimeout(600);
  });

  // ---------- UPDATE (re-import a recognized export that overlaps the library) ----------
  await step("update-reimport-shows-diff-and-applies", async () => {
    await openSettings();
    const enrich = page.locator('input[type="checkbox"]').first();
    if (await enrich.isChecked().catch(() => false)) await enrich.uncheck();
    const [chooser] = await Promise.all([
      page.waitForEvent("filechooser"),
      page.getByRole("button", { name: /Import/ }).first().click(),
    ]);
    await chooser.setFiles(UPDATE_CSV_PATH);
    // A recognized format overlapping the library routes to the Update diff
    // (not a plain import and not the AI "Review before importing" preview).
    await page.getByText(/Update from Goodreads/).waitFor({ state: "visible", timeout: 30000 });
    await page.getByText(/1 new/).first().waitFor({ state: "visible" });
    await page.getByText(/1 changed/).first().waitFor({ state: "visible" });
    await page.getByRole("button", { name: /Apply update/ }).click();
    // Toast reflects the create + the merge: "Imported 1 books from Goodreads, updated 1".
    await page.getByText(/updated 1/).waitFor({ state: "visible", timeout: 30000 });
  });

  await step("updated-book-status-advanced", async () => {
    await page.locator('button[aria-label="Close"]').first().click().catch(() => {});
    await page.getByRole("button", { name: S["status.read"], exact: true }).click(); // Recursion moved want-to-read -> read
    await page.getByText("Recursion").first().waitFor({ state: "visible", timeout: 10000 });
    await page.getByRole("button", { name: "All", exact: true }).click().catch(() => {});
  });

  // ---------- EXPORT ----------
  await step("export-csv-and-json", async () => {
    await openSettings();
    const dl1 = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: /Export CSV/ }).click()]);
    if (!(await dl1[0].suggestedFilename()).endsWith(".csv")) throw new Error("CSV download missing");
    const dl2 = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: /Export JSON/ }).click()]);
    if (!(await dl2[0].suggestedFilename()).endsWith(".json")) throw new Error("JSON download missing");
  });

  // ---------- SETTINGS controls present ----------
  await step("settings-controls-present", async () => {
    await openSettings();
    await page.getByRole("button", { name: "Rename" }).waitFor({ state: "visible" });
    if (!(await page.getByRole("button", { name: "Sign out" }).isVisible())) throw new Error("sign out missing");
    await page.locator('button[aria-label="Close"]').first().click().catch(() => {});
    await page.waitForTimeout(300);
  });

  await step("mcp-promo-shows-first-and-dismisses", async () => {
    // By now the library is well past the 5-book threshold, so the promo should
    // be up. It is an announcement, so it has to be the FIRST thing in the list
    // — not appended after the books like the recommendation explainer.
    await page.getByRole("button", { name: "Library", exact: true }).click().catch(() => {});
    await page.locator('button[title="list"]').click();
    await page.waitForTimeout(500);

    const promo = page.getByText(/Use your library with your own AI/);
    await promo.waitFor({ state: "visible" });

    const isFirst = await page.evaluate(() => {
      const promo = [...document.querySelectorAll("div.border-b")]
        .find((d) => /Use your library with your own AI/.test(d.textContent ?? ""));
      return !!promo && promo.parentElement.firstElementChild === promo;
    });
    if (!isFirst) throw new Error("promo is not the first row in the list");

    // It survives a view change...
    await page.locator('button[title="covers"]').click();
    await page.waitForTimeout(400);
    await page.getByText(/Use your library with your own AI/).first().waitFor({ state: "visible" });

    // ...and goes away when dismissed, for good — the dismissal is stored on the
    // account, not in this tab.
    await page.getByRole("button", { name: "Dismiss" }).first().click();
    await page.waitForTimeout(600);
    if (await page.getByText(/Use your library with your own AI/).first().isVisible().catch(() => false)) {
      throw new Error("promo still visible after dismiss");
    }
    await page.reload({ waitUntil: "networkidle" });
    await page.waitForTimeout(1500);
    if (await page.getByText(/Use your library with your own AI/).first().isVisible().catch(() => false)) {
      throw new Error("promo came back after a reload — the dismissal did not persist");
    }
    await page.locator('button[title="cards"]').click().catch(() => {});
    await page.waitForTimeout(300);
  });

  // ---------- connecting an assistant by signing in ----------
  await step("connector-sign-in", async () => {
    const api = async (path, body, headers = {}) => {
      const r = await fetch(`${BASE}${path}`, body === undefined ? {} : { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded", ...headers }, body });
      return { status: r.status, challenge: r.headers.get("www-authenticate"), data: await r.json().catch(() => null) };
    };
    // As a client does it: refused, told where to look, introduces itself.
    const refused = await api("/api/mcp", "{}");
    if (refused.status !== 401 || !/resource_metadata=/.test(refused.challenge)) throw new Error(`no way to sign in: ${refused.challenge}`);
    const meta = (await api("/.well-known/oauth-authorization-server")).data;
    if (!meta?.registration_endpoint) throw new Error("no server metadata");
    const redirect_uri = "http://localhost:9/callback";
    const client = (await api("/api/oauth/register", JSON.stringify({ client_name: "E2E Assistant", redirect_uris: [redirect_uri] }), { "Content-Type": "application/json" })).data;
    const { createHash } = await import("node:crypto");
    const code_verifier = "v".repeat(43);
    const query = new URLSearchParams({
      response_type: "code", client_id: client.client_id, redirect_uri, state: "s1", resource: "",
      code_challenge: createHash("sha256").update(code_verifier).digest("base64url"), code_challenge_method: "S256",
    });
    let landed = null;
    await page.route("http://localhost:9/**", (route) => { landed = new URL(route.request().url()); return route.fulfill({ status: 200, contentType: "text/html", body: "<p>back</p>" }); });
    const open = async () => {
      landed = null;
      await page.goto(`${BASE}/oauth/authorize?${query}`, { waitUntil: "domcontentloaded" });
      await page.getByText("Connect E2E Assistant to").waitFor({ state: "visible" });
    };
    const until = async () => { for (let i = 0; i < 40 && !landed; i++) await page.waitForTimeout(100); if (!landed) throw new Error("never sent back"); return landed.searchParams; };

    await open();
    if ((await page.locator("[data-connect-host]").textContent()) !== "localhost:9") throw new Error("the page doesn't say where it leads");
    await page.getByRole("button", { name: "Cancel" }).click();
    if ((await until()).get("error") !== "access_denied") throw new Error("cancel was not passed on");

    await open();
    await page.getByRole("button", { name: "Connect", exact: true }).click();
    const back = await until();
    if (back.get("state") !== "s1") throw new Error("state was lost");
    const swap = (extra) => api("/api/oauth/token", new URLSearchParams({ client_id: client.client_id, ...extra }));
    const grant = { grant_type: "authorization_code", code: back.get("code"), redirect_uri, code_verifier };
    const first = await swap(grant);
    if (first.status !== 200) throw new Error(`no token: ${JSON.stringify(first.data)}`);
    if ((await swap(grant)).data?.error !== "invalid_grant") throw new Error("a code worked twice");
    const next = await swap({ grant_type: "refresh_token", refresh_token: first.data.refresh_token });
    if (next.status !== 200) throw new Error(`no renewal: ${JSON.stringify(next.data)}`);

    // The dev server answers as AudioLib, so only its token works there.
    const list = (token) => api("/api/mcp", JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }), { "Content-Type": "application/json", Accept: "application/json, text/event-stream", Authorization: `Bearer ${token}` });
    if (KIND.kind === "audiobook") {
      const tools = await list(next.data.access_token);
      if (!tools.data?.result?.tools?.length) throw new Error(`the token doesn't work: ${tools.status}`);
    }
    if ((await list(first.data.access_token)).status !== 401) throw new Error("the renewed token still works");

    // Settings lists it, and revoking it ends the renewals too.
    await page.unroute("http://localhost:9/**");
    // Where the suite signed in, which sign-out returns to.
    await page.goto(`${BASE}/signin`, { waitUntil: "domcontentloaded" });
    await addBtn().waitFor({ state: "visible" });
    await openSettings();
    await page.getByText("E2E Assistant").waitFor({ state: "visible" });
    await page.getByRole("button", { name: "Revoke" }).first().click();
    await page.getByRole("button", { name: "REVOKE", exact: true }).click();
    await page.getByText("E2E Assistant").waitFor({ state: "detached" });
    if ((await swap({ grant_type: "refresh_token", refresh_token: next.data.refresh_token })).data?.error !== "invalid_grant") throw new Error("a revoked connection renewed itself");
    await page.locator('button[aria-label="Close"]').first().click().catch(() => {});
    await page.waitForTimeout(300);
  });

  // ---------- MCP access tokens ----------
  await step("mcp-token-create-and-revoke", async () => {
    await openSettings();
    await page.getByPlaceholder(/What's it for/).fill("E2E token");
    await page.getByRole("button", { name: /Create token/ }).click();
    // The raw token is shown exactly once and never again — that is the whole
    // point of storing only its hash, so assert on the value itself.
    await page.getByText(/won't be shown again/i).waitFor({ state: "visible" });
    // Match the token by its own shape, not by page order — the panel's intro
    // also renders the endpoint URL in a <code>, and "the first one" silently
    // became the wrong element when that copy was added.
    const raw = await page.locator("code").filter({ hasText: /^alib_/ }).first().textContent();
    if (!/^alib_[A-Za-z0-9_-]{43}$/.test((raw || "").trim())) throw new Error(`bad token shape: ${raw}`);
    await page.getByRole("button", { name: "Done", exact: true }).click();
    // Only the prefix survives in the list.
    await page.getByText("E2E token").waitFor({ state: "visible" });
    if (await page.getByText(raw.trim()).isVisible().catch(() => false)) {
      throw new Error("the full token is still on screen after dismissing the reveal");
    }
    await page.getByRole("button", { name: "Revoke" }).first().click();
    await page.getByRole("button", { name: "REVOKE", exact: true }).click();
    await page.waitForTimeout(500);
    if (await page.getByText("E2E token").isVisible().catch(() => false)) {
      throw new Error("revoked token still listed");
    }
    await page.locator('button[aria-label="Close"]').first().click().catch(() => {});
    await page.waitForTimeout(300);
  });

  // ---------- second library: create + switch ----------
  await step("create-second-library-and-switch", async () => {
    await page.getByRole("button", { name: "+ new" }).click();
    await page.getByPlaceholder(/Name/).first().fill("Second Shelf");
    await page.getByRole("button", { name: "Add", exact: true }).first().click().catch(() => {});
    await page.waitForTimeout(800);
    await dismissWizard(); // a fresh library opens the onboarding wizard
    if (!(await page.getByText("Second Shelf").first().isVisible())) throw new Error("second library not created");
    await addBtn().waitFor({ state: "visible" }); // confirm wizard is gone / app interactive
  });

  // ---------- PUBLIC PROFILE SHARING ----------
  await step("share-dialog", async () => {
    await page.locator('button[aria-label="Share library"]').click();
    // ShareModal is a custom modal (no Escape close); "Done" is unique to it.
    await page.getByRole("button", { name: "Done", exact: true }).waitFor({ state: "visible" });
    // Sharing is off until the owner turns it on; the link appears with it.
    if (await page.locator("span.font-mono").count()) throw new Error("share link shown while sharing is off");
    await page.getByRole("switch", { name: "Share this library" }).click();
    await page.locator("span.font-mono").first().waitFor({ state: "visible" });
    const url = await page.locator("span.font-mono").first().textContent();
    if (!/\/share\//.test(url || "")) throw new Error("share URL missing");
    await page.getByRole("button", { name: "Done", exact: true }).click(); // close it
    await page.waitForTimeout(300);
  });

  // ---------- THEME ----------
  await step("theme-toggle", async () => {
    const before = await page.evaluate(() => document.documentElement.classList.contains("dark"));
    await page.locator('button[aria-label="Dark mode"], button[aria-label="Light mode"]').first().click();
    await page.waitForTimeout(300);
    const after = await page.evaluate(() => document.documentElement.classList.contains("dark"));
    if (before === after) throw new Error("theme did not toggle");
  });

  // ---------- RAPID LIBRARY SWITCH (plan R0-05) ----------
  // Switching libraries faster than their books load must never show a
  // library that is no longer selected. selectProfile drops a load whose
  // library is no longer active (activeIdRef); this pins that. A's and B's book
  // loads are held back so they land AFTER C's — without the guard, a stale
  // list would overwrite C's. Libraries are seeded over REST so the step tests
  // switching, not creation.
  await step("rapid-library-switch", async () => {
    const user = await findUserByEmail(EMAIL);
    const libs = await rest("profiles?select=id,name", {
      method: "POST", headers: { Prefer: "return=representation" },
      body: ["Switch A", "Switch B", "Switch C"].map((name, i) => ({ account_id: user.id, name, sort_order: 90 + i, kind: KIND.kind })),
    });
    const id = Object.fromEntries(libs.map((l) => [l.name, l.id]));
    const marker = { "Switch A": "Marker Alpha Book", "Switch B": "Marker Bravo Book", "Switch C": "Marker Charlie Book" };
    await rest("books", {
      method: "POST",
      body: Object.entries(marker).map(([lib, title]) => ({ profile_id: id[lib], title, author: "Switch Test", status: "read" })),
    });

    const delays = { [id["Switch A"]]: 2500, [id["Switch B"]]: 1500 };
    const held = (url) => {
      const u = new URL(url);
      return u.pathname.endsWith("/rest/v1/books") && delays[(u.searchParams.get("profile_id") ?? "").replace(/^eq\./, "")];
    };
    const hold = async (route) => {
      const ms = held(route.request().url());
      await new Promise((r) => setTimeout(r, ms));
      await route.continue().catch(() => {});
    };
    await page.route(held, hold);
    try {
      await page.reload({ waitUntil: "domcontentloaded" });
      await dismissWizard();
      const tab = (name) => page.getByRole("button", { name, exact: true });
      await tab("Switch C").waitFor({ state: "visible" });
      // A -> B -> C with no waits between.
      await tab("Switch A").click();
      await tab("Switch B").click();
      await tab("Switch C").click();
      await page.getByText(marker["Switch C"]).first().waitFor({ state: "visible" });
      // Let the held-back loads for A and B arrive, then look again.
      await page.waitForTimeout(3500);
      for (const lib of ["Switch A", "Switch B"]) {
        if (await page.getByText(marker[lib]).count()) throw new Error(`${lib}'s book showed while Switch C was selected`);
      }
      if (!(await page.getByText(marker["Switch C"]).first().isVisible())) throw new Error("Switch C's book is gone");
      if (await page.title() !== `Switch C · ${brandConfig(BRAND).titleSuffix}`) throw new Error(`title is "${await page.title()}"`);
    } finally {
      await page.unroute(held, hold);
    }
  });

  await step("sign-out", async () => {
    await page.locator('button[aria-label="Settings"]').click();
    await page.getByRole("button", { name: "Sign out" }).click();
    await page.locator("input[type=email]").waitFor({ state: "visible", timeout: 15000 });
  });

  // Appended (plan R0-02: new steps go at the end). The brand class must be on
  // <html> by the first animation frame, so StoryLib never flashes amber. Its
  // own context: this suite closes any tab opened in the main one, and a fresh
  // tab starts with empty sessionStorage, so the override can't leak between
  // the two loads.
  await step("first-paint-brand", async () => {
    const firstPaintClasses = async (url) => {
      const c = await browser.newContext();
      try {
        const p = await c.newPage();
        await p.addInitScript(() => {
          requestAnimationFrame(() => { window.__firstPaintClass = document.documentElement.className; });
        });
        await p.goto(url, { waitUntil: "load" });
        await p.waitForFunction(() => window.__firstPaintClass !== undefined);
        return (await p.evaluate(() => window.__firstPaintClass)).split(/\s+/).filter(Boolean);
      } finally {
        await c.close();
      }
    };
    const story = await firstPaintClasses(`${BASE}/?app=storylib`);
    if (!story.includes("brand-storylib")) throw new Error(`?app=storylib first paint: [${story}]`);
    const audio = await firstPaintClasses(`${BASE}/`);
    const brands = audio.filter((x) => x.startsWith("brand-"));
    if (brands.join() !== "brand-audiolib") throw new Error(`/ first paint brand classes: [${brands}]`);
  });

  // ---------- R6-06: steps for the parity rows that lacked one ----------
  // Appended (R0-02). They run for both brands; copy comes from S (the active
  // kind's strings) and the kind's config.
  const service = { rest };
  const me = async () => (await findUserByEmail(EMAIL)).id;
  const myLibraries = async () => service.rest(`profiles?account_id=eq.${await me()}&select=id,name,kind&order=sort_order,created_at`);
  const kindLibraries = async () => (await myLibraries()).filter((l) => (l.kind ?? "audiobook") === KIND.kind);
  const signInAgain = async () => {
    if (await page.locator('button[aria-label="Settings"]').isVisible().catch(() => false)) return;
    await page.goto(`${BASE}/signin`, { waitUntil: "domcontentloaded" });
    await page.locator("input[type=email]").fill(EMAIL);
    await page.locator("input[type=password]").fill(PASSWORD);
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    await page.locator('button[aria-label="Settings"]').waitFor({ state: "visible", timeout: 30000 });
  };
  const goLibrary = async () => {
    await page.getByRole("button", { name: "Library", exact: true }).click().catch(() => {});
    await page.waitForTimeout(300);
  };
  // One catalogue result in this kind's shape, for steps that search.
  const catalogueResult = (title, extra = {}) => ({
    title, author: "Stub Author", cover_url: null, year: 2020, isbn: "9780000000002", description: "A stubbed result.",
    genre: "Fantasy", subgenre: null, public_rating: { average: 4.4, count: 1234, polarizing: false },
    ...(KIND.kind === "ebook" ? { asin: null, page_count: 321, narrator: null, duration_minutes: null } : { asin: "B0STUB0001", narrator: "Stub Narrator", duration_minutes: 600 }),
    ...extra,
  });
  const withMetadata = async (handler, fn) => {
    const h = (r) => r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(handler(r.request().url())) });
    await page.route("**/api/metadata**", h);
    try { await fn(); } finally { await page.unroute("**/api/metadata**", h); }
  };

  await step("share-signed-out", async () => {
    // Signed out after the sign-out step. On localhost the share page takes its
    // brand from the library's kind (D-16), so no ?app= is needed.
    const [lib] = await kindLibraries();
    // A private library has no page: the link answers "Library not found".
    await service.rest(`profiles?id=eq.${lib.id}`, { method: "PATCH", body: { shared: false } });
    await page.goto(`${BASE}/share/${lib.id}`, { waitUntil: "domcontentloaded" });
    await page.getByText("Library not found").waitFor({ state: "visible" });
    if (await page.locator("[data-book-card]").count()) throw new Error("a private library's books are on its share page");
    // Shared by its owner, the same link shows the library.
    await service.rest(`profiles?id=eq.${lib.id}`, { method: "PATCH", body: { shared: true } });
    await page.goto(`${BASE}/share/${lib.id}`, { waitUntil: "domcontentloaded" });
    await page.locator("[data-book-card]").first().waitFor({ state: "visible" });
    if (!(await page.getByText(BRAND_NAME).first().isVisible())) throw new Error("share page brand not shown");
  });

  await step("library-switcher-kind", async () => {
    // A library of the other kind exists on the account but is never listed.
    const other = KIND.kind === "ebook" ? "audiobook" : "ebook";
    await service.rest("profiles", { method: "POST", body: { account_id: await me(), name: "Other Kind Shelf", kind: other } });
    await signInAgain();
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.locator('button[aria-label="Settings"]').waitFor({ state: "visible" });
    if (await page.getByText("Other Kind Shelf").count()) throw new Error("the other kind's library is listed");
    const mine = await kindLibraries();
    if (!(await page.getByText(mine[0].name).first().isVisible())) throw new Error("own library not listed");
  });

  await step("toolbar-size-and-contact", async () => {
    const size = page.locator('button[aria-label="Larger view"], button[aria-label="Compact view"]').first();
    const before = await size.getAttribute("aria-label");
    await size.click();
    await page.waitForTimeout(200);
    if ((await size.getAttribute("aria-label")) === before) throw new Error("size toggle did nothing");
    await size.click();
    await page.locator('button[aria-label="Contact us"]').click();
    await page.getByRole("dialog").or(page.locator("textarea")).first().waitFor({ state: "visible" });
    await page.keyboard.press("Escape");
  });

  await step("goal-set", async () => {
    await page.getByRole("button", { name: "Stats", exact: true }).click();
    const unit = KIND.effort.unit;
    const box = page.getByText(new RegExp(`Set a \\d{4} ${unit} goal`, "i")).locator("xpath=ancestor::div[1]/..");
    await box.locator("input[type=number]").fill("123");
    await box.getByRole("button", { name: "Set" }).click();
    const label = S["stats.effortGoal"].replace("{year}", String(new Date().getFullYear()));
    await page.getByText(label, { exact: false }).first().waitFor({ state: "visible" });
    await goLibrary();
  });

  await step("up-next-crowd-nudge", async () => {
    // A wanted book the crowd loves, and an empty queue.
    const [lib] = await kindLibraries();
    await service.rest(`books?profile_id=eq.${lib.id}&queue_position=not.is.null`, { method: "PATCH", body: { queue_position: null } });
    await service.rest("books", { method: "POST", body: { profile_id: lib.id, title: "Crowd Favourite", author: "Popular Author", status: "wanttoread", goodreads_rating: 4.9 } });
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.getByText("the crowd says start with").waitFor({ state: "visible" });
    await page.getByRole("button", { name: "Add to Up Next" }).click();
    await page.getByText("the crowd says start with").waitFor({ state: "hidden" });
  });

  await step("add-book-search", async () => {
    await withMetadata(() => ({ source: KIND.metadata.source, results: [catalogueResult("Searched Stub Book")] }), async () => {
      await addBtn().click();
      await page.getByPlaceholder("Title, author, or series…").fill("Searched Stub");
      await page.getByText("Searched Stub Book").first().click();
      const titleOk = await page.evaluate(() => [...document.querySelectorAll("input")].some((i) => i.value === "Searched Stub Book"));
      if (!titleOk) throw new Error("picking a result didn't prefill the title");
      await page.getByRole("button", { name: "Add", exact: true }).last().click();
      await page.getByRole("button", { name: "Done", exact: true }).click().catch(() => {});
    });
    await page.getByText("Searched Stub Book").first().waitFor({ state: "visible" });
    const [lib] = await kindLibraries();
    const [row] = await service.rest(`books?profile_id=eq.${lib.id}&title=eq.Searched%20Stub%20Book&select=*`);
    const lengthCol = KIND.effort.column;
    if (!row || row[lengthCol] == null) throw new Error(`the result's ${lengthCol} wasn't saved`);
  });

  await step("add-entire-series", async () => {
    const vols = [1, 2].map((n) => catalogueResult(`Stub Saga Volume ${n}`, { position: n, id: `VOL${n}`, ...(KIND.kind === "ebook" ? {} : { asin: `B0STUBVOL${n}` }) }));
    await withMetadata((url) => (url.includes("series=")
      ? { series: "Stub Saga", volumes: vols }
      : { source: KIND.metadata.source, results: [catalogueResult("Stub Saga Volume 1", { series: { asin: "B0STUBSERIES", title: "Stub Saga", position: 1 } })] }), async () => {
      await addBtn().click();
      await page.getByPlaceholder("Title, author, or series…").fill("Stub Saga");
      await page.getByText("Stub Saga Volume 1").first().click();
      await page.getByRole("button", { name: "Add entire series" }).click();
      await page.getByText("Stub Saga Volume 2").first().waitFor({ state: "visible" });
      await page.getByRole("button", { name: /^Add/ }).last().click();
      await page.getByRole("button", { name: "Done", exact: true }).click().catch(() => {});
    });
    await page.getByText("Stub Saga").first().waitFor({ state: "visible" });
    await page.keyboard.press("Escape");
    await page.waitForTimeout(300);
  });

  await step("series-create", async () => {
    await page.keyboard.press("Escape");
    await addBtn().click();
    await page.getByRole("button", { name: /Create a new series manually/ }).click();
    await fillField("Title", "Manual Stub Series");
    await page.getByRole("button", { name: /^(Add|Create)/ }).last().click();
    await page.getByRole("button", { name: "Done", exact: true }).click().catch(() => {});
    await page.getByText("Manual Stub Series").first().waitFor({ state: "visible" });
  });

  await step("series-fetch-missing", async () => {
    await withMetadata((url) => (url.includes("series=")
      ? { series: "Manual Stub Series", volumes: [catalogueResult("Fetched Stub Volume", { position: 1, id: "FETCH1" })] }
      : { source: KIND.metadata.source, results: [catalogueResult("Manual Stub Series", { series: { asin: "B0MANUAL", title: "Manual Stub Series", position: 1 } })] }), async () => {
      // series-create opens the new series; start from the library either way.
      await page.keyboard.press("Escape");
      await page.waitForTimeout(300);
      await page.getByText("Manual Stub Series").first().click();
      await page.getByRole("button", { name: "Fetch missing volumes" }).click();
      await page.getByText("Fetched Stub Volume").first().waitFor({ state: "visible" });
      await page.getByRole("button", { name: S["series.addAllWant"] }).click();
      await page.waitForTimeout(500);
      await page.keyboard.press("Escape");
    });
  });

  await step("recommend-libby-setup", async () => {
    await page.getByRole("button", { name: "Recommend", exact: true }).click();
    await page.getByPlaceholder(/./).first().fill("Something cosy");
    await page.keyboard.press("Enter");
    await page.getByRole("button", { name: "LIBBY ↗" }).first().click();
    await page.getByText(/library code|Libby/i).first().waitFor({ state: "visible" });
    await page.keyboard.press("Escape");
  });

  await step("recommend-loved-authors", async () => {
    const [lib] = await kindLibraries();
    await service.rest("books", { method: "POST", body: { profile_id: lib.id, title: "Loved Stub", author: "Adored Author", status: "read", rating: 5, loved: true } });
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.getByRole("button", { name: "Recommend", exact: true }).click();
    await page.getByText("Loved authors").waitFor({ state: "visible" });
    await page.getByText("Adored Author").first().waitFor({ state: "visible" });
    if (STUB) {
      // The no-AI shelf for that author: the catalogue's listing, without the
      // book already on the shelf. "Want" adds a book straight from it.
      const shelf = page.locator("[data-shelf]").filter({ hasText: `More by ${SHELF_AUTHOR}` });
      await shelf.locator("[data-shelf-book]").filter({ hasText: SHELF_BOOK }).waitFor({ state: "visible" });
      if (await shelf.locator("[data-shelf-book]").filter({ hasText: "Loved Stub" }).count()) throw new Error("a book already owned is on the author's shelf");
      await shelf.getByRole("button", { name: new RegExp(`: ${SHELF_BOOK}$`) }).first().click();
      await shelf.getByText("Added").waitFor({ state: "visible" });
      const [saved] = await service.rest(`books?profile_id=eq.${lib.id}&title=eq.${encodeURIComponent(SHELF_BOOK)}&select=status,author`);
      if (saved?.status !== "wanttoread" || saved?.author !== SHELF_AUTHOR) throw new Error(`shelf add not saved as wanted: ${JSON.stringify(saved)}`);
    }
    await goLibrary();
  });

  await step("import-guides-open", async () => {
    await openSettings();
    await page.getByRole("button", { name: `How to export from ${KIND.links.storeName}` }).click();
    const firstStep = S["guides.store.steps"].split("\n")[0].replace(/<[^>]+>/g, "");
    await page.getByText(firstStep.slice(0, 40), { exact: false }).first().waitFor({ state: "visible" });
    await page.getByRole("button", { name: "How to export from Libby" }).click();
    await page.getByText(S["guides.libby.note"].slice(0, 40), { exact: false }).first().waitFor({ state: "visible" });
    await page.keyboard.press("Escape");
  });

  await step("refresh-metadata", async () => {
    await withMetadata(() => ({ source: KIND.metadata.source, results: [catalogueResult("Crowd Favourite", { author: "Popular Author" })] }), async () => {
      await openSettings();
      await page.getByRole("button", { name: /Refresh this library/ }).click();
      await page.getByText(/Filled|filled|Updated|updated|refreshed|Nothing to fill|up to date/i).first().waitFor({ state: "visible", timeout: 120000 });
    });
    await page.keyboard.press("Escape");
  });

  await step("audible-file-refused", async () => {
    const file = path.join(FIXTURES, "audible-library.csv");
    writeFileSync(file, "Title,Authors,Narrators,Length\nRefused Stub,Some Author,Some Narrator,10 hrs\n");
    await openSettings();
    await page.locator("input[type=file]").first().setInputFiles(file);
    if (KIND.import.refuseFormats.includes("audible-csv")) {
      await page.getByText(KIND.import.refuseMessage.slice(0, 40), { exact: false }).first().waitFor({ state: "visible" });
    } else {
      // AudioLib takes Audible files as before.
      await page.getByText(/Refused Stub|imported|Import/i).first().waitFor({ state: "visible" });
    }
    await page.keyboard.press("Escape");
    await page.keyboard.press("Escape");
  });

  await step("import-goodreads-ebook", async () => {
    const file = path.join(FIXTURES, "goodreads-pages.csv");
    writeFileSync(file, "Title,Author,My Rating,Exclusive Shelf,Number of Pages,Average Rating\nPaged Stub,Page Author,4,read,432,4.1\n");
    await openSettings();
    await page.locator("input[type=file]").first().setInputFiles(file);
    await page.getByText("Paged Stub").first().waitFor({ state: "visible", timeout: 30000 }).catch(() => {});
    await page.keyboard.press("Escape");
    const [lib] = await kindLibraries();
    let row;
    for (let i = 0; i < 20 && !row; i++) {
      [row] = await service.rest(`books?profile_id=eq.${lib.id}&title=eq.Paged%20Stub&select=*`);
      if (!row) await page.waitForTimeout(500);
    }
    if (!row) throw new Error("Goodreads row not imported");
    if (KIND.kind === "ebook" && row.page_count !== 432) throw new Error(`page_count ${row.page_count}`);
    if (KIND.kind !== "ebook" && row.page_count != null) throw new Error("an audiobook import kept a page count");
  });

  await step("no-store-promo", async () => {
    // Commissions are off (src/lib/commission.js): not a subscriber, not shown
    // today, then add a book, and no store promo or tagged link appears.
    const acct = await me();
    const [us] = await service.rest(`user_settings?account_id=eq.${acct}&select=settings`);
    await service.rest(`user_settings?account_id=eq.${acct}`, { method: "PATCH", body: { settings: { ...(us?.settings ?? {}), [KIND.prefs.storeSubscriber]: false } } });
    await page.evaluate((k) => localStorage.removeItem(k), KIND.prefs.storePromoDay);
    await page.removeLocatorHandler(page.getByRole("button", { name: S["promo.subscriber"] }));
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.locator('button[aria-label="Settings"]').waitFor({ state: "visible" });
    await addBookManually("Promo Stub Book");
    await page.waitForTimeout(800);
    if (await page.getByText(S["promo.title"]).count()) throw new Error("the store promo still appears");
    if (await page.locator('a[href*="tag="]').count()) throw new Error("a link still carries an affiliate tag");
    if (await page.getByText("As an Amazon Associate").count()) throw new Error("the disclosure still shows");
  });

  await step("share-add-to-my-library", async () => {
    const [lib] = await kindLibraries();
    // An empty library of this kind to add into, so the add has somewhere it
    // isn't already (adding a book back into its own shelf is refused).
    await service.rest("profiles", { method: "POST", body: { account_id: await me(), name: "Share Target", kind: KIND.kind } });
    const target = (await kindLibraries()).find((l) => l.name === "Share Target");
    const inTarget = async () => (await service.rest(`books?profile_id=eq.${target.id}&select=id`)).length;
    const addFirstBook = async () => {
      await page.goto(`${BASE}/share/${lib.id}`, { waitUntil: "domcontentloaded" });
      await page.locator('[data-book-card="book"]').first().waitFor({ state: "visible" });
      // The book's dialog carries "Add to my library"; with more than one
      // library of this kind the page asks which.
      await page.locator('[data-book-card="book"]').first().click();
      await page.getByRole("button", { name: "Add to my library" }).first().click();
      await page.getByRole("radio").and(page.locator(`[value="${target.id}"]`)).check();
      await page.getByRole("button", { name: "Add to Library", exact: true }).click();
    };
    try {
      await addFirstBook();
      let added = false;
      for (let i = 0; i < 20 && !added; i++) {
        added = (await inTarget()) === 1;
        if (!added) await page.waitForTimeout(300);
      }
      if (!added) throw new Error("Add to my library added nothing");
      // The same book again: refused, no second copy (A-SH-03 / S-SH-03).
      await addFirstBook();
      await page.getByText("Already in Share Target").waitFor({ state: "visible" });
      if ((await inTarget()) !== 1) throw new Error("second add made a duplicate");
    } finally {
      await service.rest(`profiles?id=eq.${target.id}`, { method: "DELETE" });
    }
  });

  await step("admin-tab", async () => {
    await service.rest(`accounts?id=eq.${await me()}`, { method: "PATCH", body: { is_admin: true } });
    await page.goto(FIRST_URL, { waitUntil: "domcontentloaded" });
    await page.getByRole("button", { name: "Admin", exact: true }).click();
    await page.getByText("Disable new account signups").waitFor({ state: "visible" });
    if (await page.getByText("Amazon Associates affiliate tag").count()) throw new Error("the affiliate tag field still shows");
    await service.rest(`accounts?id=eq.${await me()}`, { method: "PATCH", body: { is_admin: false } });
    await goLibrary();
  });

  await step("library-delete", async () => {
    await service.rest("profiles", { method: "POST", body: { account_id: await me(), name: "Doomed Shelf", kind: KIND.kind } });
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.getByRole("button", { name: "Doomed Shelf" }).click();
    await openSettings();
    await page.getByRole("button", { name: /Delete the library/ }).click();
    // The confirm button reads "DELETE" (ConfirmRow's label).
    await page.getByRole("button", { name: /^delete$/i }).click();
    for (let i = 0; i < 20; i++) {
      if (!(await myLibraries()).some((l) => l.name === "Doomed Shelf")) return;
      await page.waitForTimeout(300);
    }
    throw new Error("library not deleted");
  });

  await step("password-recovery-dialog", async () => {
    // A real recovery link from the local auth server; following it fires
    // PASSWORD_RECOVERY and the app asks for a new password.
    const link = await authAdmin("generate_link", { method: "POST", body: { type: "recovery", email: EMAIL, redirect_to: `${BASE}/` } });
    const action = link.action_link ?? link.properties?.action_link;
    if (!action) throw new Error("no recovery link");
    // The local auth server redirects to its own site URL, not the dev
    // server; keep the session fragment and land it on the app instead.
    const r = await fetch(action, { redirect: "manual" });
    const to = r.headers.get("location") ?? "";
    const hash = to.slice(to.indexOf("#"));
    if (!hash.includes("type=recovery")) throw new Error(`no recovery session in ${to.split("#")[0]}`);
    // Leave the app first: from "/" a "/#…" goto only changes the fragment,
    // and the email link always opens a fresh page.
    await page.goto("about:blank");
    await page.goto(`${BASE}/${hash}`, { waitUntil: "domcontentloaded" });
    await page.getByText("Set a new password").waitFor({ state: "visible", timeout: 20000 });
    await page.keyboard.press("Escape");
  });

  // ---------- backlog: flows the bug triage found uncovered (docs/to-do.md) ----------
  const freshPage = async () => {
    await page.goto("about:blank");
    await page.goto(FIRST_URL, { waitUntil: "domcontentloaded" });
    // Signed in or not, wait until the page shows which before acting.
    const settings = page.locator('button[aria-label="Settings"]');
    await settings.or(page.getByRole("button", { name: "Sign in" }).first()).first().waitFor({ state: "visible", timeout: 30000 });
    if (!(await settings.isVisible())) await signInAgain();
    await settings.waitFor({ state: "visible" });
  };

  await step("book-delete-ui", async () => {
    const [lib] = await kindLibraries();
    await service.rest("books", { method: "POST", body: { profile_id: lib.id, title: "Deletable Stub", author: "Short Lived", status: "wanttoread" } });
    await freshPage();
    await page.getByText("Deletable Stub").first().click();
    await page.getByRole("button", { name: "Delete", exact: true }).first().click();
    await page.getByText('Delete "Deletable Stub"?').waitFor({ state: "visible" });
    await page.getByRole("button", { name: "Delete", exact: true }).last().click();
    for (let i = 0; i < 20; i++) {
      if (!(await service.rest(`books?profile_id=eq.${lib.id}&title=eq.Deletable%20Stub&select=id`)).length) {
        // The card and the "Deleted …" toast both carry the title, and either
        // can outlast the other, so wait until neither is left.
        const titled = page.getByText("Deletable Stub");
        for (let j = 0; j < 40 && (await titled.count()); j++) await page.waitForTimeout(250);
        if (await titled.count()) throw new Error("deleted book still on screen");
        return;
      }
      await page.waitForTimeout(300);
    }
    throw new Error("book not deleted");
  });

  await step("library-age-group", async () => {
    const [lib] = await kindLibraries();
    await freshPage();
    await openSettings();
    await page.getByRole("button", { name: "Teens", exact: true }).click();
    for (let i = 0; i < 20; i++) {
      const [row] = await service.rest(`profiles?id=eq.${lib.id}&select=age_group`);
      if (row?.age_group === "teens") break;
      if (i === 19) throw new Error(`age group is ${row?.age_group}`);
      await page.waitForTimeout(300);
    }
    await page.getByRole("button", { name: "Adult", exact: true }).click();
    await page.keyboard.press("Escape");
  });

  await step("libby-availability-badge", async () => {
    // A library code and a wanted book never checked: the background refresh
    // asks /api/metadata?libby=… (stubbed) and the card shows the wait.
    const acct = await me();
    const [us] = await service.rest(`user_settings?account_id=eq.${acct}&select=settings`);
    await service.rest(`user_settings?account_id=eq.${acct}`, { method: "PATCH", body: { settings: { ...(us?.settings ?? {}), libby_key: "stublib" } } });
    const [lib] = await kindLibraries();
    await service.rest("books", { method: "POST", body: { profile_id: lib.id, title: "Waitlisted Stub", author: "Popular Writer", status: "wanttoread" } });
    const seen = [];
    await withMetadata((url) => {
      if (url.includes("libby=")) { seen.push(url); return { owned: true, available: false, waitDays: 3, holds: 2, copies: 1 }; }
      return { source: KIND.metadata.source, results: [] };
    }, async () => {
      await freshPage();
      await page.getByText("~3d wait").first().waitFor({ state: "visible", timeout: 30000 });
    });
    if (!seen.some((u) => u.includes("libby=stublib"))) throw new Error("no availability lookup");
    if (KIND.kind === "ebook" && !seen.some((u) => u.includes("kind=ebook"))) throw new Error("ebook lookup without kind=ebook");
    const [row] = await service.rest(`books?profile_id=eq.${lib.id}&title=eq.Waitlisted%20Stub&select=libby_state,libby_wait_days`);
    if (row?.libby_state !== "wait") throw new Error(`cached state ${row?.libby_state}`);
  });
} catch (e) {
  fatal = e;
  console.log(`\nFATAL: ${e.message}`);
  await page.screenshot({ path: path.join(SHOTS, "FATAL.png"), fullPage: true }).catch(() => {});
} finally {
  await browser.close();
  try { const u = await findUserByEmail(EMAIL); if (u) await authAdmin(`users/${u.id}`, { method: "DELETE" }); } catch { /* ignore */ }
}

// ---- report ----
const pass = results.filter((r) => r.status === "PASS").length;
console.log("\n\n========== COVERAGE RESULTS ==========");
for (const r of results) console.log(`${r.status.padEnd(5)} ${r.name}${r.detail ? " — " + r.detail : ""}`);
console.log(`\n${pass}/${results.length} steps passed`);
if (consoleErrors.length) { console.log(`\nConsole/page errors (${consoleErrors.length}):`); consoleErrors.slice(0, 20).forEach((e) => console.log("  " + e)); }

// A suite that aborted before running anything used to satisfy
// `pass === results.length` as 0 === 0 and exit 0, so CI reported a green E2E
// check for a run that tested nothing — the gate passed unconditionally for
// months while the test database was paused. Success now requires that steps
// actually ran and that nothing threw out of the suite body.
const brandClean = BRAND === "storylib" ? reportBrandChecks() : true;
if (!brandClean) {
  console.log("\nFAILED: StoryLib pages leak AudioLib wording or colour (see above).");
  process.exit(1);
}
if (fatal) {
  console.log(`\nFAILED: suite aborted — ${fatal.message}`);
  process.exit(1);
}
if (!results.length) {
  console.log("\nFAILED: no steps ran. The suite reached the report without executing anything.");
  process.exit(1);
}
process.exit(pass === results.length ? 0 : 1);
