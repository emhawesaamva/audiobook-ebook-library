# StoryLib handoff runbook

How the StoryLib work (ebooks, storylib.io) is being run, so a new session
can pick it up without the conversation that produced it. **What** is left
and who owns it is in `to-do.md` section 0; **why** is in
`PLAN-ebooks-addition.md`; parity and Definition of Done status are in
`docs/parity-checklist.md`. Last updated 2026-12-14.

## Where things stand

| Release | PR | State |
|---|---|---|
| R0–R5 | #51, #64, #67, #63 | in production |
| R6 app | #69 | in production |
| R7 MCP | #70 | in production |
| R8 hosts (storylib.io) | #71 | CI; merge when green |
| Em's decisions (RA-1, Kindle guide, this file, to-do) | #74 | draft, stacked on #71 |
| R9-01 launch (remove noindex) | #73 | draft, stacked on #71; **Em decides when** |
| R9-02 drop `profiles.kind` default | #72 | draft, stacked on #71; **not before 2026-12-28** |

Stacked PRs: after #71 merges, retarget each to `master`
(`gh pr edit <n> --base master`), merge `origin/master` into the branch, and
push.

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
   (`gh api "repos/emhawesaamva/audiobook-library/deployments?environment=Production&per_page=1"`).
2. `node scripts/verify-hosts.mjs` (audiolib.io: P-01, P-94, P-95, host files,
   route baseline) and, once R8 is live, `node scripts/verify-hosts.mjs --host https://storylib.io`.
3. Open Em's public share page signed out: books render, no page errors.
4. `POST /api/mcp` with no token → 401 with `WWW-Authenticate: Bearer realm="audiolib.io"`
   (`storylib.io` on that host).
5. Through the AudioLib MCP connector, `get_library` counts are unchanged.

## R8 merge steps

1. Merge #71.
2. Vercel project `library` (`prj_DFUTXaWVZznuDXqN0qK5g8zIXQVK`, team
   `team_vHiHvmTEuq6rCYoqBxB3Xgn5`): `storylib.io` is currently attached to the
   git branch `storylib/r8-hosts` for pre-merge testing. Clear its git branch
   so it serves production. `www.storylib.io` already 308-redirects to it.
3. Smoke-check both hosts as above. `/api/mcp` on a preview or branch domain
   returns 500 ("not configured") because the service key is Production-only;
   that is expected and is not a bug.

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
  (record it in `to-do.md` section 0).
