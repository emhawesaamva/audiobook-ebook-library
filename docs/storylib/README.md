# StoryLib documentation

StoryLib (storylib.io) is the ebook edition of AudioLib, built on the same
codebase and database. Everything written about it lives in this folder.

**Start here:** `HANDOFF-storylib.md` — where things stand, how releases are
merged and checked, and the rules for working on it. What is left to do is in
`docs/to-do.md` ("Open work" at the top is the only list of unfinished work).

| File | What it is |
|---|---|
| `HANDOFF-storylib.md` | Runbook: current state, merging, smoke checks, environment, auth email notes |
| `PLAN-ebooks-addition.md` | The spec: decisions (D-xx), the parity matrix (P-xx), releases R0–R9, owner tasks (F-xx), Definition of Done |
| `parity-checklist.md` | One row per parity item with its automated check, plus the Definition of Done status table (`test/parity.test.js` reads it) |
| `plan-review-2026-12.md` | Independent review of the plan; every finding was applied |
| `ebook-sources-spike.md` | R4 research into ebook catalogues (Google Books, Open Library, Audible series, OverDrive) |
| `ebook-sources-sample.csv` | The 50-title sample the research used (`scripts/spike/`) |

Related, outside this folder: `docs/baselines/audiolib-routes.json` (AudioLib's
route baseline for `scripts/verify-hosts.mjs`), `docs/TESTING.md` (all test
suites, including the AudioLib invariance check) and `supabase/templates/`
(auth email templates, see the handoff).
