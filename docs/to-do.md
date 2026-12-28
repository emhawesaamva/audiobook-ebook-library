# To-do

**This file's first section is the only list of unfinished work.** Everything
below it is history and notes; nothing there is open.

---

## Open work (updated 2026-12-26)

All StoryLib documentation is in `docs/storylib/` (index: `docs/storylib/README.md`;
runbook: `docs/storylib/HANDOFF-storylib.md`). Released to production: R0–R9 (2026-12-15).
Em decided on 2026-12-15 to ship everything left at once: R9-01 launch (#73),
R9-02 (#72, no 14-day wait) and the backlog drafts #76–#78, in release PR #80.

### Waiting on Em
Nothing open.

### Agent
Nothing open.

### Keep in mind
- The GitHub repository was renamed on 2026-12-15 from `audiobook-library`
  to `emhawesaamva/audiobook-ebook-library` (Em's choice). GitHub redirects the
  old name; the local `origin` remote points at the new one.
- Search Console verifies **both** audiolib.io and storylib.io (URL-prefix
  properties) through the Google Analytics tag `G-W3JSW9P0NV` in
  `audiolib.html` and `storylib.html`. Removing it drops the verification;
  `test/analytics-tag.test.js` fails if either page loses it.
- `hello@storylib.io` is a forward-only address at DreamHost (set up by Em,
  2026-12-14).

When an item is finished, move it to "Done" below with the date.

***

# History and notes (nothing open below this line)

## StoryLib log

### Done
- 2026-12-28: connecting an assistant by signing in, instead of pasting a token
  (`api/_lib/oauth-core.js`, `src/components/Connect.jsx`). Pasted tokens still
  work.
- 2026-12-28: commissions off (Em). One switch, `COMMISSIONS` in
  `src/lib/commission.js`: no affiliate tags, store prompts, disclosures or
  Admin tag field. The saved tag stays in `app_settings`, unused.
- 2026-12-28: new accounts start with both kinds of email on (migration
  `20270107000000`); first-run setup says so. Existing accounts keep their own
  choice.
- 2026-12-28: emails about new books by authors a reader rates well, and in
  series they have started (`api/_lib/new-books.js`, `newReleases` in
  `metadata-core.js`). Its own switch in Settings (`settings.new_books`), no
  library card needed, same daily run and email as the library alerts.
  `new_book_alerts` (migration `20270106000000`) keeps each to one mention.
  "New" is strict, as a listing by date is mostly podcasts and re-recordings;
  a genuine book can be missed, chiefly by someone in a large anthology.
- 2026-12-28: the no-AI shelves check age. The catalogue's own shelving gives
  each listed book an `audience` (`audienceFromLadders`), and a child's or
  teen's library is shown only books filed for that age; one the catalogue
  says nothing about is left out. Also: the MCP server saves settings through
  `merge_user_settings`, so it can't undo a change made in the app, and
  production's migration history was made to match the repo.
- 2026-12-28: the MCP server has the no-AI shelves (`get_shelves`), by the
  Recommend tab's own rules (`src/lib/shelves.js`): next in series, more by
  loved authors, and for audiobooks loved narrators and genres. A listing the
  catalogue doesn't answer is named rather than left out silently.
- 2026-12-28: plan leftovers. Phase 2: the Recommend tab can be limited to a
  named narrator (AudioLib). The catalogue's own list for that narrator
  (`by=narrator`) goes to the model, and only their editions are shown; it
  needs the full name, and suggests the ones on the shelf. Phase 5: a third
  alert, `wait_drop`, when a held book's library wait is at most half, and at
  least two weeks less, than what is left of the recorded wait. Told once a
  hold. Migration `20270105000000_wait_drop_alert.sql` widens the `book_alerts`
  kind check and must be in production before the code.
- 2026-12-28: alerts are recorded before they are sent, so a database fault can
  delay an email but not repeat it, and two runs at once can't both send. A
  failed send takes its record back. An unclear answer from Resend is asked
  again once under the same `Idempotency-Key`. `RESEND_API_KEY` is set in
  Vercel (Production) and AudioLib's first real alert arrived this day.
  Untested, accepted by Em: the off link in a real email, the daily schedule
  firing by itself, and an email from StoryLib.
- 2026-12-28: the MCP server reads the library's blocked narrators (one
  SELECT, bound library only; `listBlockedNarrators` in `mcp-scope.js`). The
  taste profile and the prompt name them, and `search_catalog` marks a result
  `narrator_blocked`.
- 2026-12-28: the MCP server also reads the picks turned down in the app, with
  reasons (`listTurnedDown`; `search_catalog` marks a result `turned_down`),
  and works with every saved library card: `check_availability` answers with
  the best card and lists each one, `set_hold` takes the card a hold is on, and
  `get_library` lists the cards. A library that can't be reached is now
  reported as unknown; it used to be reported, and cached, as "doesn't have it".
- 2026-12-28: alerts (plan "Phase 5"). An account that turns them on in
  Settings (`alerts` in user settings; off by default; needs a library card)
  gets one email a day at most per site, listing wanted books that can be
  borrowed and holds whose card has a copy on the shelf
  (`api/_lib/alerts-core.js`). The run is a private scheduled function
  (`api/alerts-run.js`; `vercel.json` "schedules", 15:00 UTC daily): it checks
  each such account's wanted and held books at its library cards from the
  server, which no part of the app did before. `book_alerts` (migration
  `20270102000000_book_alerts.sql`, applied to production 2026-12-28; service
  role only) records what was sent so each book is told once per change. Mail
  goes through Resend from `alerts@audiolib.io` / `alerts@storylib.io`, replies
  to `hello@storylib.io`. Every email links to `/api/alerts?off=<signed>`,
  which turns alerts off after a button press or a mail app's one-click POST.
  Limits: 50 emails a run, 60 books an account.
- 2026-12-28: the status sort runs reading, want, recommended, finished, did
  not finish (Em's order); the grid heading spells "Did not finish". The
  "use your library with Claude" card sits in the first row of cards, after
  the first heading. The titles suggested on the Holds tab open Libby and ask
  whether a hold was placed.
- 2026-12-28: best way to get it (plan "Phase 4"). One line of advice on each
  pick and in the menu of each wanted book (`src/lib/bestWay.js`,
  `src/components/BestWay.jsx`): borrow now, included in a subscription the
  reader has declared, place a hold (with the wait and the card), or buy with
  a credit or cash. The store's side comes from Audible's catalogue
  (`productOffer` in `api/_lib/metadata-core.js`; `/api/metadata?offer=<ASIN>`
  for books already saved): list price, whether a credit buys it, and plan
  names. Two plan names are mapped, on evidence and not on documentation:
  "US Minerva" as Audible's Plus catalogue and "KindleUnlimited". The others
  are ignored. Settings (AudioLib) gained "A credit costs me" and "I have
  Kindle Unlimited". StoryLib gets the library half only: the ebook catalogue
  has no price. Saved searches do not keep prices.
- 2026-12-28: several library cards (plan "Phase 3", the rest of it). Up to
  five Libby cards in Settings, each a code, a name and a hold limit
  (`libby_cards` in user settings; `libby_key` and `hold_limit` stay the first
  card's, for the MCP server). Every tracked book is checked at each card and
  the best answer is cached with its card (`books.libby_card`: on the shelf,
  else the shortest wait; `src/lib/libbyCards.js`). A hold records its card
  (`books.hold_card`); the Holds tab counts slots per card. Recommend's
  "available now" covers every card and each pick names its card. Migration
  `20270101000000_library_cards.sql` was applied to production on 2026-12-28,
  before the code. Changing the cards makes cached availability stale
  (`libby_cards_changed_at`).
- 2026-12-28: "never this narrator again" (Em's choice for the narrator limit).
  After "Not for me" and "Don't like the narrator", the reader can block the
  narrator for that library (`blocked_narrators`, `src/lib/narrators.js`).
  Searches, auto suggestions, saved searches and the shelves leave out any book
  crediting them; another edition by someone else can still be picked. Names
  are removed in Settings. The MCP server was added later the same day (above).
- 2026-12-28: search speed. The owned-title check no longer re-derives every
  title's key on each call (63 ms to 1 ms a render at 320 books), the shelves
  are memoised, candidates are looked up in parallel, and a search asks the
  model for medium effort (`app_settings.search_effort` overrides; the
  auto-recommender uses low). The effect of the effort change on wait and on
  pick quality has not been measured.
- 2026-12-28: library fixes (#102): the drawer's Finished opens the edit form
  for a rating; the rating filter has "Not rated"; the list view's book menu
  opens at the pointer; card and cover grids start a new row per status or
  star rating; the store offer is not shown for a book added as finished; a
  pick added as finished can be rated on its card; the add form says when a
  book is already in the library.
- 2026-12-27: shelf "Well loved in <genre>" for the reader's two most enjoyed
  genres (`/api/metadata?by=genre&name=`, `browseGenre` in
  `api/_lib/metadata-core.js`): Audible best sellers in the matching category
  with at least 1,000 ratings averaging 4.4 or more. Audiobooks only.
- 2026-12-27: hold-aware queue, first part (plan "Phase 3"). The Holds tab
  works out, with no model (`src/lib/holdQueue.js`): hold slots used and left
  against a limit the reader types (`hold_limit` in user settings), which
  wanted books to hold next (longest wait first), and bridge picks: wanted
  books on the shelf now that fit before the next hold at the reader's own
  pace. A held book whose copies are available is shown as likely ready. The
  library's live wait is not used to correct a hold's countdown: it is the
  wait for a hold placed today. Not done: several library cards, and the
  "available now" filter across cards.
- 2026-12-27: picks are shown as the model writes them (#99): the proxy passes
  a streamed answer through and each candidate is checked and shown on its own.
- 2026-12-27: search wait and book one. A search shows a shelf that fills as
  it runs (`src/components/SearchProgress.jsx`, `src/lib/searchProgress.js`;
  since redrawn with real covers: the reader's own while the model chooses,
  each confirmed pick's as it is checked):
  lines about what the model was handed while it chooses, paced by how long
  the last search took on this device, then a real count as each candidate is
  checked. A verified pick that is a later volume of a series the reader has
  not started is swapped for its first book (`startAtBookOne` in
  `src/lib/recommend.js`); the card says which book was suggested. Output
  budget for a search raised to 16000 tokens after answers were cut off (#96).
- 2026-12-27: finding, the surface (plan "Phase 2"), first part. Shelves on
  the Recommend tab that use no model: next in your series, more by authors
  and narrators you rate well (`/api/metadata?by=author|narrator&name=`,
  `src/lib/shelves.js`, `src/components/Discover.jsx`). Limits on picks:
  longest length, standalone or first in series, available now at the library.
  A setting turns the automatic suggestions off. Searches are saved
  (`recommendation_searches`, newest 20 per library; migration
  `20261231000000_recommendation_searches.sql` goes to production before the
  code) and can be reopened. Not done: a "crowd favourites in your genres"
  shelf, several library cards.
- 2026-12-27: finding, first part (plan "Phase 1: the engine"). One taste
  profile for the app and the MCP server (`src/lib/tasteProfile.js`): every
  rating band, abandoned books, turned-down picks, tags, length, series in
  progress, where the reader parts from the crowd. Picks are checked against
  the catalogue before they are shown (`src/lib/recommend.js`) and carry its
  cover, narrator, length, series and description. "Not for me" and "Already
  finished" on every pick. Adult libraries get nonfiction too. The
  auto-recommender saves only catalogue-checked books.
- 2026-12-27: finding, second part. A reason on "Not for me" (stored on
  `rejected_recommendations.reason`, fed to the profile). Every pick shown is
  recorded in `recommendation_events` with its outcome; the Admin tab reports
  added, turned down and later ratings per prompt version and model
  (`PROMPT_VERSION` in `src/lib/ai.js`; bump it when the prompts change). The
  Recommend tab shows the reader the exact profile the model is sent.
  Migration `20261230000000_recommendation_feedback.sql` goes to production
  before the code.
- 2026-12-27: sharing is opt-in per library (`profiles.shared`, migration
  `20261229000000_opt_in_sharing.sql`). Before this, anyone with the
  publishable key could list every library and its books. Em chose to start
  every existing library private, so share links sent out earlier stop working
  until the owner turns sharing on in the Share dialog.
- 2026-12-27: Em retired the "AudioLib must not change" rule (INV-1). Removed
  the `invariance` CI job, `npm run test:invariance` and the comparison
  scripts; `test/invariance.test.js` became `test/contract-snapshots.test.js`.
  The `ebooks-baseline` tag is no longer used by anything.
- 2026-12-26: moved the `ebooks-baseline` tag from d86ab0e to a0aec54 (Em's OK),
  so invariance accepts the header link between the two sites; #88 fixed the
  StoryLib leak check that the link had broken.
- 2026-12-26: Em confirmed the storylib.io sitemap check in Search Console is
  done.
- 2026-12-26: DOD-6 run and marked done: no production runtime errors in the
  preceding 7 days (see the parity checklist for what that window covers).
- 2026-12-17: #83 merged (OverDrive fallback filtered to English, plus
  Audiobook format for audiobooks; StoryLib's Holds tab, hold dialog and "Skip —
  just search" search ebooks).
- 2026-12-15: Em, in the browser: storylib.io and audiolib.io added to Search
  Console (verified through Google Analytics) and both sitemaps submitted
  (F-08); audiolib.io Success, storylib.io pending. OverDrive filter
  parameters read: `f-languages=en`, `f-formatClassification=Audiobook`.
- 2026-12-15: #81 merged (series numbers, header availability, Libby guide,
  drawer e2e, lazy loading, docs folder). Invariance passed without moving
  `ebooks-baseline`. Production: `verify-hosts.mjs` 13/13 on audiolib.io, all
  StoryLib checks on storylib.io, app file 252 kB with the lazy parts served.
- 2026-12-15: branch and worktree cleanup. GitHub has only `master`; 29
  merged or closed branches deleted. The ones closed without merging, plus
  three local `scratch/` branches, are kept as `archive/<branch>` tags.
  Worktrees `-int`, `-r2`, `-r3`, `-r5m` and `-r5` removed, the :5173 dev
  server stopped, and the main `AudioLib-io` folder is on `master`.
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
  (app 305 kB, React 143 kB, Supabase 211 kB); warning gone. Lazy loading of Admin,
  Settings and the onboarding wizard shipped in #81.

- **E2E coverage — done:** `up-next-drawer-hover-and-pin` covers hover, pin,
  Escape and click-away; `admin-tab` already covered Admin. OAuth and
  email-confirmation flows stay out of scope (header comment in `coverage.mjs`).

- **`libbySearchUrl`'s no-library fallback** had no language filter.
  **Fixed, #83.**
