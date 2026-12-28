// AudioLib's user-visible sentences, by key: every one that names the format,
// the store, the brand or listening (plan R2-02). Whole sentences, never
// fragments, so another kind can reword them freely. {name} is a placeholder;
// <strong>…</strong> and other tags are rendered by tRich. This file is the
// reference key set: every other kind's strings file must have exactly these
// keys (TEST-03).
export default {
  // ---- statuses (bookUtils STATUS_LABEL / STATUS_SHORT) ----
  "status.read": "Listened",
  "status.reading": "Listening",
  "status.wanttoread": "Want to Listen",
  "status.recommended": "Recommended",
  "status.dnf": "DNF",
  "statusShort.read": "DONE",
  "statusShort.reading": "NOW",
  "statusShort.wanttoread": "WANT",
  "statusShort.recommended": "REC",
  "statusShort.dnf": "DNF",

  // ---- genre groups (bookUtils GENRE_GROUPS) ----
  "genreGroup.young": "Young Listeners",

  // ---- holds and Libby ----
  "holds.borrowedTitle": "Clear the hold and start listening to it now",
  "holdModal.addedAs": " It’ll be added to your library as <strong>Want to Listen</strong>.",
  "libby.absent": "Audible only",

  // ---- admin ----
  "admin.affiliateHelp": "When set, all Audible links on the site will include your tag for commission tracking. Amazon's required disclosure will be shown to users automatically.",

  // ---- MCP tokens ----
  "mcpTokens.intro": "Add <code>{url}</code> as a connector in Claude, or another AI or LLM, and sign in to let it work with your own library. Track books and get recommendations from your own taste. Ask it “what should I listen to next?” and it answers from what you've actually loved. Each connection reaches <strong>only one library</strong>, never your others, and you can revoke it any time.",

  // ---- onboarding wizard ----
  "wizard.namePlaceholder": "e.g. Sam's Audiobooks",
  "wizard.importIntro": "Bring your books over from Audible, Goodreads, StoryGraph, or Libby — any other book CSV works too, and you can skip for now and let the AI librarian add a couple of popular titles to get you started.",
  "import.enrichLabel": "Enrich imports with covers, narrators & durations (slower)",

  // ---- sign in ----
  "login.tagline": "An audiobook bookshelf and recommendation librarian",
  "login.subtitle": "Track, rate, and discover audiobooks.",

  // ---- store links ----
  "links.storeButton": "AUDIBLE ↗",
  "links.storeMenu": "Audible",

  // ---- recommend ----
  "recommend.polarizingTitle": "Listeners either love this or hate it — the rating spread is unusually wide",
  "recommend.addWant": "Want to Listen",

  // ---- series ----
  "series.notFound": "Series not found on Audible",
  "series.addAllWant": "Add all as Want to Listen",

  // ---- store promo ----
  "promo.title": "This book is on Audible",
  "promo.body": "<title>“{title}”</title> is available on Audible — new members can grab their first audiobook free with a trial.",
  "promo.cta": "Want to grab it free?",
  "promo.subscriber": "Already a subscriber",

  // ---- import guides ----
  // One step per line.
  "guides.store.steps": "Install the free <strong>Audible Library Extractor</strong> extension for Chrome or Edge.\nLog in to audible.com and navigate to your library.\nClick the <strong>Audible Library Extractor</strong> button below the search input.\nChoose what to extract, then click the blue button to start.\nWhen finished, open the gallery menu (top right) → <strong>Extension tools → Export CSV → Raw data</strong>.\nReturn here, click Import, and select that file.",
  "guides.libby.format": "Choose <strong>Data</strong> to download a JSON file — it's the only export that says which loans were audiobooks.",
  "guides.libby.note": "Only audiobook loans are imported from the Data (JSON) export. Libby's spreadsheet doesn't say which loans were audiobooks, so loans of other formats come in too — untick them in the preview.",

  // ---- stats ----
  "stats.titleYour": "Your year in audiobooks",
  "stats.titleMy": "My year in audiobooks",
  "stats.effortGoal": "{year} listening goal",
  "stats.effortInYear": "Listened in {year}",
  "stats.topSecondaryCreators": "Top narrators",
  "stats.longest": "Longest listen: <strong>{title}</strong> ({length})",
  "stats.rereads": "Re-listens: <strong>{n}</strong>",
  "stats.noLengths": "Add durations to books (autofill does this) to unlock listening-time stats.",
  "stats.crowdLocked": "Open <strong>Settings → Refresh metadata</strong> to pull public Audible ratings for your library. Once loaded, you'll see how your taste stacks up against the crowd, your hidden gems, and your most contrarian takes.",

  // ---- settings ----
  "settings.storeSubscriber": "I'm an Audible subscriber",
  "settings.storeSubscriberHelp": "Used in “best way to get it”, to say when a book comes with your membership.",
  "settings.importHelp": "Accepts Audible Library Extractor (CSV or JSON), Goodreads, StoryGraph, or Libby exports — format is detected automatically. Any other book CSV is mapped with AI (you'll confirm before it imports). Re-import a fresh export any time to <strong>update</strong> your library — new books are added and changes (finished, rated, in progress) are picked up, with a preview of what's new and changed before anything is applied.",
  "settings.refreshHelp": "Searches Audible for every book in <strong>{name}</strong> and fills in any missing covers, narrators, durations, publication years, and public crowd ratings. Existing values are never overwritten. Takes about {minutes} min for this library.",
  "settings.triageIntro": "{n} books imported. Of the ones you haven't listened to yet, the crowd loves these most:",

  // ---- up next ----
  "upNext.startAria": "Start listening to {title}",
  "upNext.startTitle": "Start listening",
  "upNext.dualTitle": "Listening",
  "upNext.nowTitle": "Now Listening",
  "upNext.nowCount": "{n} listening",
  "upNext.finishAria": "Mark {title} as listened",
  "upNext.finishTitle": "Finished",

  // ---- book form ----
  "form.searchStore": "Search Audible",
  "form.seriesSelected": "{checked} of {total} volumes selected — added as a series, all marked Want to Listen.",

  // ---- shared page ----
  "book.narratedBy": "Narrated by {name}",

  // ---- library ----
  "library.countReading": "<n>{n}</n> listening",
  "library.searchPlaceholder": "Search title, author, narrator…",
  "empty.library": "Your library is empty — hit <strong>+ Add</strong> to get started.",
  "empty.search": "No results for “{search}” — try a different search.",
  "empty.recommended": "Recommended books appear here — the librarian adds fresh picks automatically, and the Recommend tab finds more on demand.",
  "empty.loved": "Books you mark with a ❤ after finishing them appear here — your all-time favorites shelf.",
  "empty.read": "Books you've finished appear here. Set a book's status to Read (and give it a rating) to build your history.",
  "empty.reading": "Whatever you're listening to right now appears here — set a book to Reading, or press play on your Up Next queue.",
  "empty.want": "Your listening wishlist appears here — mark books as Want to Listen, or add picks from the Recommend tab.",
  "empty.dnf": "Books you set aside without finishing appear here, along with how far you got and why.",
  "empty.crowd": "No books in your library have crowd ratings of {threshold}★ or higher yet. Books added via the search autofill include public ratings automatically — or run the metadata refresh script to backfill your existing library.",
  "empty.filtered": "No books match the genre or rating filters — try widening them.",
  "mcpPromo.bodyShort": "Connect your own AI assistant and ask it what to listen to next — it answers from the books you've actually loved.",
  "mcpPromo.body": "Connect your own AI assistant and ask it what to listen to next — it answers from the books you've actually loved, and can add them for you.",

  // ---- landing page ----
  "landing.feature.mcp.title": "Connect your own AI",
  "landing.feature.mcp.body": "Point Claude — or any MCP client — at your library and just ask. It reads what you've loved, checks Audible and Libby before it suggests anything, and updates your shelf as you talk. Your assistant, your subscription, your data.",
  "landing.feature.recommend.title": "AI recommendations that get you",
  "landing.feature.recommend.body": "Tell our Claude-powered librarian what you're in the mood for, or let it surface picks based on the books and authors you've loved. Every suggestion comes with the cover, narrator, and why it fits.",
  "landing.feature.track.title": "Track every listen",
  "landing.feature.track.body": "Statuses for Reading, Finished, Want to Listen, and DNF. Rate with half-stars, mark all-time favorites, and keep full series together automatically.",
  "landing.feature.autofill.title": "Covers & details, auto-filled",
  "landing.feature.autofill.body": "Add a title and we pull the cover art, narrator, runtime, series order, and crowd rating from Audible — no typing required.",
  "landing.feature.stats.title": "Your year in audiobooks",
  "landing.feature.stats.body": "Hours listened, top authors and narrators, rating breakdowns, hidden gems, and how your taste compares to the crowd. Set yearly goals and watch them fill.",
  "landing.feature.share.title": "Share your shelf",
  "landing.feature.share.body": "Publish a beautiful read-only version of any library with one link. Friends can browse your ratings and add picks straight to their own shelf.",
  "landing.feature.profiles.title": "A library for everyone",
  "landing.feature.profiles.body": "Separate profiles for each listener — kids, teens, adults — each with its own shelf, goals, and age-appropriate recommendations.",
  "landing.step.import.title": "Import or add your books",
  "landing.step.import.body": "Bring your history over from Audible, Goodreads, or Libby, paste in any list of titles and let AI sort it out, or just start typing.",
  "landing.step.organize.title": "Rate and organize",
  "landing.step.organize.body": "Mark what you've finished, star your favorites, and queue up what's next.",
  "landing.step.discover.title": "Discover your next listen",
  "landing.step.discover.body": "Get AI picks tuned to your taste, with live library availability through Libby.",
  "landing.heroTitle": "Your audiobook library, finally organized.",
  "landing.heroBody": "{brand} is the smart way to track every audiobook you've listened to, rate your favorites, and get personal recommendations from an AI librarian that knows your taste — then listen your way: borrow it free from your library with Libby, or buy it on Audible.",
  "landing.heroMcp": "Or skip the app entirely and <strong>connect Claude straight to your shelf</strong> — then just ask what to listen to next.",
  "landing.importSourceStore": "Audible",
  "landing.waysTitle": "Borrow it free, or buy it",
  "landing.waysBody": "Every book on your shelf links straight to <strong>both</strong> Libby and Audible — so you choose how to listen: borrow it free from your local library, or own a copy.",
  "landing.libbyBody": "Connect your library card and {brand} checks Libby for live availability and wait times on your recommended books — so you can see what's free to borrow right now, and jump to any title in one click. Libby is great for borrowing, but it doesn't suggest titles based on your taste. {brand} adds that, turning your picks into a ready-to-borrow list.",
  "landing.storeTitle": "Listen on Audible",
  "landing.storeBody": "Jump to any title on Audible in one click — new members can grab their first audiobook free with a trial. Your whole shelf is there waiting, right alongside Audible's own picks.",
  "landing.mcpIntro": "Most apps bolt a chatbot onto the side. {brand} does the opposite: it opens your shelf to the AI you already use. Connect it once and Claude — or any assistant that speaks <mcp>MCP</mcp> — can read your taste and act on it. No copying titles back and forth. No starting over every conversation.",
  "landing.mcpLovedBody": "Ask “what should I listen to next?” and the answer comes from your actual shelf — the authors you rate five stars, the narrators you come back to, the one you gave up on at 30% and why. Not a generic bestseller list.",
  "landing.mcpChecksBody": "Every pick gets verified against the real Audible catalogue, then checked against your library on Libby — so you get the narrator, the runtime, the wait time, and a link to borrow it. Say you placed a hold and it starts the countdown for you.",
  "landing.mcpOwnership": "<strong>Your AI, your subscription, your data.</strong> {brand} doesn't run the model or charge you for it — the assistant you already pay for does the thinking, and we just hand it the shelf. Connecting takes one token from Settings, it reaches one library and nothing else, and you can revoke it in a click.",
  "landing.featuresTitle": "Everything a listener needs on one shelf",
  "landing.ctaTitle": "Start building your audiobook library today.",
  "landing.footerTagline": "The smart audiobook library.",

  // ---- import messages ----
  "import.otherFormatsSkipped": "{n} non-audiobook entries skipped",
  "import.audibleNoBooks": "No books found in Audible export — make sure this is an Audible Library Extractor JSON file",
  "import.audibleNotCsv": "Not an Audible Library Extractor CSV: missing Title column",

  // ---- shared page (D-16) ----
  "share.needLibrary": "<a>Create an AudioLib library</a> to add books.",
};
