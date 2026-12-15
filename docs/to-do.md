# To-do

**This file's first section is the only list of unfinished work.** Everything
below it is history and notes; nothing there is open.

---

## Open work (updated 2026-12-15)

All StoryLib documentation is in `docs/storylib/` (index: `docs/storylib/README.md`;
runbook: `docs/storylib/HANDOFF-storylib.md`). Released to production: R0–R9 (2026-12-15).
Em decided on 2026-12-15 to ship everything left at once: R9-01 launch (#73),
R9-02 (#72, no 14-day wait) and the backlog drafts #76–#78, in release PR #80.

### Waiting on Em
- [ ] Submit `storylib.io/sitemap.xml` in Google Search Console (F-08). The
      release is live, so this can be done now.
- [ ] With that: paste the agent's one-line prompt into browser Claude to read
      OverDrive's language-filter URL (overdrive.com blocks automated requests).

### Agent, in order
1. Merge #81 (backlog batch 2: series numbers, header availability, Libby
   guide, drawer e2e, lazy loading, docs under `docs/`) and smoke-check. If
   invariance flags the intended AudioLib changes (series header badge, Libby
   guide copy, "#" hidden when a volume has no number, MCP "21 tools" copy),
   check those are the only differences and move `ebooks-baseline` in a PR
   that says so (plan R0-01 note).
2. Fix `libbySearchUrl`'s no-library fallback with OverDrive's language filter,
   once Em's browser check gives the URL format.
3. **DOD-6 on or after 2026-12-22**: compare a week of production runtime
   errors with the clean 2026-12-07 → 12-14 baseline.
4. **Branch and worktree cleanup** (Em: "document this as an item we need
   to do", 2026-12-15 — do it once #80 and #81 have merged, not before):
   - GitHub: delete every branch whose PR is merged or closed (22 on
     2026-12-15, plus #72/#73/#76–#81's once merged). GitHub can restore a
     deleted PR branch from the PR page.
   - This computer: remove the idle worktrees `AudioLib-io-int`, `-r2`, `-r3`,
     `-r5m` (all clean on 2026-12-15; check `git status` again first), stop the
     leftover dev server on :5173 (from `-r5m`), switch the main `AudioLib-io`
     checkout from `storylib/r1-brand-theme` to `master`, prune local branches
     (`git fetch --prune`, then delete those already merged), and finally
     remove the `AudioLib-io-r5` worktree.

When an item is finished, move it to "Done" below with the date.

***

# History and notes (nothing open below this line)

## StoryLib log

### Done
- 2026-12-15: release #80 merged (R9-01 launch #73, R9-02 #72, #76–#78,
  #79's docs). Production deploy green; `verify-hosts.mjs` 13/13 on audiolib.io
  and all StoryLib checks on storylib.io; storylib.io no longer sends noindex;
  `/api/mcp` → 401 with the right realm on both hosts; `/v1/messages` without a
  session → 401.
- 2026-12-15: R9-02 applied to production (DOD-9 done; see parity checklist).
- 2026-12-15: lazy loading of Admin, Settings and the onboarding wizard (#81).
- R8 merged; storylib.io moved to production by Em; both hosts pass
  `verify-hosts.mjs`, storylib.io `/api/mcp` → 401 realm storylib.io (2026-12-14).
- #74 merged; audiolib.io matches the updated route baseline 13/13.
- Branching auth email templates built and verified 10/10 on a local stack.
- F-07 passed (2026-12-14): Em signed in to storylib.io with a fresh Google
  account. Account created (provider google, not admin), first library is
  kind ebook, two books added with page counts and covers, no runtime errors.
- Google Books key (F-09), Libby export check (F-13), auth email export
  (F-06 step 0), Kindle paste test (F-12, rejected).
- storylib.io DNS at DreamHost, Vercel domains, Supabase redirect URL, Google
  OAuth origin (F-02–F-04), 2026-12-14. StoryLib CI checks required (F-01).
- Email forwarding to hello@storylib.io and a signed-in check of audiolib.io
  confirmed by Em.

### Decisions (Em, 2026-12-14)
- RA-1 reversed: audiolib.io serves the app for /signin, /login and unknown
  paths, matching StoryLib (#74; route baseline updated).
- RA-2 kept: StoryLib's Admin shows the shared settings with a note.
- Purchased Kindle books: added by hand, or through the Goodreads import if
  they're on Goodreads (the guide says so). No Amazon-data importer.
- Loved count kept: a loved series counts every volume.
- Amazon Associates (F-05) skipped: the account closed on 2026-12-11. The
  affiliate tag stays in Admin settings (Em's choice).
- Branded auth emails (F-06) skipped: Supabase only allows editing templates
  with custom SMTP. Both apps send the existing brand-neutral emails (D-14
  fallback). The branching templates stay in `supabase/templates/branching/`
  in case custom SMTP is ever set up.
- Preview-deployment sign-in: not wanted (previews share the production
  database).

### Decisions (Em, 2026-12-15)
- R9-02 (drop the `profiles.kind` default): no 14-day wait; ship now.
- R9-01 launch: go now — storylib.io opens to search engines.
- Backlog fixes #76–#78: ship now, in the same release (#80), not after R9.
- Data check of the Em library: nothing lost during development (all 301
  entries matched the 2026-12-04 snapshot field by field). Children of Strife
  leaving Up Next was Em's own edit — leave it.
- Series numbers: correct The Captive's War in the Em library (Livesuit 1.5,
  The Faith of Beasts 2) — done.
- Documentation: all of it under `docs/`, StoryLib's under `docs/storylib/`.
- Branch and worktree cleanup: record it as a task (Agent step 5), don't do it
  yet.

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

***

## 1. Known gaps and open questions

### Series headers never show availability — **done (2026-12-15)**
`seriesLibbyBadge` sums up the volumes you are still deciding on: any available
→ "Libby · 2 of 3 available"; else any hold → "Libby on hold"; else the shortest
wait; else the store-only label.

### The Anthropic → Gemini fallback has never actually run — **verified (2026-12-15)**
A forced-Gemini request to production `/v1/messages` returned a real Gemini
answer in the Anthropic shape (`_provider: "gemini"`). The credit-exhausted
trigger matches Anthropic's documented "credit balance is too low" message and
is unit-tested; it will only be seen live when credit actually runs out.

***

## 2. Smaller items

- **Found during R9-04 (2026-12-14) — all handled (#77, #76, #81):**
  - `McpTokens.jsx` tells people "Claude should list 20 tools"; the server has 21.
    **Fixed in draft PR `backlog/small-fixes`.**
  - `identifyBook` in `src/lib/ai.js` (and both kinds' `identifyBookSystem`
    prompt) has no callers since paste import moved to `identifyBookList`.
    **Removed in `backlog/small-fixes`.**
  - AudioLib's series numbers come from Audible's `sort` value, not the book's
    number in the series, so they can be off (e.g. novellas, omnibuses).
    **Researched 2026-12-15:** the lookup already used `sequence` since #52
    (2026-12-13). Em's library checked against Audible: 145/149 numbered volumes
    match; The Captive's War (Livesuit 2→1.5, The Faith of Beasts 3→2) fixed in
    the data with Em's OK; Threshold Universe is unnumbered on Audible and blank
    here too. Remaining fallback (unnumbered volumes got their list place as a
    number) fixed in `backlog/series-no-number`.
  - `/v1/messages` (the AI proxy) is unauthenticated, as `/api/metadata` is —
    anyone who finds it can spend the Anthropic budget. **Draft PR
    `backlog/ai-proxy-auth`: requires a Supabase session; merge after R9.**
  - The Admin tab counts libraries and books with single unpaged queries; past
    PostgREST's 1000-row cap the numbers will quietly stop growing.
    **Paged in `backlog/small-fixes`** (376 books today, so not yet biting).
  - AudioLib's Libby import guide says ebooks are skipped, but Libby's CSV export
    has no format column, so they can't be filtered out (pre-existing).
    **Fixed:** the guide now points to the Data (JSON) export, as StoryLib's does.

- **Bundle size.** The production build emits a >500KB chunk warning. **Draft PR
  `backlog/bundle-split`:** React and Supabase in their own long-cached files
  (app 305 kB, React 143 kB, Supabase 211 kB); warning gone. Lazy-loading Admin
  and the import pipeline: see Open work, Agent step 4.

- **E2E coverage — done:** `up-next-drawer-hover-and-pin` covers hover, pin,
  Escape and click-away; `admin-tab` already covered Admin. OAuth and
  email-confirmation flows stay out of scope (header comment in `coverage.mjs`).

- **`libbySearchUrl`'s no-library fallback** points at `overdrive.com/search` with
  no language filter, while every other Libby link is pinned to `language-en`.
  overdrive.com refuses automated requests (403): see Open work (Em's browser
  check, then Agent step 5).
