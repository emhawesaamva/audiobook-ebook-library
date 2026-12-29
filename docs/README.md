# AudioLib and StoryLib: the guide

Audiobooks at audiolib.io, ebooks at storylib.io: one codebase, one database.
What is left to do is in [`to-do.md`](to-do.md). These are the only two
documents; when something changes, change it here and remove what stopped being
true. Git keeps the past.

- [Rules](#rules)
- [Making a change](#making-a-change)
- [Running it locally](#running-it-locally)
- [Tests](#tests)
- [Services](#services)
- [How the connector works](#how-the-connector-works)
- [How imports work](#how-imports-work)

## Rules

- This repository is **public**. No secrets, no `.env`, nothing private, these
  documents included. `.personal` stays untracked, so avoid `git add -A`.
- Don't change Em's library data without asking.
- Keep Em's personal details out of requests to outside services.
- Don't spend Em's AI budget on reproducing problems.
- Ask Em one question at a time; otherwise keep working, and record what needs
  Em in `to-do.md`.

## Making a change

Branch, open a PR, and merge when the checks pass
(`gh pr merge <n> --merge`). `master` is protected and deploys by itself; a
branch must be up to date to merge. Em has delegated merges and production
migrations to the agent.

**Small changes** (copy, labels, spacing): `npm run deploy:quick -- "what
changed"` runs the unit tests and a build, then pushes straight to `master`. It
refuses changes to `supabase/`, `api/`, `.github/`, `package.json` and
`vercel.json`. The browser tests run only afterwards, so don't use it for
anything a person clicks.

**A migration** goes in `supabase/migrations/`, and to production **before**
the code that needs it merges:

1. Apply it with the Supabase MCP (`apply_migration`).
2. In `supabase_migrations.schema_migrations`, set the new row's `version` and
   `name` to the file's, so production's history keeps matching the repo.

A new table is granted to the browser roles by default: turn on RLS, and revoke
what they don't need. To compare production's schema with the repo's, run
`scripts/schema-fingerprint.sql` on both.

**After a merge**, once Production has deployed:

1. `node scripts/verify-hosts.mjs`, and again with `--host https://storylib.io`.
2. On both hosts, `POST /api/mcp` with no token gives 401 and
   `/api/alerts?off=nope` gives 400.
3. Through the AudioLib connector, `get_library` counts are unchanged.

A preview has no Supabase secret, so `/api/mcp` and `/api/alerts` answer 500
there. That is expected.

## Running it locally

```bash
npm install
cp .env.example .env
npm run dev
```

The dev server runs the same `/api/*` handlers as production. Use a local
database (Docker must be running):

```bash
npm run db:start      # Postgres, auth and Studio (http://127.0.0.1:54323)
npm run db:reset      # apply every migration to a clean database, then seed it
npm run db:use-local  # point .env at it; your hosted .env is backed up
npm run db:stop
```

The seed is a test account and library; its sign-in details are printed.
`npm run db:capture` saves the current local library as the seed, `db:seed`
applies it again, and `db:clone-prod` makes one from the hosted project
(read-only there). Seed files are gitignored, as they are someone's real
library. Seeding refuses to touch production.

| Variable | Where | Notes |
|---|---|---|
| `VITE_SUPABASE_URL`, `VITE_SUPABASE_PUBLISHABLE_KEY` | `.env`, Vercel | go into the browser bundle |
| `SUPABASE_URL`, `SUPABASE_SECRET_KEY` | `.env`, Vercel | server only; the key bypasses RLS, and is Production-only in Vercel |
| `ANTHROPIC_API_KEY` | `.env`, Vercel | recommendations and imports |
| `GEMINI_API_KEY` | `.env`, Vercel | fallback when Anthropic credit runs out, and live AI tests |
| `GOOGLE_BOOKS_API_KEY` | Vercel | StoryLib's catalogue |
| `RESEND_API_KEY` | Vercel, Production | email alerts |

A variable changed in Vercel takes effect at the next deploy.

## Tests

| Command | Covers | Needs |
|---|---|---|
| `npm test` | Logic, with no network | nothing |
| `npm run test:components` | Single screens | nothing |
| `npm run test:e2e` | Every user flow in a real browser | dev server, local database |
| `npm run test:mobile` | Layout at 390px; `MOBILE_WIDTH=320` for 320px | the same |
| `npm run test:theme` | Colours in both themes | the same |
| `npm run test:integration` | Permissions, sign-up and the connector, on a real database | local database |

- Set `UI_TEST_BRAND=storylib` to run the browser suites as StoryLib.
- **In CI:** a PR runs all of them for both sites. Integration runs only when
  the database or connector files change, and every night. If Supabase fails to
  start with "Rate exceeded", `gh run rerun <run> --failed`.
- **Paid services are stubbed.** `USE_REAL_AI=1` on the browser suites, or
  `RUN_AI_TESTS=1 node --test test/ai-live.test.js`, uses the real ones, through
  Gemini.
- **They create and delete real accounts,** so they refuse to run against
  production (`scripts/production-refs.js`).
- `UI_TEST_CAPTURE=<dir>` saves each step's text and screenshot.
- `test/fixtures/storylib-parity.md` lists each StoryLib feature with the check
  that proves it; `test/parity.test.js` fails if a check goes missing.
- Snapshots: `UPDATE_SNAPSHOTS=1 node --test test/contract-snapshots.test.js
  test/mcp-ebook.test.js`, then read the diff.

## Services

- **Vercel:** project `library` (`prj_DFUTXaWVZznuDXqN0qK5g8zIXQVK`), team
  `team_vHiHvmTEuq6rCYoqBxB3Xgn5`. Domain settings are Em's to change.
- **Supabase:** project "Library" (`lschyxipktswvmicodij`). Site URL
  `https://audiolib.io`; redirect list `https://storylib.io/**` and
  `http://localhost:5173`. Its built-in mailer sends the same neutral sign-in
  emails for both sites.
- **Google sign-in:** a Google Cloud OAuth web client. Origins: both sites and
  `http://localhost:5173`. Redirect:
  `https://lschyxipktswvmicodij.supabase.co/auth/v1/callback`. Its id and secret
  are in Supabase, Authentication, Providers.
- **Email alerts:** `api/alerts-run.js`, daily at 15:00 UTC, through Resend.
  Replies go to `hello@storylib.io`, which only forwards; storylib.io's MX
  records at DreamHost serve it and must not be touched.
- **Catalogues:** Audible, Google Books and OverDrive (Libby). Audible's and
  OverDrive's are unofficial and could change. The plan name "US Minerva" is
  read as Audible's Plus catalogue, which is inferred.
- **Google Analytics tag** in `audiolib.html` and `storylib.html` also verifies
  both sites in Search Console. Don't remove it.
- **Search effort** (`app_settings.search_effort` in production) is `low`, for
  speed.

## How the connector works

`https://audiolib.io/api/mcp`, and StoryLib's, let Claude or another assistant
use one library. To connect: add the address as a custom connector, sign in,
choose a library. An assistant that can't sign in can send a token made in
Settings, which also has the steps.

- **It never calls a model.** The assistant has its own; the server stores and
  looks things up. `api/_lib/mcp-*.js` must never import `messages-core.js`.
- **It can only steer.** The server's instructions, the tool descriptions and
  each answer's `next_step` suggest what to do; nothing makes an assistant
  comply. That includes the age rule for children's libraries.
- **One connection, one library.** `api/_lib/mcp-scope.js` is the security
  boundary, because the server's key bypasses RLS:
  - every read and write is filtered by the connection's own library, so an id
    from elsewhere matches nothing
  - the library id is stamped on inserts last, after the fields are cleaned
  - only listed tables can be reached
  - ids are checked and values URL-encoded, as they come from a model. Don't
    copy `admin-core.js`, which does neither
- **One exception:** a connection can set the library card code, which the whole
  account shares.
- **Tokens** are stored only as SHA-256 hashes, which is enough for 256 random
  bits. Pasted ones are made in the browser so the server never sees them.
  `api/_lib/oauth-core.js` is the sign-in, and its header lists its rules.
  Changing the Supabase secret makes every assistant connect again.
- **Library text reaches a model,** so descriptions are cut short and personal
  notes are left out of the taste profile.
- **No transactions.** A bulk change can stop part-way; each is safe to repeat
  and answers with the resulting state.

## How imports work

`src/lib/importPipeline.js` tries the cheapest way first:

1. **Known exports** (Goodreads, StoryGraph, Audible, Libby) are read by plain
   code in `src/lib/csv.js`. No AI.
2. **An unknown layout:** a model sees the header and a few rows, and says which
   column is which. Plain code then reads every row.
3. **Broken rows** are sent to a model to repair.

Whenever a model was involved, the reader confirms a preview before anything is
saved. A model can be confidently wrong, and a wrong column spoils a whole
import.
