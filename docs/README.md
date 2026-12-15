# Documentation

Everything written about AudioLib.io and StoryLib.io, other than the project
README at the repo root.

| File | What it is |
|---|---|
| `to-do.md` | The only list of unfinished work ("Open work", at the top), then history and the decision log |
| `storylib/` | Everything about StoryLib, the ebook edition: spec, runbook, parity checklist, research. Start with `storylib/README.md` |
| `TESTING.md` | Every test suite and how to run it, including the AudioLib invariance check |
| `DESIGN-mcp-server.md` | Design of the MCP server that connects Claude to a library |
| `DESIGN-ai-assisted-imports.md` | Design of the import pipeline (AI column mapping, repair, paste import) |
| `SETUP-GOOGLE-OAUTH.md` | One-time Google sign-in setup |
| `APP_URL.md` | The production URL (read by `scripts/quick-deploy.mjs`) |
| `baselines/` | Recorded baselines checks compare against (`audiolib-routes.json` for `scripts/verify-hosts.mjs`) |

Next to code, not here: `scripts/spike/README.md` (the research scripts) and
`supabase/templates/` (auth email templates).
