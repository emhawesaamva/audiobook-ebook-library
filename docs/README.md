# The guide

AudioLib (audiobooks, audiolib.io) and StoryLib (ebooks, storylib.io) are one
codebase, one database and one deployment. The address picks the brand
(`src/brand/`); the library's kind picks its words, fields and links
(`src/kinds/`).

What is left to do is in [`to-do.md`](to-do.md).

1. [Rules](#1-rules)
2. [Make a change](#2-make-a-change)
3. [Run it locally](#3-run-it-locally)
4. [Test it](#4-test-it)
5. [Services](#5-services)
6. [How it works](#6-how-it-works)

## 1. Rules

- **This repository is public.** No secrets, no `.env`, nothing private.
  `.personal` stays untracked, so never `git add -A`.
- **Ask Em before** changing their library data or deleting anything in
  production.
- **Don't** put Em's personal details in requests to outside services, or spend
  their AI budget on reproducing problems.
- **Two documents only:** this one and the to-do list. Correct them as things
  change, and delete what stops being true. Git keeps the past.

## 2. Make a change

1. Branch, and open a PR.
2. If it has a migration, apply that to production first (below).
3. When the checks pass, `gh pr merge <n> --merge`. `master` deploys itself. Em
   has delegated merges and migrations to the agent.
4. Once it is deployed, check production:
   - `node scripts/verify-hosts.mjs`, then again with
     `--host https://storylib.io`
   - on both sites, `POST /api/mcp` answers 401 and `/api/alerts?off=nope`
     answers 400

**A migration** is a file in `supabase/migrations/`. Apply it with the Supabase
MCP (`apply_migration`), then set the new row's `version` and `name` in
`supabase_migrations.schema_migrations` to the file's. New tables are open to
the browser by default: turn on RLS and revoke what isn't needed.
`scripts/schema-fingerprint.sql` compares production's schema with the repo's.

**A small wording or spacing change** can skip the PR:
`npm run deploy:quick -- "what changed"`. The browser tests then run only after
it is live, so not for anything a person clicks.

## 3. Run it locally

Docker must be running.

```bash
npm install
cp .env.example .env
npm run db:start      # the database, with Studio at http://127.0.0.1:54323
npm run db:reset      # build it from the migrations, and add a test account
npm run db:use-local  # point .env at it (your old .env is backed up)
npm run dev
```

The test account's sign-in is printed by `db:reset`. To choose its books, arrange
them in the app and run `db:capture`. `db:clone-prod` copies a real library from
production, which it only reads. Both write files that are never committed.

| Variable | Set in | For |
|---|---|---|
| `VITE_SUPABASE_URL`, `VITE_SUPABASE_PUBLISHABLE_KEY` | `.env`, Vercel | the browser |
| `SUPABASE_URL`, `SUPABASE_SECRET_KEY` | `.env`, Vercel (key: Production only) | the server; the key bypasses RLS |
| `ANTHROPIC_API_KEY` | `.env`, Vercel | picks and imports |
| `GEMINI_API_KEY` | `.env`, Vercel | when Anthropic credit runs out, and live AI tests |
| `GOOGLE_BOOKS_API_KEY` | Vercel | ebook search |
| `RESEND_API_KEY` | Vercel (Production only) | email alerts |

A change in Vercel takes effect at the next deploy. Previews have no secret key,
so `/api/mcp` and `/api/alerts` answer 500 there.

## 4. Test it

| Command | Checks | Needs |
|---|---|---|
| `npm test` | logic | nothing |
| `npm run test:components` | single screens | nothing |
| `npm run test:e2e` | every flow, in a browser | `npm run dev`, local database |
| `npm run test:mobile` | phone layout; `MOBILE_WIDTH=320` for small phones | the same |
| `npm run test:theme` | colors, light and dark | the same |
| `npm run test:integration` | permissions, sign-up, connector, alerts | local database |

- `UI_TEST_BRAND=storylib` runs the browser tests as StoryLib.
- A PR runs them all on both sites, except integration, which runs only when
  certain files change, and nightly. If Supabase won't start ("Rate exceeded"),
  `gh run rerun <run> --failed`.
- Outside services are faked. `USE_REAL_AI=1` uses the real ones, with Gemini
  for the AI.
- The tests delete accounts, so they refuse to touch production.
- After a deliberate change to the connector's output, run
  `UPDATE_SNAPSHOTS=1 node --test test/contract-snapshots.test.js
  test/mcp-ebook.test.js` and read the diff.
- `test/fixtures/storylib-parity.md` ties every StoryLib feature to its test.

## 5. Services

| Service | What to know |
|---|---|
| **Vercel** | Project `library`, `prj_DFUTXaWVZznuDXqN0qK5g8zIXQVK`; team `team_vHiHvmTEuq6rCYoqBxB3Xgn5` |
| **Supabase** | Project "Library", `lschyxipktswvmicodij`. Site URL `https://audiolib.io`; also allows `https://storylib.io/**` and `http://localhost:5173` |
| **Google sign-in** | A Google Cloud web client, for both sites and localhost, returning to `https://lschyxipktswvmicodij.supabase.co/auth/v1/callback` |
| **Resend** | Sends alerts from both domains. Replies go to `hello@storylib.io` |
| **DreamHost** | storylib.io's DNS. Its MX records forward `hello@storylib.io`: don't touch them |
| **Google Analytics** | The tag in `audiolib.html` and `storylib.html` also proves to Search Console that the sites are ours: don't remove it |

**Where book data comes from.** Only Google Books has a key and terms for this
use; the others could change or stop, so every feature needs to cope without
them.

- **Audible:** audiobooks, prices, narrators, and series for both apps. Its
  `sequence` is the number on the book; `sort` is only list order. We read the
  plan name "US Minerva" as "included with membership", which is a guess.
- **Google Books:** ebooks. Good for titles, covers and page counts, poor for
  genres and ratings. Genres come from the matching Audible book, ratings from
  Open Library.
- **Open Library:** ratings run lower than Audible's, so StoryLib has its own
  thresholds (`crowd` in `src/kinds/ebook.js`). Its terms rule out using it as
  the main source.
- **OverDrive (Libby):** availability. In Libby's web addresses ebooks are
  `books`; `ebooks` is silently ignored. Its JSON export says which format a
  loan was; its CSV doesn't.

## 6. How it works

**Picks** (`src/lib/recommend.js`, `tasteProfile.js`). One taste profile feeds
both the app and the connector. The model suggests about 15 books; each is
checked against the catalogue before it is shown, and owned, turned-down and
blocked ones are dropped. What was shown and what became of it is recorded in
`recommendation_events` and reported in Admin; change `PROMPT_VERSION` when the
prompt changes. Production runs at `low` effort (`app_settings.search_effort`)
for speed: first card in about 16 seconds instead of 28.

**Shelves** (`src/lib/shelves.js`) use no AI. A child's or teen's library shows
only books the catalogue files for that age.

**Alerts** (`api/alerts-run.js`, daily at 15:00 UTC). At most one email a day per
site: a wanted book is in, a hold is ready or its wait dropped sharply, a new book
by a loved author or in a series. Each is recorded before it is sent, so a fault
can delay an email but not repeat it. Limits are at the top of
`api/_lib/alerts-core.js`.

**Imports** (`src/lib/importPipeline.js`). Known exports are read by plain code. For
an unknown layout, a model says what each column means and plain code reads the
rows; it may also repair broken rows. Whenever a model was involved the reader
confirms a preview, because a wrong column would spoil the whole import.

**Commissions** are off: one switch, `src/lib/commission.js`.

**The connector** (`/api/mcp`) lets Claude or another assistant use one library.
People add the address, sign in and choose the library; the steps are in Settings.

- It never calls a model: the assistant has its own. `api/_lib/mcp-*.js` must
  never import `messages-core.js`.
- It can suggest what an assistant should do, but not make it. That includes the
  age rule for children's libraries.
- `api/_lib/mcp-scope.js` is the security boundary, because the server's key
  bypasses RLS. Every read and write is limited to the connection's library, the
  library id is stamped on last, only listed tables are reachable, and ids are
  checked and values encoded because they come from a model. Don't copy
  `admin-core.js`, which does neither.
- One setting reaches beyond the library: the library card, shared by the account.
- Tokens are stored only as hashes. `api/_lib/oauth-core.js` is the sign-in and
  lists its own rules. Changing the Supabase secret disconnects everyone.
- Personal notes never go into the taste profile.
- A bulk change can stop part-way. Each is safe to repeat.
