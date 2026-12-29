# To-do

Everything left, for both apps. Delete an item when it is done or dropped.

## Next

- [ ] **Correct the home page.** Both still promote a free trial
      (`landing.storeBody` in `src/kinds/*.strings.js`), which has been dropped.
      `landing.libbyBody` needs its claims about Libby checked: Libby now
      suggests books too. `landing.mcpOwnership` still says connecting takes a
      token; people now sign in.
- [ ] **Discovery redesign.** Discover becomes the front page: one great pick, why
      it suits you, and the cheapest way to get it. Next step: three to five
      readers try the prototype.
- [ ] **Measure discovery before it changes.** Search picks are recorded today
      (`recommendation_events`). Shelves, automatic picks and opening a book are
      not. Needs a migration.
- [ ] **Compare pick quality** at `low` and `medium` effort. Only speed was
      measured. Costs AI budget, so agree the number of runs with Em.

## Later

- [ ] **Phone app:** home-screen icon, full screen
- [ ] **Year in review**
- [ ] **Narrator pages,** and rating the narration separately
- [ ] **Import from a screenshot,** which a competitor offers
- [ ] **Browser extension** that syncs Audible, Libby and Goodreads
- [ ] **Audiobookshelf and Hardcover connections.** Hardcover could also supply
      series if Audible's stopped working.
- [ ] **Branded sign-in emails.** Ready in `supabase/templates/branching/`
      (`npm run build:auth-templates`). Supabase needs custom SMTP first, which
      also changes the sender for AudioLib.
- [ ] **Stronger connector limits:** move the library check into a database
      function, which would also make bulk changes all-or-nothing.

## Tidy up

- [ ] **Two old tables** in production, `audiobook_library` and
      `audiobook_library_backup_20260612`. Check nothing uses them and everything
      was carried over, then ask Em.
- [ ] **Integration check:** also run it when `api/_lib/oauth-core.js` or
      `api/_lib/alerts-core.js` changes (`.github/workflows/nightly.yml`).

## Not yet seen working for real

Tested, but watch the first time:

- Connecting from the Claude app by signing in
- A new-book email, and a wait-dropped email
- Two real library cards
- The off link, the daily run by itself, and a StoryLib alert
