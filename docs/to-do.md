# To-do

**The only list of unfinished work**, for AudioLib and StoryLib. When something
is finished or dropped, delete it.

## Next: finding, measured and redesigned
- [ ] Discovery measurement (P0-8): record which suggestions are shown, added,
      turned down or opened, and where in the app. First, so there is a
      "before" to compare with. Needs a migration.
- [ ] Pick quality test (P0-9): low against medium search effort. Spends AI
      budget, so agree the number of runs with Em first.
- [ ] Three to five readers try the prototype.
- [ ] The redesigned screens.

## Features set aside for later
- [ ] Installable phone app: home-screen icon, full-screen view
- [ ] Year in review
- [ ] Narrator pages, and rating the narration separately
- [ ] Browser extension that syncs Audible, Libby and Goodreads
- [ ] Audiobookshelf and Hardcover connectors

## Cleanup
- [ ] Two tables from the old app are still in production, `audiobook_library`
      and `audiobook_library_backup_20260612`. Check that nothing uses them and
      that everything was carried over, then ask Em before dropping them.
- [ ] The Integration check runs on a PR only when certain files change. Add
      `api/_lib/oauth-core.js` and `api/_lib/alerts-core.js`, which it tests.

## Live, but not yet seen working for real
Tests cover each of these.
- Connecting from the Claude app by signing in
- A new-book email
- An email about a hold's wait dropping
- Two real library cards
