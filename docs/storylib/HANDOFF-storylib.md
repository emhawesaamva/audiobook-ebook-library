# StoryLib handoff runbook

How the StoryLib work (ebooks, storylib.io) is being run, so a new session
can pick it up without the conversation that produced it. **What** is left
and who owns it is in `docs/to-do.md` ("Open work", the only list); **why** is in
`docs/storylib/PLAN-ebooks-addition.md`; parity and Definition of Done status are in
`docs/storylib/parity-checklist.md`. Last updated 2026-12-14.

## Where things stand

| Release | PR | State |
|---|---|---|
| R0–R5 | #51, #64, #67, #63 | in production |
| R6 app | #69 | in production |
| R7 MCP | #70 | in production |
| R8 hosts (storylib.io) | #71 | in production; storylib.io serves production (2026-12-14) |
| Em's decisions (RA-1, Kindle guide, this file, to-do) | #74 | in production |
| F-06 branching auth email templates | #75 | merged; **not applied** (Em skipped, see below) |
| F-07 fresh Google sign-in on storylib.io | — | passed 2026-12-14 |
| R9-01 launch (remove noindex) | #73 | in release PR (Em: launch now, 2026-12-15) |
| R9-02 drop `profiles.kind` default | #72 | in release PR (Em: no need to wait); migration applied after deploy |
| Backlog: AI proxy requires sign-in | #76 | in release PR |
| Backlog: tool count copy, drop `identifyBook`, page Admin counts | #77 | in release PR; may need `ebooks-baseline` moved |
| Backlog: split React/Supabase chunks | #78 | in release PR |

The release PR `release/storylib-launch` merges all of these (and #79) so
they share one CI run; merging it marks each source PR merged.

## Merging

- `master` is protected: required checks are unit, e2e, mobile, AudioLib
  invariance, and the StoryLib e2e and mobile jobs; branches must be up to
  date. Only one PR can merge per CI cycle.
- The **AudioLib invariance** job takes 60–90 minutes (cap 90). A cancelled
  run at the cap is a timeout, not a difference — read the "Compare against
  the baseline" step before assuming a regression.
- Release PRs merge with `gh pr merge <n> --merge`; small docs PRs squash.
- Em has delegated merges and production migrations to the agent.

## After each merge: production smoke check (plan E.0)

1. Wait for the Production deployment of the new `master` SHA
   (`gh api "repos/emhawesaamva/audiobook-ebook-library/deployments?environment=Production&per_page=1"`).
2. `node scripts/verify-hosts.mjs` (audiolib.io: P-01, P-94, P-95, host files,
   route baseline) and, once R8 is live, `node scripts/verify-hosts.mjs --host https://storylib.io`.
3. Open Em's public share page signed out: books render, no page errors.
4. `POST /api/mcp` with no token → 401 with `WWW-Authenticate: Bearer realm="audiolib.io"`
   (`storylib.io` on that host).
5. Through the AudioLib MCP connector, `get_library` counts are unchanged.

`/api/mcp` on a preview or branch domain returns 500 ("not configured")
because the service key is Production-only; that is expected and is not a bug.
Vercel project `library` is `prj_DFUTXaWVZznuDXqN0qK5g8zIXQVK`, team
`team_vHiHvmTEuq6rCYoqBxB3Xgn5`. The Vercel MCP can't edit a domain's git
branch and the Vercel CLI isn't logged in, so domain edits are Em's (dashboard).

## Auth email templates (D-14, F-06)

- Sources: `supabase/templates/audiolib/` (the R0-08 export of the hosted
  templates — never edit by hand), `supabase/templates/storylib/` (StoryLib
  copy). `npm run build:auth-templates` writes `supabase/templates/branching/`
  = `{{ if eq .Data.signup_brand "storylib" }}StoryLib{{ else }}AudioLib export{{ end }}`.
  `test/auth-templates.test.js` checks they are current and that the else
  branch is the export byte for byte.
- `npm run verify:auth-templates -- <empty dir>` sends all five emails per brand
  through a throwaway local Supabase stack on ports 544xx (the normal stack
  keeps running) and compares each received body with its source. Passed
  10/10 on 2026-12-14. Caveats it handles: the mail transport adds CRLF line
  ends and a final CRLF to every email; the local stack sends Supabase's
  built-in templates for its first few seconds, so it warms up first.
- **Not applied (Em, 2026-12-14).** The hosted project uses Supabase's
  built-in mailer (sender "Supabase Auth"). Supabase now locks templates unless
  custom SMTP is set up; the custom templates saved earlier still send (a June
  2026 sign-up email carried them). Em chose the D-14 fallback: both apps send
  the existing brand-neutral emails. Custom SMTP would also change AudioLib's
  sender and footer, so it needs Em's decision first.
- If custom SMTP is set up later: in Supabase → Authentication → Emails, for
  Confirm signup, Invite user, Magic link, Change email address and Reset
  password, first check the body still equals the `audiolib/` file, then
  replace it with the matching `branching/` file. Subjects stay as they are.

## Environment

- DNS for storylib.io is at DreamHost (registrar eNom). Apex A record points at
  Vercel; `www` is a CNAME to `cname.vercel-dns.com.`; the MX records serve the
  hello@storylib.io forward and must not be touched.
- Supabase project "Library" (ref `lschyxipktswvmicodij`). Site URL stays
  audiolib.io; `https://storylib.io/**` is on the redirect list.
- Local development uses the local Supabase stack (`npx supabase start`,
  `npm run db:use-local`). The dev server must run from the worktree being
  tested: `npx vite --port 5173 --strictPort`.
- Tests: `npm test` (every `test/*.test.js`), `npx vitest run` (components),
  `npm run test:integration`, `npm run test:e2e` (`UI_TEST_BRAND=storylib` for
  StoryLib), `npm run test:mobile`, `npm run test:invariance`. See
  `docs/TESTING.md`.

## Rules for the agent

- AudioLib must not change except where Em decides (INV-1); invariance and
  `verify-hosts.mjs` prove it. RA-1 (#74) is one such decision.
- Never print, log or commit secrets (the Google Books key lives only in Vercel
  as `GOOGLE_BOOKS_API_KEY`). Never commit `.env`.
- Don't change Em's library data without asking. Admin override only where the
  plan sanctions it.
- Keep Em's personal details out of requests to outside services.
- Ask Em one question at a time; otherwise keep working and defer what needs Em
  (record it in `docs/to-do.md`, "Open work").
