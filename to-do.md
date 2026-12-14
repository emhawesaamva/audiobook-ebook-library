# To-do

Last reviewed: 2026-12-13.

---

## 0. StoryLib: waiting on Em (added 2026-12-06)

From `PLAN-ebooks-addition.md` (Part F and Part G, pass 6). Releases R0–R3 can
start without any of these; R4 can't finish without the Google Books key, the
Kindle test and the Libby check.

- [x] **Google Books API key** (F-09). Done 2026-12-13: project "Audiobook
      Library", restricted to the Books API (1,000/day, 100/min), set in Vercel
      as `GOOGLE_BOOKS_API_KEY` for Production and Preview. Takes effect on the
      next deploy.
- [ ] **Contact email for Open Library** (F-11). Only needed if Google Books
      misses a target and Open Library has to fill that field. A role address,
      not a personal one.
- [x] **Kindle paste test** (F-12). Done 2026-12-13, and **rejected**: Amazon's
      *Content & Devices* list shows 25 books a page with no export, one page
      copies as ~5,800 characters with the menus, and a 316-book library would
      take 13 rounds. Of the 25 books on the page, 24 were library loans, which
      Libby's JSON import already covers. **Open decision:** how StoryLib handles
      *purchased* Kindle books (see "Purchased Kindle books" below).
- [x] **Libby export check** (F-13). Done 2026-12-13: JSON `cover.format` is
      `"ebook"`/`"audiobook"`; the CSV has no format signal. Recorded in
      `docs/ebook-sources-spike.md`, item 5.
- [x] **Export today's auth emails** into `supabase/templates/audiolib/`
      (F-06 step 0). Done in R0 (#51).
- [ ] **Confirm or reverse two calls** made for you:
      - RA-1: unknown pages on audiolib.io stay "not found" after StoryLib launches.
      - RA-2: StoryLib's Admin keeps the shared settings (sign-ups, affiliate tag,
        model) with copy saying they apply to both apps. The alternative is to
        hide them on StoryLib.
- [ ] **Optional:** an independent review of the plan as revised in PR #44.
- [ ] **R5 migration to production** (PR #63, draft until this is done):
      confirm the `profiles` constraint name on production, run
      `npm run db:clone-prod` then `node scripts/verify-ebooks-migration.mjs`
      locally, then apply `supabase/migrations/20261213000000_ebooks.sql` to
      "Library". Only then merge #63.

Later owner tasks (domain, Supabase and Google sign-in settings, Amazon
Associates, branch protection) are in the plan's Part F, tied to R0, R6 and R8.

***

## 0.5 MCP / live-site bug triage (2026-12-13)

Observations from testing the MCP connector and the live site. Each item was
checked against the code and, where possible, reproduced on the local stack.

| # | Item | Outcome |
|---|---|---|
| 1 | `create_series` / `add_books` fail on mixed statuses | Fixed, #52 |
| 2 | Failed `create_series` leaves an empty header | Fixed, #52 |
| 3 | `fetch_missing` duplicates owned books | Fixed, #52 (standalones are moved in; other series' volumes reported) |
| 4 | Series positions are list order (Rapport #3, not #2.5) | Fixed, #52 |
| 5 | Project Hail Mary "absent" on Libby | Not a bug: Fairfax and DC have only the English ebook and a Spanish audiobook |
| 6 | `owned` disagrees with `in_library` | Renamed `library_owns`, #53 |
| 7 | Header, Stats and API counts differ | Header now counts books, #55 |
| 8 | `max_titles` didn't cap the output | Description corrected, #53 (favourites are deliberately uncapped) |
| 9 | Taste profile "loved" ≠ app Loved | Renamed `favourites` (loved or 5★), #53 |
| 10 | `log_reread` → 0 minutes | Correct for an unfinished book. Note added, #53 |
| 11 | Short title-match keys | Not a bug (exact key equality). Guard test added |
| 12 | Recommend slow, 1 result | Prompt now lists owned titles and asks for 6, #56. Latency is one Sonnet call, unchanged |
| 13 | Up Next tab overlaps first card | Fixed, #54 (overlapped at every width ≥ 640px) |
| 14 | Audible links are searches | Intended. Em chose to keep search links |
| 15–17 | Duplicate Old Man's War, queue starting at 2, holds on finished/DNF | Em's data, left alone. The queue gap is cosmetic: removal doesn't renumber, and order is unaffected |

### Not yet covered by e2e (from the triage)
All three are covered now (R6): `book-delete-ui`, `library-age-group`, and the
import steps (`paste-import-stubbed`, `import-ai-mapped-with-series`,
`update-reimport-shows-diff-and-applies`, `import-goodreads-ebook`).

### Preview deployments can't be signed into (found 2026-12-13)
Google sign-in on a Vercel preview redirects to audiolib.io, and previews have
no test account, so nothing that needs a signed-in user can be tried on a
preview. Previews use the production database, so testing there must not use
a real library. Fix: add `https://library-git-*-emhost.vercel.app/**` to
Supabase → Auth → URL configuration → Redirect URLs (Google sign-in then
returns to the preview), and/or a dedicated test account (email + password).

### Purchased Kindle books (decision needed, replaces the D-11 paste guide)
Options: Amazon's "Request your data" (Kindle files include the purchased
titles; slow to arrive but a CSV the generic importer can map), Goodreads
(if Kindle purchases are synced there, its CSV import already works), or
leave purchases out for now (Libby covers library loans).

***

## 1. Known gaps and open questions

### Series headers never show availability
Only volumes are checked, since a header has no status of its own. A header for a
series you want shows no badge at all. An aggregate ("3 of 5 available") would be
better but needs a rule for mixed states.

### The Anthropic → Gemini fallback has never actually run
`app_settings` has no `ai_credit_exhausted` row, so the path has never fired in
production. It has unit tests (`test/messages-core.test.js`), but the real
Anthropic error shape has never been observed. Worth a deliberate test the next
time credit is intentionally exhausted.

***

## 2. Smaller items

- **Found during R9-04 (2026-12-14), not fixed — each changes AudioLib, so after R9:**
  - `McpTokens.jsx` tells people "Claude should list 20 tools"; the server has 21.
  - `identifyBook` in `src/lib/ai.js` (and both kinds' `identifyBookSystem`
    prompt) has no callers since paste import moved to `identifyBookList`.
  - AudioLib's series numbers come from Audible's `sort` value, not the book's
    number in the series, so they can be off (e.g. novellas, omnibuses).
  - `/v1/messages` (the AI proxy) is unauthenticated, as `/api/metadata` is —
    anyone who finds it can spend the Anthropic budget. Require a Supabase
    session or rate-limit by IP.
  - The Admin tab counts libraries and books with single unpaged queries; past
    PostgREST's 1000-row cap the numbers will quietly stop growing.
  - AudioLib's Libby import guide says ebooks are skipped, but Libby's CSV export
    has no format column, so they can't be filtered out (pre-existing).

- **Bundle size.** The production build emits a >500KB chunk warning. Code-splitting
  the Admin tab and the import pipeline would be the obvious first cut.

- **E2E does not cover** the drawer's hover/pin behaviour, or the
  Admin tab (needs an admin-flagged account). OAuth and email-confirmation flows
  are deliberately out of scope — see the header comment in `coverage.mjs`.

- **`libbySearchUrl`'s no-library fallback** points at `overdrive.com/search` with
  no language filter, while every other Libby link is pinned to `language-en`.
