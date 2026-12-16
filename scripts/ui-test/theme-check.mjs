// npm run test:theme — the brand colour check (plan R1-01, P-24, P-45).
//
// For each brand (AudioLib at "/", StoryLib at "/?app=storylib") it reads the
// computed colours of:
//   - the primary "Sign in" button on the landing page,
//   - the READ / NOW / WANT / REC / DNF status chips in a seeded library,
//   - the series modal's crowd-rating sparkline (stroke and point fill),
// and checks them against the brand's palette.
//
// Tailwind v4 palette colours come back from Chrome as oklch(...), so the
// expected value for each is read from a reference element on the same page,
// coloured with that palette entry. The class itself (bg-sky-100) can't be used:
// Tailwind only builds classes the app uses, and after R1 the app uses
// bg-info-100 instead. So the reference takes the value straight from the
// installed Tailwind theme. The accent scales are hex in index.css (amber for
// AudioLib, D-03's blue for StoryLib) and are compared as those hex values.
//
// Requires: dev server (default :5173) on the LOCAL stack — .env from
// `npm run db:use-local` — and Chrome. Creates and deletes its own user.
import { chromium } from "playwright";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { authAdmin, findUserByEmail, assertNotProduction, rest } from "../common.js";

assertNotProduction("the theme check");

const BASE = process.env.UI_TEST_BASE || "http://localhost:5173";
const EMAIL = "theme-check@library-integration.test";
const PASSWORD = "theme-check-1234";

// The installed Tailwind palette, e.g. TW("sky", 100) → "oklch(95.1% …)".
const THEME = readFileSync(createRequire(import.meta.url).resolve("tailwindcss/theme.css"), "utf8");
const TW = (family, shade) => {
  const m = THEME.match(new RegExp(`--color-${family}-${shade}: ([^;]+);`));
  if (!m) throw new Error(`no ${family}-${shade} in tailwindcss/theme.css`);
  return m[1];
};
// The accent scales as index.css defines them (hex).
const AMBER = { 100: "#fef3c7", 500: "#f59e0b", 700: "#b45309" };
const BLUE = { 100: "#dbeafe", 500: "#3b82f6", 700: "#1d4ed8" };

// What each brand should look like: per chip, its background and text colour
// (light mode). Most chips are <family>-100 on <family>-700; DNF is zinc-200 on
// zinc-600 on both brands.
const pal = (family) => ({ bg: TW(family, 100), text: TW(family, 700), name: family });
const acc = (scale, name) => ({ bg: scale[100], text: scale[700], name });
const DNF = { bg: TW("zinc", 200), text: TW("zinc", 600), name: "zinc" };
const EXPECT = {
  audiolib: { accent500: "rgb(245, 158, 11)", chips: { read: pal("emerald"), reading: pal("sky"), wanttoread: pal("violet"), recommended: acc(AMBER, "amber"), dnf: DNF } },
  storylib: { accent500: "rgb(59, 130, 246)", chips: { read: pal("emerald"), reading: pal("cyan"), wanttoread: pal("violet"), recommended: acc(BLUE, "blue"), dnf: DNF } },
};
// Per brand: AudioLib's finished chip says DONE (its books are listened to).
const CHIP_TEXT_BY = {
  audiolib: { read: "DONE", reading: "NOW", wanttoread: "WANT", recommended: "REC", dnf: "DNF" },
  storylib: { read: "READ", reading: "NOW", wanttoread: "WANT", recommended: "REC", dnf: "DNF" },
};

let failures = 0;
const check = (name, actual, expected) => {
  const ok = actual === expected;
  if (!ok) failures++;
  console.log(`${ok ? "✓" : "✗"} ${name}${ok ? "" : `: got ${actual}, expected ${expected}`}`);
};
// Individual readings, grouped under the named checks the parity checklist
// cites (docs/storylib/parity-checklist.md: "chip colours" P-24, "sparkline colour"
// P-45). Each group passes only if every reading in it did, on both brands.
const groupFailures = {};
const reading = (group, name, actual, expected) => {
  const ok = actual === expected;
  if (!ok) groupFailures[group] = (groupFailures[group] ?? 0) + 1;
  console.log(`  ${ok ? "✓" : "✗"} ${name}${ok ? "" : `: got ${actual}, expected ${expected}`}`);
};

// ---- account and library ----------------------------------------------------
async function seed() {
  const old = await findUserByEmail(EMAIL);
  if (old) await authAdmin(`users/${old.id}`, { method: "DELETE" });
  const user = await authAdmin("users", { method: "POST", body: { email: EMAIL, password: PASSWORD, email_confirm: true } });
  // The accounts row comes from a trigger on auth.users.
  let account = null;
  for (let i = 0; i < 20 && !account; i++) {
    [account] = await rest(`accounts?id=eq.${user.id}&select=id`);
    if (!account) await new Promise((r) => setTimeout(r, 250));
  }
  if (!account) throw new Error("no accounts row for the theme-check user");
  // One library per kind, same contents: each brand lists only its own kind
  // (plan R5-02), so AudioLib shows the audiobook one and StoryLib the ebook one.
  for (const kind of ["audiobook", "ebook"]) {
    const [profile] = await rest("profiles", {
      method: "POST", headers: { Prefer: "return=representation" },
      body: { account_id: account.id, name: "Theme Shelf", kind },
    });
    const pid = profile.id;
    const rows = [
      { title: "Chip Read", status: "read" },
      { title: "Chip Reading", status: "reading" },
      { title: "Chip Want", status: "wanttoread" },
      { title: "Chip Rec", status: "recommended" },
      { title: "Chip Dnf", status: "dnf" },
    ].map((b) => ({ ...b, author: "Theme Author", profile_id: pid }));
    await rest("books", { method: "POST", body: rows });
    const [header] = await rest("books", {
      method: "POST", headers: { Prefer: "return=representation" },
      body: { profile_id: pid, title: "Sparkline Saga", author: "Theme Author", is_series: true },
    });
    await rest("books", {
      method: "POST",
      body: [4.1, 3.6, 4.4].map((g, i) => ({
        profile_id: pid, parent_id: header.id, title: `Saga ${i + 1}`, author: "Theme Author",
        status: "read", series_position: i + 1, goodreads_rating: g,
      })),
    });
  }
  // Keep the MCP promo card out of the way (it stores the book count it was dismissed at).
  await rest("user_settings", {
    method: "POST", headers: { Prefer: "resolution=merge-duplicates" },
    body: { account_id: account.id, settings: { mcp_promo_dismissed_at: 1000 } },
  }).catch(() => {});
  return user.id;
}

// ---- measuring ----------------------------------------------------------------
// How Chrome reports a colour value, via a throwaway element styled inline, so
// expected and actual go through the same serialisation.
const computed = (page, bg, text) => page.evaluate(([b, t]) => {
  const el = document.createElement("span");
  el.style.backgroundColor = b;
  el.style.color = t;
  document.body.appendChild(el);
  const cs = getComputedStyle(el);
  const out = { bg: cs.backgroundColor, color: cs.color };
  el.remove();
  return out;
}, [bg, text]);

async function runBrand(browser, brand) {
  const query = brand === "storylib" ? "?app=storylib" : "";
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await ctx.newPage();
  page.setDefaultTimeout(20000);
  await page.route("**/v1/messages", (r) => r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ content: [{ type: "text", text: "{\"recommendations\":[]}" }] }) }));
  await page.route("**/api/metadata**", (r) => r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ results: [] }) }));
  const want = EXPECT[brand];

  // Landing: the primary Sign in button.
  await page.goto(`${BASE}/${query}`);
  const signIn = page.getByRole("button", { name: "Sign in", exact: true }).first();
  await signIn.waitFor();
  check(`${brand}: Sign in button`, await signIn.evaluate((el) => getComputedStyle(el).backgroundColor), want.accent500);

  // Sign in and open the seeded library. sessionStorage keeps the brand.
  await page.goto(`${BASE}/signin`);
  await page.locator("input[type=email]").fill(EMAIL);
  await page.locator("input[type=password]").fill(PASSWORD);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await page.locator('[data-book-card]').first().waitFor();
  check(`${brand}: <html> brand class`, await page.evaluate((b) => document.documentElement.classList.contains(`brand-${b}`), brand), true);

  // Chip colours, against reference elements styled with the palette class.
  for (const [status, exp] of Object.entries(want.chips)) {
    const chip = page.locator("span", { hasText: new RegExp(`^${CHIP_TEXT_BY[brand][status]}$`) }).first();
    await chip.waitFor();
    const got = await chip.evaluate((el) => ({ bg: getComputedStyle(el).backgroundColor, color: getComputedStyle(el).color }));
    const ref = await computed(page, exp.bg, exp.text);
    reading("chip colours", `${brand}: ${CHIP_TEXT_BY[brand][status]} chip background (${exp.name})`, got.bg, ref.bg);
    reading("chip colours", `${brand}: ${CHIP_TEXT_BY[brand][status]} chip text (${exp.name})`, got.color, ref.color);
  }

  // Sparkline in the series modal: stroke and point fill are accent-500.
  await page.locator('[data-book-card="series"]').first().click();
  const line = page.locator("svg polyline").first();
  await line.waitFor();
  reading("sparkline colour", `${brand}: sparkline stroke`, await line.evaluate((el) => getComputedStyle(el).stroke), want.accent500);
  // The point is a circle in the sparkline's own svg (icons have circles too).
  const point = line.locator("xpath=ancestor::*[local-name()='svg'][1]//*[local-name()='circle']").first();
  reading("sparkline colour", `${brand}: sparkline point`, await point.evaluate((el) => getComputedStyle(el).fill), want.accent500);

  await ctx.close();
}

const userId = await seed();
const browser = await chromium.launch({ channel: "chrome", headless: true });
try {
  for (const brand of ["audiolib", "storylib"]) await runBrand(browser, brand);
} finally {
  await browser.close();
  await authAdmin(`users/${userId}`, { method: "DELETE" }).catch(() => {});
}
check("chip colours", groupFailures["chip colours"] ?? 0, 0);
check("sparkline colour", groupFailures["sparkline colour"] ?? 0, 0);
console.log(failures ? `\n${failures} colour check(s) failed` : "\nAll colour checks passed");
process.exit(failures ? 1 : 0);
