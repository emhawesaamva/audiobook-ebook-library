// StoryLib must not leak AudioLib (plan R6-07, R6-08). Both UI suites call
// checkStoryLibPage() after every step when UI_TEST_BRAND=storylib, and
// report() fails the run if anything was found.
//
// R6-07 leak check: the visible text and every aria-label, title, placeholder
// and alt attribute must not use audiobook vocabulary.
// R6-08 colour check: no element's colour may be one of the amber accent
// values (StoryLib's accent is blue).

const LEAK = /\b(listen|listened|listening|listener|listens|audiobooks?|narrat\w*|audible|AudioLib|hours?|runtime)\b/i;

// Text that may say these words on StoryLib, each with its reason.
const LEAK_ALLOWED = [
  // D-13: Google's consent screen names AudioLib, so the sign-in page says the
  // account is shared.
  "StoryLib and AudioLib share one account — sign in with the same email or Google account you use on AudioLib.",
  // D-11: the refused-file message has to name what it refused.
  "This looks like an Audible library export. StoryLib holds ebooks — import audiobooks into AudioLib at audiolib.io.",
  // D-16: a viewer with no ebook library on an AudioLib share link.
  "Create an AudioLib library to add books.",
  // P-96: Admin's shared settings apply to both apps and say so.
  "When set, all Amazon links in both apps (Kindle in StoryLib, Audible in AudioLib) include your tag for commission tracking. This setting is shared by StoryLib and AudioLib. Amazon's required disclosure is shown to users automatically.",
];

// The accent scale StoryLib replaces (amber, as index.css defines it).
const AMBER = ["#fffbeb", "#fef3c7", "#fde68a", "#fcd34d", "#fbbf24", "#f59e0b", "#d97706", "#b45309"];
const toRgb = (hex) => {
  const n = parseInt(hex.slice(1), 16);
  return `rgb(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255})`;
};
const AMBER_RGB = AMBER.map(toRgb);

// Elements allowed to be amber, by selector, each with its reason.
const COLOUR_ALLOWED = [
  // The lukewarm-crowd note is a warning colour, not the accent (R1-01).
  "[data-lukewarm-note], [data-lukewarm-note] *",
  // The landing mockup's window dots are traffic lights (R1-01).
  "[data-mockup-dots] *",
];

const findings = [];

export async function checkStoryLibPage(page, step) {
  const result = await page.evaluate(({ leak, allowed, amber, colourAllowed }) => {
    const re = new RegExp(leak, "i");
    const out = { leaks: [], colours: [] };
    const scrub = (s) => allowed.reduce((acc, a) => acc.split(a).join(" "), s ?? "");
    // The header link to the other product names it on purpose (Em,
    // 2026-12-20). Take it out of the page while the words are read.
    const siblings = [...document.querySelectorAll("[data-sibling-link]")];
    const displays = siblings.map((el) => el.style.display);
    siblings.forEach((el) => { el.style.display = "none"; });
    const text = scrub(document.body.innerText);
    siblings.forEach((el, i) => { el.style.display = displays[i]; });
    const m = text.match(re);
    if (m) {
      const i = text.search(re);
      out.leaks.push(`text: …${text.slice(Math.max(0, i - 40), i + 40).replace(/\s+/g, " ")}…`);
    }
    for (const el of document.querySelectorAll("[aria-label], [title], [placeholder], [alt]")) {
      if (el.closest("[data-sibling-link]")) continue;
      for (const attr of ["aria-label", "title", "placeholder", "alt"]) {
        const v = el.getAttribute(attr);
        if (v && re.test(scrub(v))) out.leaks.push(`${attr}="${v}" on <${el.tagName.toLowerCase()}>`);
      }
    }
    const skip = new Set(colourAllowed.flatMap((sel) => [...document.querySelectorAll(sel)]));
    for (const el of document.querySelectorAll("body *")) {
      if (skip.has(el)) continue;
      const cs = getComputedStyle(el);
      if (cs.display === "none" || cs.visibility === "hidden") continue;
      for (const prop of ["color", "backgroundColor", "borderTopColor", "borderBottomColor", "borderLeftColor", "borderRightColor", "fill", "stroke"]) {
        if (amber.includes(cs[prop])) {
          const label = `${el.tagName.toLowerCase()}${el.className && typeof el.className === "string" ? "." + el.className.trim().split(/\s+/).slice(0, 3).join(".") : ""}`;
          out.colours.push(`${prop} ${cs[prop]} on ${label}`);
          break;
        }
      }
      if (out.colours.length >= 5) break;
    }
    return out;
  }, { leak: LEAK.source, allowed: LEAK_ALLOWED, amber: AMBER_RGB, colourAllowed: COLOUR_ALLOWED });
  for (const l of result.leaks) findings.push({ step, kind: "leak", detail: l });
  for (const c of result.colours) findings.push({ step, kind: "colour", detail: c });
  return result.leaks.length + result.colours.length;
}

// Prints what was found; returns true when the page set was clean.
export function report() {
  if (!findings.length) {
    console.log("\nStoryLib leak and colour checks (R6-07, R6-08): clean");
    return true;
  }
  console.log(`\nStoryLib leak and colour checks (R6-07, R6-08): ${findings.length} finding(s)`);
  const seen = new Set();
  for (const f of findings) {
    const key = `${f.kind} ${f.detail}`;
    if (seen.has(key)) continue;
    seen.add(key);
    console.log(`  [${f.kind}] ${f.step}: ${f.detail}`);
  }
  return false;
}
