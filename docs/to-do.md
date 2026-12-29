# To-do

Everything left, for both apps. Delete an item when it is done or dropped.

## Next

- [ ] **Discovery redesign.** Discover becomes the front page: one great pick, why
      it suits you, and the best way we found to get it. The home page headline
      and link previews already say so. Next step: Em checks real picks on their
      own library, one favorite and one new find. Costs AI budget, so agree the
      number of runs with Em.
- [ ] **Design what's missing,** for Em to approve. First Discover for a reader
      with no library card.
- [ ] **Build the pick card** on today's Recommend tab and Holds: the reason, and
      the best way to get it.
- [ ] **Record what readers do,** built with the pick card. Search picks are
      recorded today (`recommendation_events`). Shelves, automatic picks, opening
      a book and the tap through to Libby or Audible are not. Needs a migration.
- [ ] **Compare pick quality** at `low` and `medium` effort. Only speed was
      measured. Costs AI budget, so agree the number of runs with Em.

## Later

- [ ] **Email links add the book as a want.** Clicking a link in an email could
      put that book on the reader's shelf as a want. Mail scanners follow links
      too, so the click should open a page that adds it, not add it by itself.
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
