// App shell: top bar (libraries, search, view toggle, theme, settings),
// tabs (Library / Stats / Recommend / Admin), and all data orchestration.
import { useState, useMemo, useEffect, useCallback, useRef, lazy, Suspense, Fragment } from "react";
import * as dbModule from "./lib/db.js";
import { fetchRecommendations, autoRecommendQuery, PROMPT_VERSION, DEFAULT_MODEL, AUTO_MAX_TOKENS, AUTO_EFFORT } from "./lib/ai.js";
import { verifyPicks, startAtBookOne, makeExcluder } from "./lib/recommend.js";
import { searchBooks as metaSearch, seriesVolumes, resultToBook, libbyAcrossCards } from "./lib/metadata.js";
import { cardsFromPrefs, prefsForCards, cardForBook, cardLabel } from "./lib/libbyCards.js";
import { getStatus, calcSeriesRating, flattenBooks, sameTitle, hasHold, today, withStatusEffects, libraryCounts, statusLabels } from "./lib/bookUtils.js";
import { booksNeedingLibbyCheck, toLibbyState } from "./lib/libbyStatus.js";
import { BookCardGrid, BookCoverTile, BookListRow } from "./components/BookCard.jsx";
import BookForm from "./components/BookForm.jsx";
import SeriesModal from "./components/SeriesModal.jsx";
import Recommend from "./components/Recommend.jsx";
import Stats from "./components/Stats.jsx";
import Holds from "./components/Holds.jsx";
import HoldModal from "./components/HoldModal.jsx";
// Opened rarely, and they carry the import pipeline: loaded on first use so the
// library view starts from a smaller file (backlog: bundle size).
const Settings = lazy(() => import("./components/Settings.jsx"));
const Admin = lazy(() => import("./components/Admin.jsx"));
import UpNext from "./components/UpNext.jsx";
import AudiblePromo from "./components/AudiblePromo.jsx";
import { COMMISSIONS } from "./lib/commission.js";
import { BookBestWay } from "./components/BestWay.jsx";
const OnboardingWizard = lazy(() => import("./components/OnboardingWizard.jsx"));
import ContactModal from "./components/ContactModal.jsx";
import { useBrand } from "./kinds/BrandContext.jsx";
import SiblingLink from "./components/SiblingLink.jsx";
import { recommendationFields, pageTitle } from "./brand/index.js";
import { crowdRating, sortGroupLabel, compareEntries } from "./lib/sorting.js";
import { fieldWithRole } from "./kinds/fields.js";
import { Toast, Spinner, btnPrimary, btnSecondary, inputCls, selectCls, selectArrowStyle, labelCls } from "./components/shared.jsx";
import { Sun, Moon, Settings as SettingsIcon, HelpCircle, Plus, Grid3x3, LayoutGrid, List, LibraryBig, ALargeSmall, TrendingUp, Share2, Copy, Check, X, Sparkles } from "lucide-react";
import { useKind } from "./kinds/KindContext.jsx";

// Toolbar icon button whose label slides out on hover, widening the button
// (neighbors shift naturally in the flex row) — replaces title tooltips.
function ToolbarButton({ icon, label, onClick }) {
  return (
    <button
      onClick={onClick}
      aria-label={label}
      className="group flex cursor-pointer items-center rounded-lg p-2 text-zinc-500 transition-colors hover:bg-zinc-100 hover:text-zinc-700 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-200"
    >
      {icon}
      <span className="max-w-0 overflow-hidden whitespace-nowrap text-sm font-medium transition-[max-width,margin] duration-300 ease-out sm:[@media(hover:hover)]:group-hover:ml-1.5 sm:[@media(hover:hover)]:group-hover:max-w-[8rem]">
        {label}
      </span>
    </button>
  );
}

function CreateFirstLibrary({ onCreate }) {
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  return (
    <div className="flex min-h-[60vh] items-center justify-center">
      <div className="w-full max-w-sm rounded-xl border border-zinc-300/90 bg-white p-6 text-center shadow-sm dark:border-zinc-800 dark:bg-zinc-900">
        <LibraryBig className="mx-auto mb-2 h-9 w-9 text-accent-500" />
        <h2 className="text-lg font-semibold">Create your first library</h2>
        <p className="mb-4 mt-1 text-sm text-zinc-600 dark:text-zinc-400">
          Libraries keep collections separate — one per person, or per genre, or however you like.
        </p>
        <input
          autoFocus value={name} onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && name.trim() && onCreate(name.trim(), setBusy)}
          placeholder="e.g. My Library" className={inputCls}
        />
        <button
          onClick={() => name.trim() && onCreate(name.trim(), setBusy)}
          disabled={!name.trim() || busy}
          className={`${btnPrimary} mt-3 w-full`}
        >
          {busy ? <Spinner /> : "Create library"}
        </button>
      </div>
    </div>
  );
}

// Shown when the initial load fails — deliberately distinct from the
// empty-library onboarding, which claims the account has nothing in it.
export function LoadFailed({ message, onRetry }) {
  return (
    <div className="flex min-h-screen items-center justify-center p-6">
      <div className="w-full max-w-sm rounded-xl border border-zinc-300/90 bg-white p-6 text-center shadow-sm dark:border-zinc-800 dark:bg-zinc-900">
        <h2 className="text-lg font-semibold">Couldn't load your libraries</h2>
        <p className="mb-4 mt-1 text-sm text-zinc-600 dark:text-zinc-400">
          Your books are safe — this visit just couldn't reach them. {message}
        </p>
        <button onClick={onRetry} className={`${btnPrimary} w-full`}>Try again</button>
      </div>
    </div>
  );
}

// Candidates the auto-recommender asks for, to save one: enough that a few can
// fail the catalogue check or turn out to be owned.
const AUTO_CANDIDATES = 5;

const FILTERS = [
  // "status": the kind's status name (Listening / Reading), filled in at render.
  ["all", "All"], ["reading", "status"], ["read", "status"], ["loved", "Loved"],
  ["recommended", "Recommended"], ["want", "Want"], ["dnf", "DNF"],
  ["crowd", null], // "Crowd 4.5+": the kind's crowd filter threshold, filled in at render
];

// The rating filter's "Not rated" choice: finished books with no stars yet.
const NOT_RATED = -1;

const SORTS = [
  ["status", "Status"], ["rating", "Rating"], ["crowd", "Crowd rating"],
  ["recent", "Recently added"], ["title", "Title A–Z"], ["author", "Author A–Z"],
  ["duration", "Length"],
];

function GroupHeading({ label, grid = false }) {
  return (
    <div
      className={`${grid ? "col-span-full mb-1.5 mt-5 px-0.5 first:mt-0" : "border-b border-zinc-100 bg-zinc-50/70 px-3 py-1.5 dark:border-zinc-800/60 dark:bg-zinc-900/40"} text-[11px] font-bold uppercase tracking-wider text-zinc-400 dark:text-zinc-500`}
    >
      {label}
    </div>
  );
}

export default function App({ session, onSignOut }) {
  const brand = useBrand();
  const { t, tRich, config, icons: { brand: BrandIcon } } = useKind();
  // Book writes clean to this kind's columns (StoryLib keeps page_count).
  const db = useMemo(() => ({ ...dbModule, ...dbModule.booksFor(config) }), [config]);
  const secondary = fieldWithRole(config, "secondaryCreator");
  const uid = session.user.id;

  const [account, setAccount] = useState(null);
  const [appSettings, setAppSettings] = useState({});
  const [profiles, setProfiles] = useState(null); // null = loading
  const [loadError, setLoadError] = useState(null);
  const [reloadKey, setReloadKey] = useState(0);
  const [activeId, setActiveId] = useState(null);
  const [books, setBooks] = useState([]);
  const [booksReady, setBooksReady] = useState(false);
  const [goals, setGoals] = useState([]);

  const [tab, setTab] = useState("library");
  const [view, setView] = useState(localStorage.getItem("lib_view") ?? "cards");
  const [filter, setFilter] = useState("all");
  const [genre, setGenre] = useState("all");
  const [search, setSearch] = useState("");
  const [minRating, setMinRating] = useState(0);
  const [sortBy, setSortBy] = useState("status");

  const [form, setForm] = useState(null);          // {book} | null
  const [hold, setHold] = useState(null);          // {book, editing} | null
  const [seriesOpen, setSeriesOpen] = useState(null); // series id | null
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [contactOpen, setContactOpen] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);
  const [shareCopied, setShareCopied] = useState(false);
  const [onboarding, setOnboarding] = useState(false); // welcome framing in settings after creating a library
  const [addingProfile, setAddingProfile] = useState(false);
  const [newProfileName, setNewProfileName] = useState("");
  const [theme, setTheme] = useState(localStorage.getItem("lib_theme") ?? "light");
  const [size, setSize] = useState(localStorage.getItem("lib_size") ?? "large");
  const [prefs, setPrefs] = useState({}); // user_settings.settings jsonb (view, libby_key, size, …)

  // Only the changed keys are sent: the rest of `prefs` may be out of date.
  const savePrefs = (patch) => {
    setPrefs((p) => ({ ...p, ...patch }));
    db.mergeUserSettings(uid, patch).catch(() => {});
  };

  // The reader's library cards, first card first (src/lib/libbyCards.js).
  const cards = useMemo(() => cardsFromPrefs(prefs), [prefs.libby_cards, prefs.libby_key, prefs.hold_limit]);
  // Saving the list also stamps when the set of libraries changed:
  // availability cached before then asked a different set, so it is looked up
  // again.
  // Only when the libraries themselves change: a new name or hold limit asks
  // nothing different of them.
  const saveCards = (list) => {
    const next = prefsForCards(list);
    const same = next.libby_cards.map((c) => c.key).join(",") === cards.map((c) => c.key).join(",");
    savePrefs(same ? next : { ...next, libby_cards_changed_at: new Date().toISOString() });
  };

  // What the reader has said they subscribe to, for "best way to get it".
  // The two flags are each brand's own "I'm a subscriber" setting; both live
  // in the one account, so either site can read the other's.
  const subs = useMemo(() => ({
    audible: !!prefs.audible_subscriber,
    kindleUnlimited: !!prefs.kindle_unlimited_subscriber,
    creditCost: Number(prefs.credit_cost) > 0 ? Number(prefs.credit_cost) : null,
  }), [prefs.audible_subscriber, prefs.kindle_unlimited_subscriber, prefs.credit_cost]);

  // Audible upsell after adding/wanting a book. Hidden for self-identified
  // subscribers (Settings toggle or the modal's "Already a subscriber"), and
  // throttled to at most once per calendar day per device.
  const [audiblePromo, setAudiblePromo] = useState(null); // book | null
  const maybePromoteAudible = (book) => {
    if (!COMMISSIONS || !book || prefs[config.prefs.storeSubscriber]) return;
    // The offer is for a book they don't have yet. One added as finished,
    // abandoned or in progress is one they have already got hold of.
    if (["read", "reading", "dnf"].includes(book.status)) return;
    if (localStorage.getItem(config.prefs.storePromoDay) === today()) return;
    localStorage.setItem(config.prefs.storePromoDay, today());
    setAudiblePromo(book);
  };
  const [toast, setToastRaw] = useState(null);
  const [banner, setBanner] = useState(null);      // persistent status / error line

  const toastTimer = useRef(null);
  const setToast = useCallback((t) => {
    setToastRaw(t);
    clearTimeout(toastTimer.current);
    if (t && !t.sticky) toastTimer.current = setTimeout(() => setToastRaw(null), 2600);
  }, []);

  const activeIdRef = useRef(null);
  useEffect(() => { activeIdRef.current = activeId; }, [activeId]);

  const activeProfile = profiles?.find((p) => p.id === activeId) ?? null;

  // ---- theme ----
  useEffect(() => {
    document.documentElement.classList.toggle("dark", theme === "dark");
    localStorage.setItem("lib_theme", theme);
  }, [theme]);
  useEffect(() => {
    document.documentElement.classList.toggle("size-large", size === "large");
  }, [size]);
  useEffect(() => { localStorage.setItem("lib_view", view); }, [view]);

  // ---- initial load ----
  useEffect(() => {
    (async () => {
      setLoadError(null);
      try {
        const [acct, profs, settings, app] = await Promise.all([
          db.getAccount(uid),
          db.listProfiles(uid),
          db.getUserSettings(uid),
          db.getAppSettings(),
        ]);
        setAccount(acct);
        setAppSettings(app);
        if (settings.theme) setTheme(settings.theme);
        if (settings.settings?.view) setView(settings.settings.view);
        if (settings.settings?.size) {
          setSize(settings.settings.size);
          localStorage.setItem("lib_size", settings.settings.size);
        }
        setPrefs(settings.settings ?? {});
        // Only this brand's libraries (D-02): AudioLib lists audiobook
        // libraries, StoryLib ebook ones. Everything downstream (the switcher,
        // Settings' select, the delete guard, the default) uses this list.
        const mine = profs.filter((p) => (p.kind ?? "audiobook") === brand.defaultKind);
        setProfiles(mine);
        // default_profile_id is AudioLib's; StoryLib ignores it (D-15), and it
        // only counts when it's one of this brand's libraries.
        const preferred = brand.defaultKind === "audiobook"
          ? mine.find((p) => p.id === settings.default_profile_id)
          : null;
        const first = preferred ?? mine[0] ?? null;
        if (first) selectProfile(first.id, mine);
      } catch (e) {
        // Leave `profiles` null and show the failure. Setting it to [] here
        // used to drop the user on "Create your first library", which reads as
        // an emptied account rather than a load that didn't come back.
        setLoadError(e.message);
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [uid, reloadKey]);

  const refreshBooks = useCallback(async (profileId = activeIdRef.current) => {
    if (!profileId) return [];
    const data = await db.loadBooks(profileId);
    if (activeIdRef.current === profileId) setBooks(data);
    return data;
  }, []);

  const selectProfile = useCallback(async (profileId) => {
    setBooksReady(false);
    setBooks([]);
    setFilter("all");
    setSearch("");
    setActiveId(profileId);
    activeIdRef.current = profileId;
    try {
      const data = await db.loadBooks(profileId);
      if (activeIdRef.current !== profileId) return;
      setBooks(data);
      db.snapshot(profileId, data);
      db.listGoals(profileId).then((g) => activeIdRef.current === profileId && setGoals(g));
    } catch (e) {
      setBanner({ text: `Couldn't load library: ${e.message}`, isError: true });
    }
    setBooksReady(true);
  }, []);

  // Signing out unmounts the app: put the page's own title back, so the
  // landing page doesn't keep saying "<library> · StoryLib.io".
  useEffect(() => {
    const initial = document.title;
    return () => { document.title = initial; };
  }, []);

  useEffect(() => {
    if (activeProfile) document.title = pageTitle(activeProfile.name, brand);
  }, [activeProfile, brand]);

  // ---- recommendations this library turned down ----
  // Fed into the taste profile so the recommender never suggests them again.
  // Each { title, reason }, oldest first.
  const [rejected, setRejected] = useState([]);
  useEffect(() => {
    setRejected([]);
    if (!activeId) return;
    let cancelled = false;
    db.listRejected(activeId).then((list) => !cancelled && setRejected(list)).catch(() => {});
    return () => { cancelled = true; };
  }, [activeId]);
  // ---- narrators this library never wants suggested ----
  const [blockedNarrators, setBlockedNarrators] = useState([]);
  useEffect(() => {
    setBlockedNarrators([]);
    if (!activeId) return;
    let cancelled = false;
    db.listBlockedNarrators(activeId).then((list) => !cancelled && setBlockedNarrators(list)).catch(() => {});
    return () => { cancelled = true; };
  }, [activeId]);
  // Both wait for the save: a block that silently failed would come back as a
  // suggestion. Resolves to whether it was saved.
  const changeBlocked = async (name, blocked) => {
    const profileId = activeId;
    try {
      await (blocked ? db.blockNarrator : db.unblockNarrator)(profileId, name);
    } catch (e) {
      setToast({ text: `Couldn't save that: ${e.message}`, isError: true });
      return false;
    }
    if (activeIdRef.current === profileId) {
      setBlockedNarrators((l) => (blocked ? [...l.filter((n) => n !== name), name] : l.filter((n) => n !== name)));
    }
    setToast({ text: blocked ? `Won't suggest books read by ${name}. Undo in Settings.` : `${name} can be suggested again` });
    return true;
  };
  const rejectTitle = (title) => {
    setRejected((r) => [...r, { title, reason: null }]);
    db.addRejected(activeId, title).catch(() => {});
  };
  // ---- this library's saved searches (Recommend tab), newest first ----
  const [searches, setSearches] = useState([]);
  useEffect(() => {
    setSearches([]);
    if (!activeId) return;
    let cancelled = false;
    db.listSearches(activeId).then((list) => !cancelled && setSearches(list)).catch(() => {});
    return () => { cancelled = true; };
  }, [activeId]);
  const saveSearch = async (search) => {
    await db.saveSearch(activeId, search);
    setSearches((list) => [{ ...search, created_at: new Date().toISOString() }, ...list.filter((s) => s.id !== search.id)].slice(0, db.SAVED_SEARCHES));
  };
  const forgetSearch = (id) => {
    setSearches((list) => list.filter((s) => s.id !== id));
    db.deleteSearch(id).catch(() => {});
  };

  // The reason arrives after the rejection, if the reader gives one.
  const setRejectReason = (title, reason) => {
    setRejected((r) => [...r, { title, reason }]);
    db.setRejectedReason(activeId, title, reason).catch(() => {});
  };

  // ---- auto-recommend: keep 2 "recommended" books per library ----
  // Each pick goes through the same catalogue check as the Recommend tab
  // (src/lib/recommend.js): the first candidate the catalogue has, and that
  // isn't owned or turned down, is the one saved.
  const autoRecommended = useRef(new Set());
  useEffect(() => {
    if (!booksReady || !activeId || !activeProfile || autoRecommended.current.has(activeId)) return;
    // The reader's choice (Settings); on unless they turned it off.
    if (prefs.auto_recommend === false) return;
    autoRecommended.current.add(activeId);
    const needed = 2 - books.filter((b) => getStatus(b) === "recommended").length;
    if (needed <= 0) return;

    const profileId = activeId;
    const { name, age_group } = activeProfile;
    (async () => {
      try {
        const [turnedDown, blocked] = await Promise.all([db.listRejected(profileId), db.listBlockedNarrators(profileId)]);
        const turnedDownTitles = turnedDown.map((r) => r.title);
        let current = [...books];
        for (let i = 0; i < needed; i++) {
          if (activeIdRef.current !== profileId) return;
          setBanner({ text: `Finding a recommendation for you${needed > 1 ? ` (${i + 1}/${needed})` : ""}…` });
          const excludeTitles = [
            ...current.map((b) => b.title),
            ...flattenBooks(current).map((b) => b.title),
            ...turnedDownTitles,
          ];
          const excluded = makeExcluder({ owned: [...current, ...flattenBooks(current)], rejected: turnedDownTitles, blockedNarrators: blocked });
          // Cold start (empty library): no assumptions about taste — pull
          // highly rated crowd-pleasers, each from a different genre, with
          // some randomness so every new library starts differently.
          const isEmpty = books.length === 0;
          const recGenres = current.filter((b) => b.status === "recommended").map((b) => b.genre).filter(Boolean);
          // An empty library has no taste to rank by, so the list of titles to
          // avoid rides in the request; otherwise the profile carries it.
          const query = autoRecommendQuery({ isEmpty, recGenres, excludeTitles: isEmpty ? excludeTitles : [] }, config);
          let rec = null;
          try {
            const result = await fetchRecommendations({
              books: current, profileName: name, ageGroup: age_group, query, rejected: turnedDown, blockedNarrators: blocked,
              model: appSettings.default_model, maxTokens: AUTO_MAX_TOKENS, effort: AUTO_EFFORT, candidates: AUTO_CANDIDATES, config,
            });
            const fresh = result.recommendations.filter((r) => !excluded(r));
            const { checked, picks } = await verifyPicks(fresh, { search: metaSearch, kind: config.kind, source: config.metadata.source, blockedNarrators: blocked });
            // With the catalogue unreachable nothing can be checked, and an
            // unchecked book is not worth saving unasked: try again next visit.
            // A series they haven't started is offered from its first book.
            const fromTheStart = checked
              ? await startAtBookOne(picks, { volumes: (asin) => seriesVolumes(asin, config.kind), owned: [...current, ...flattenBooks(current)] })
              : [];
            rec = fromTheStart.find((r) => !excluded(r)) ?? null;
          } catch { /* skip this round */ }
          if (!rec || activeIdRef.current !== profileId) continue;

          const enriched = resultToBook(rec.catalog, config);

          const row = await db.createBook({
            profile_id: profileId,
            author: rec.author,
            genre: rec.genre || "", subgenre: rec.subgenre || "",
            status: "recommended", ...recommendationFields(brand),
            ...enriched, title: enriched.title || rec.title,
          });
          // For the record of how recommendations do; never worth failing over.
          db.logRecommendations(profileId, [{
            search_id: crypto.randomUUID(), source: "auto", title: row.title, author: row.author ?? null,
            asin: row.asin ?? null, rank: 0, verified: true, outcome: "added", book_id: row.id,
            model: appSettings.default_model || DEFAULT_MODEL, prompt_version: PROMPT_VERSION,
          }]).catch(() => {});
          current = [...current, row];
          if (activeIdRef.current === profileId) {
            setBanner({ text: `Added "${row.title}" as a recommendation` });
            await refreshBooks(profileId);
          }
        }
      } finally {
        if (activeIdRef.current === profileId) setBanner(null);
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [booksReady, activeId]);

  // ---- Libby availability refresh ----
  // Recommended / Want books carry a cached availability state so cards render
  // instantly from the library load. Anything older than a day is refreshed in
  // the background, a few at a time — this hits an undocumented OverDrive
  // endpoint, so it stays deliberately unhurried and capped per visit.
  // With several cards each book is asked of every one, and the best answer
  // is the one kept, with the card it came from.
  const libbyChecked = useRef(new Set());
  const cardKeys = cards.map((c) => c.key).join(",");
  useEffect(() => {
    if (!booksReady || !activeId || !cards.length) return;
    const mark = `${activeId}:${cardKeys}`;
    if (libbyChecked.current.has(mark)) return;
    libbyChecked.current.add(mark);

    const due = booksNeedingLibbyCheck(books, { limit: 40, since: prefs.libby_cards_changed_at });
    if (!due.length) return;

    const profileId = activeId;
    (async () => {
      const CONCURRENCY = 3;
      let cursor = 0;
      let changed = false;
      const worker = async () => {
        while (cursor < due.length) {
          const book = due[cursor++];
          if (activeIdRef.current !== profileId) return;
          let patch;
          try {
            const best = await libbyAcrossCards(cards, book.title, book.author, config.kind);
            patch = { ...toLibbyState(best.avail), libby_card: best.card.key };
          } catch {
            continue; // transient; try again next visit rather than caching a lie
          }
          try {
            await db.updateBook(book.id, { ...patch, libby_checked_at: new Date().toISOString() });
            changed = true;
          } catch { /* not worth surfacing — the badge just stays stale */ }
        }
      };
      await Promise.all(Array.from({ length: CONCURRENCY }, worker));
      if (changed && activeIdRef.current === profileId) await refreshBooks(profileId);
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [booksReady, activeId, cardKeys]);

  // ---- mutations ----
  const saveBook = async (fields, { targetSeriesId } = {}) => {
    const isNew = !fields.id;
    let created = null;
    if (fields.id) {
      const prev = books.flatMap((b) => (b.is_series ? [b, ...(b.books ?? [])] : [b])).find((b) => b.id === fields.id);
      await db.updateBook(fields.id, withStatusEffects(fields, prev));
    } else if (targetSeriesId) {
      const series = books.find((b) => b.id === targetSeriesId);
      created = await db.createBook({
        ...withStatusEffects(fields), profile_id: activeId, parent_id: targetSeriesId,
        series_position: (series?.books?.length ?? 0) + 1,
      });
    } else {
      created = await db.createBook({ ...withStatusEffects(fields), profile_id: activeId });
    }
    await refreshBooks();
    if (isNew && !fields.is_series) maybePromoteAudible(fields);
    // Manually creating a new (empty) series: close the form and jump
    // straight into it, same as the "add entire series" flow below.
    if (isNew && fields.is_series && created) {
      setForm(null);
      setSeriesOpen(created.id);
    }
  };

  // Bulk import with automatic series grouping: rows may carry a transient
  // `_series` ({asin, title, position}) from metadata enrichment. Imported
  // books join an existing series header when titles match, or form a new
  // series when two or more of them share one. Returns { seriesCount }.
  const importBooks = async (rows) => {
    const normTitle = (s) =>
      (s ?? "").toLowerCase().replace(/[^a-z0-9 ]/g, " ")
        .replace(/\b(the|a|an|series|saga|trilogy)\b/g, " ").replace(/\s+/g, " ").trim();

    const created = await db.createBooks(
      rows.map(({ _series, ...r }) => ({ ...r, profile_id: activeId }))
    );

    const groups = new Map(); // seriesAsin -> { title, members: [{id, position}] }
    rows.forEach((r, i) => {
      if (!r._series?.asin || !created[i]) return;
      if (!groups.has(r._series.asin)) groups.set(r._series.asin, { title: r._series.title, members: [] });
      groups.get(r._series.asin).members.push({ row: created[i], position: r._series.position ?? null });
    });

    let seriesCount = 0;
    for (const group of groups.values()) {
      const existing = books.find((b) => b.is_series && normTitle(b.title) === normTitle(group.title));
      if (!existing && group.members.length < 2) continue; // no one-book series
      let headerId = existing?.id;
      if (!headerId) {
        const first = group.members[0].row;
        const header = await db.createBook({
          profile_id: activeId, is_series: true, title: group.title,
          author: first.author, genre: first.genre, subgenre: first.subgenre,
          cover_url: group.members.find((m) => m.row.cover_url)?.row.cover_url ?? null,
        });
        headerId = header.id;
      }
      for (const m of group.members) {
        await db.updateBook(m.row.id, { parent_id: headerId, series_position: m.position });
      }
      seriesCount++;
    }
    await refreshBooks();
    return { seriesCount };
  };

  // Apply smart-merge patches from a library update (re-import). Each entry is
  // { id, patch } produced by diffImport/mergeBook; refresh once at the end.
  const updateBooks = async (updates) => {
    for (const u of updates) await db.updateBook(u.id, u.patch);
    await refreshBooks();
  };

  const saveSeries = async (header, volumes) => {
    const parent = await db.createBook({ ...header, profile_id: activeId, is_series: true });
    if (volumes.length) {
      await db.createBooks(volumes.map((v) => ({ ...v, profile_id: activeId, parent_id: parent.id })));
    }
    await refreshBooks();
    setForm(null);
    setSeriesOpen(parent.id);
  };

  const guard = (fn) => async (...args) => {
    try { await fn(...args); }
    catch (e) { setToast({ text: e.message, isError: true }); }
  };

  const removeBook = guard(async (book) => {
    await db.deleteBook(book.id);
    if (getStatus(book) === "recommended") rejectTitle(book.title);
    await refreshBooks();
    setToast({ text: `Deleted "${book.title}"` });
  });

  // Deleting the series header cascades (books.parent_id is ON DELETE
  // CASCADE), so every volume in it goes too — SeriesModal warns first.
  const removeSeries = guard(async (series) => {
    await db.deleteBook(series.id);
    await refreshBooks();
    setSeriesOpen(null);
    setToast({ text: `Deleted "${series.title}" and its books` });
  });

  // ---- up-next queue ----
  const queue = useMemo(() => {
    const all = books.flatMap((b) => (b.is_series ? (b.books ?? []) : [b]));
    return all.filter((b) => b.queue_position != null).sort((a, b) => a.queue_position - b.queue_position);
  }, [books]);

  // The drawer shows what's being listened to now above what's queued. A book can
  // be both — set a queued book to Reading in the edit form and it keeps its slot
  // — so Now Reading claims it and the Up Next list drops it rather than listing
  // the same book twice.
  const nowReading = useMemo(
    () => flattenBooks(books).filter((b) => b.status === "reading"),
    [books]
  );
  const upNext = useMemo(() => queue.filter((b) => b.status !== "reading"), [queue]);

  // Crowd-favorite nudge when the queue is empty: best publicly rated
  // Want-to-Listen book.
  const crowdPick = useMemo(() => {
    const candidates = flattenBooks(books).filter(
      (b) => b.status === "wanttoread" && Number(b.goodreads_rating) >= config.crowd.absolute.pick
    );
    if (!candidates.length) return null;
    return candidates.reduce((a, b) =>
      Number(b.goodreads_rating) > Number(a.goodreads_rating) ? b : a
    );
  }, [books, config]);

  const queueToggle = guard(async (book) => {
    const queued = book.queue_position != null;
    await db.updateBook(book.id, {
      queue_position: queued ? null : (queue[queue.length - 1]?.queue_position ?? 0) + 1,
    });
    await refreshBooks();
    setToast({ text: queued ? "Removed from Up Next" : "Added to Up Next" });
  });

  // "Borrowed": the hold came through and the book is in hand. One action rather
  // than two, because this is the moment a hold actually resolves and doing it by
  // hand means clearing the hold and changing the status separately.
  //
  // It drops the book's queue slot, exactly like startListening(). A borrowed book
  // has a due date, so it wants to be the next thing you reach for — and the
  // drawer now says so by listing it in Now Reading, above the queue rather than
  // inside it. Keeping a slot on top of that bought nothing visible and outlived
  // the book: nothing clears queue_position when a book is finished, so a slot
  // taken here would put a read book back at the head of Up Next.
  const markBorrowed = guard(async (book) => {
    await db.updateBook(book.id, {
      hold_weeks: null,
      hold_date: null,
      hold_card: null,
      status: "reading",
      date_started: book.date_started || today(),
      queue_position: null,
    });
    await refreshBooks();
    setToast({ text: `Borrowed "${book.title}" — it's in ${t("upNext.nowTitle")}` });
  });

  // ---- library holds ----
  // A hold is an indicator, not a status. The one status side effect: a book
  // you went and placed a hold on is plainly no longer just "recommended".
  // card: the library card the hold is on (its code), when there are several.
  const saveHold = guard(async (book, weeks, card = null) => {
    const stamp = { hold_weeks: weeks, hold_date: today(), hold_card: card || null };
    if (book.id) {
      const patch = { ...stamp };
      if (book.status === "recommended") patch.status = "wanttoread";
      await db.updateBook(book.id, patch);
    } else {
      // Straight from the Recommend tab: the book isn't in the library yet, so
      // the hold is what files it. Enrich first — a cover and duration matter
      // on a shelf you'll be staring at for the next several weeks.
      let enriched = {};
      try {
        const { results } = await metaSearch(`${book.title} ${book.author ?? ""}`, 3, config.kind);
        if (results[0]) enriched = resultToBook(results[0], config);
      } catch { /* metadata is best-effort */ }
      await db.createBook({
        profile_id: activeId,
        author: book.author,
        genre: book.genre || "Science Fiction",
        subgenre: book.subgenre || "",
        ...recommendationFields(brand),
        year: book.year ? Number(book.year) : null,
        ...enriched,
        title: enriched.title || book.title,
        status: "wanttoread",
        ...stamp,
      });
    }
    await refreshBooks();
    setHold(null);
    setToast({ text: `Hold saved — about ${weeks} week${weeks === 1 ? "" : "s"}` });
  });

  const clearHold = guard(async (book) => {
    await db.updateBook(book.id, { hold_weeks: null, hold_date: null, hold_card: null });
    await refreshBooks();
    setHold(null);
    setToast({ text: "Hold cleared" });
  });

  // Raised when a Libby link is opened for a book that isn't borrowed yet.
  // Already holding it? Go straight to the editor rather than re-asking.
  // `suggestWeeks` carries Libby's own reported wait from the Recommend tab.
  // `chosen` separates the two ways in: the Libby link raises this alongside the
  // navigation, so it has to ask whether a hold happened at all; the card menu's
  // "Put on hold" was picked on purpose, so it states what it does instead.
  // `card`: the library card the caller already knows the wait is at.
  const promptHold = (book, suggestWeeks = null, { chosen = false, card = null } = {}) =>
    setHold({ book, editing: hasHold(book), chosen, suggestWeeks, card: card ?? cardForBook(book, cards)?.key ?? null });

  const startListening = guard(async (book) => {
    await db.updateBook(book.id, { status: "reading", date_started: today(), queue_position: null });
    await refreshBooks();
    setToast({ text: `Started "${book.title}"` });
  });

  // The drawer's Finished button: the same status change the edit form makes
  // (finish date stamped, start date kept). The book is saved as finished
  // first, then its edit form opens so it can be rated while it is fresh;
  // closing the form without rating loses nothing.
  const finishBook = guard(async (book) => {
    await db.updateBook(book.id, withStatusEffects({ status: "read" }, book));
    const fresh = await refreshBooks();
    setToast({ text: `Finished "${book.title}"` });
    const row = flattenBooks(fresh).find((b) => b.id === book.id);
    if (row) setForm({ book: row, heading: "Finished. Rate it?" });
  });

  // ---- profiles ----
  const addProfile = async () => {
    const name = newProfileName.trim();
    if (!name) return;
    try {
      const p = await db.createProfile(name, "adult", brand.defaultKind);
      const next = [...(profiles ?? []), p];
      setProfiles(next);
      setAddingProfile(false);
      setNewProfileName("");
      selectProfile(p.id);
      setOnboarding(true);
      setSettingsOpen(true);
    } catch (e) {
      setToast({ text: e.message.includes("duplicate") ? "A library with that name exists" : e.message, isError: true });
    }
  };

  const deleteActiveProfile = async () => {
    const fallback = profiles.find((p) => p.id !== activeId);
    await db.deleteProfile(activeId);
    const next = profiles.filter((p) => p.id !== activeId);
    setProfiles(next);
    setSettingsOpen(false);
    if (fallback) selectProfile(fallback.id);
  };

  // ---- filtering & sorting ----
  // Filter dropdown only offers genres actually present in this library
  // (including inside series) — never the full master list. "All genres"
  // is prepended after sorting so it is always first.
  const genres = useMemo(
    () => ["all", ...[...new Set([...books, ...flattenBooks(books)].map((b) => b.genre).filter(Boolean))].sort((a, b) => a.localeCompare(b))],
    [books]
  );

  // Distinct "recommended by" values across the library, for form typeahead.
  const recommenders = useMemo(
    () => [...new Set([...books, ...flattenBooks(books)].map((b) => b.recommended_by).filter(Boolean))].sort(),
    [books]
  );

  // Every book row, volumes included: what the add form checks a new title
  // against, to say when it is already here.
  const ownedRows = useMemo(() => flattenBooks(books), [books]);

  // Distinct tags across the library, for the tag-chip suggestions.
  const allTags = useMemo(
    () => [...new Set([...books, ...flattenBooks(books)].flatMap((b) => b.tags ?? []))].sort(),
    [books]
  );

  const shown = useMemo(() => {
    const q = search.toLowerCase();
    const matches = (b) =>
      !q ||
      b.title?.toLowerCase().includes(q) ||
      b.author?.toLowerCase().includes(q) ||
      (secondary && b[secondary.key]?.toLowerCase().includes(q)) ||
      (b.tags ?? []).some((t) => t.toLowerCase().includes(q));

    const filtered = books.filter((b) => {
      const st = getStatus(b);
      if (filter === "loved" && !b.loved) return false;
      if (filter === "read" && st !== "read") return false;
      if (filter === "reading" && st !== "reading") return false;
      if (filter === "want" && st !== "wanttoread") return false;
      if (filter === "recommended" && st !== "recommended") return false;
      if (filter === "dnf" && st !== "dnf") return false;
      if (filter === "crowd" && crowdRating(b) < config.crowd.absolute.filter) return false;
      if (genre !== "all" && b.genre !== genre) return false;
      if (minRating > 0 && calcSeriesRating(b) < minRating) return false;
      // "Not rated": finished books still waiting for stars. A series is
      // answered by its volumes, surfaced below.
      if (minRating === NOT_RATED && (b.is_series || st !== "read" || Number(b.rating) > 0)) return false;
      if (q && !matches(b) && !b.books?.some(matches)) return false;
      return true;
    });

    // Surface matching series members for listening/want filters, and the
    // finished, unrated volumes for "Not rated".
    const extra = [];
    const unrated = minRating === NOT_RATED && ["all", "read"].includes(filter);
    if (filter === "reading" || filter === "want" || unrated) {
      const target = unrated ? "read" : filter === "reading" ? "reading" : "wanttoread";
      for (const series of books) {
        if (!series.is_series) continue;
        for (const sb of series.books ?? []) {
          if (sb.status !== target) continue;
          if (genre !== "all" && sb.genre !== genre) continue;
          if (minRating > 0 && (Number(sb.rating) || 0) < minRating) continue;
          if (unrated && Number(sb.rating) > 0) continue;
          if (q && !matches(sb)) continue;
          extra.push({ ...sb, _parentSeries: series });
        }
      }
    }

    return [...filtered, ...extra].sort(compareEntries(sortBy, config));
  }, [books, filter, genre, search, minRating, sortBy, config, secondary]);

  // ---- infinite scroll ----
  const PAGE_SIZE = 40;
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);
  const sentinelRef = useRef(null);
  // Reset to first page whenever the filtered set changes.
  useEffect(() => setVisibleCount(PAGE_SIZE), [filter, genre, search, minRating, sortBy, activeId]);
  useEffect(() => {
    const el = sentinelRef.current;
    if (!el) return;
    const obs = new IntersectionObserver(
      ([entry]) => { if (entry.isIntersecting) setVisibleCount((n) => n + PAGE_SIZE); },
      { rootMargin: "200px" }
    );
    obs.observe(el);
    return () => obs.disconnect();
  });
  const page = useMemo(() => shown.slice(0, visibleCount), [shown, visibleCount]);

  // Interleave section headings into the page whenever the active sort
  // exposes info not otherwise shown on the card (see sortGroupLabel).
  // In the card and cover grids every group starts a row of its own, the
  // status and rating sorts included.
  const pageRows = useMemo(() => {
    // The heading spells DNF out; the chip on each card keeps the short form.
    const labels = { ...statusLabels(t), dnf: "Did not finish" };
    let prevLabel;
    const rows = [];
    for (const b of page) {
      const label = sortGroupLabel(sortBy, b, config, { every: view !== "list", statusLabel: (st) => labels[st] });
      if (label != null && label !== prevLabel) {
        rows.push({ type: "heading", label, key: `h-${rows.length}-${label}` });
        prevLabel = label;
      }
      rows.push({ type: "book", book: b });
    }
    return rows;
  }, [page, sortBy, config, view, t]);

  const stats = useMemo(() => libraryCounts(books), [books]);

  // ---- render helpers ----
  const openSeries = (id) => setSeriesOpen(id);
  const activeSeries = seriesOpen ? books.find((b) => b.id === seriesOpen) : null;

  const cardProps = (b) => ({
    book: b,
    // Each book's Libby link opens the card its hold or best availability is at.
    libbyKey: cardForBook(b, cards)?.key,
    libbyName: cards.length > 1 ? cardLabel(cardForBook(b, cards)) : null,
    // Only for a book still to be got, and not one already on hold.
    advice: !b.is_series && ["wanttoread", "recommended"].includes(b.status) && !hasHold(b)
      ? <BookBestWay book={b} cards={cards} subs={subs} /> : null,
    affiliateTag: appSettings.affiliate_tag || null,
    onEdit: () => (b._parentSeries ? setSeriesOpen(b._parentSeries.id) : setForm({ book: b })),
    onDelete: () => removeBook(b),
    onOpen: b.is_series ? () => openSeries(b.id) : undefined,
    onQueueToggle: !b.is_series ? () => queueToggle(b) : undefined,
    onLibbyHold: !b.is_series ? promptHold : undefined,
    onBorrowed: !b.is_series && hasHold(b) ? () => markBorrowed(b) : undefined,
  });

  // A fresh library holds only the two auto-recommended starter titles — show
  // an explainer card alongside them until the user adds a book of their own.
  const showRecExplainer = books.length === 2 && books.every((b) => getStatus(b) === "recommended");

  // The "connect your own AI" promo. Held back until the library is worth
  // talking about, and brought back after enough new books that a dismissal
  // has clearly gone stale — rather than nagging, or vanishing forever after
  // one impatient click. The dismissal records the book count at the time, so
  // it lives in user_settings and follows the account across devices.
  const MCP_PROMO_MIN_BOOKS = 5;
  const MCP_PROMO_REPEAT_AFTER = 20;
  const bookCount = flattenBooks(books).length;
  const mcpDismissedAt = prefs[config.prefs.mcpPromoDismissedAt];
  const showMcpPromo =
    bookCount >= MCP_PROMO_MIN_BOOKS &&
    (mcpDismissedAt == null || bookCount >= mcpDismissedAt + MCP_PROMO_REPEAT_AFTER);
  const mcpPromo = (view) =>
    showMcpPromo && (
      <McpPromoCard
        view={view}
        onOpen={() => setSettingsOpen(true)}
        onDismiss={() => savePrefs({ [config.prefs.mcpPromoDismissedAt]: bookCount })}
      />
    );

  // In the grids the promo sits in the first row of cards, whatever that row
  // is: after the first group's heading when there is one (a heading spans the
  // whole width, so a promo placed before it sat alone on a row of its own).
  const gridRows = () => {
    if (!showMcpPromo) return pageRows;
    const at = pageRows[0]?.type === "heading" ? 1 : 0;
    return [...pageRows.slice(0, at), { type: "promo" }, ...pageRows.slice(at)];
  };

  // Underline tabs: the row sits on a shared baseline and the active tab's
  // marker sits *on* that line (-mb-px), so the selected tab reads as connected
  // to the panel below rather than as one more button in a row of buttons.
  const tabBtn = (t, label) => (
    <button
      key={t}
      onClick={() => setTab(t)}
      aria-current={tab === t ? "page" : undefined}
      className={`relative -mb-px shrink-0 whitespace-nowrap rounded-t-lg border-b-2 px-3.5 py-2 text-sm transition cursor-pointer ${
        tab === t
          ? "border-accent-500 bg-accent-50 font-semibold text-zinc-900 dark:bg-accent-700/15 dark:text-white"
          // hover:bg must differ from the page itself — body is bg-zinc-100 in
          // light mode, so hovering used to paint the tab the same colour as its
          // background and read as nothing happening.
          : "border-transparent font-medium text-zinc-500 hover:border-zinc-300 hover:bg-zinc-200 hover:text-zinc-800 dark:text-zinc-400 dark:hover:border-zinc-700 dark:hover:bg-zinc-800 dark:hover:text-zinc-200"
      }`}
    >
      {label}
    </button>
  );

  if (loadError) {
    return <LoadFailed message={loadError} onRetry={() => setReloadKey((k) => k + 1)} />;
  }

  if (profiles === null) {
    return <div className="flex min-h-screen items-center justify-center text-sm text-zinc-500 dark:text-zinc-400">Loading…</div>;
  }

  if (!profiles.length) {
    return (
      <CreateFirstLibrary
        onCreate={async (name, setBusy) => {
          setBusy(true);
          try {
            const p = await db.createProfile(name, "adult", brand.defaultKind);
            setProfiles([p]);
            selectProfile(p.id);
            setOnboarding(true);
            setSettingsOpen(true);
          } catch (e) {
            setToast({ text: e.message, isError: true });
            setBusy(false);
          }
        }}
      />
    );
  }

  return (
    <div className="min-h-screen pb-16">
      {/* ---- top bar ---- */}
      <header className="sticky top-0 z-40 border-b border-zinc-300/90 bg-white/95 backdrop-blur dark:border-zinc-800 dark:bg-zinc-950/95">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-2 px-4 py-2.5">
          <BrandIcon className="h-5 w-5 text-accent-500" />
          {/* library switcher — tabs extend down to the header's bottom border:
              extra bottom padding plus a negative margin canceling the header's py-2.5 */}
          <div className="flex flex-wrap items-center gap-1">
            {profiles.map((p) => (
              <button
                key={p.id}
                onClick={() => p.id !== activeId && selectProfile(p.id)}
                className={`rounded-lg px-3 py-1.5 text-sm font-medium transition cursor-pointer ${
                  p.id === activeId
                    ? "bg-accent-500 text-zinc-900"
                    : "text-zinc-600 dark:text-zinc-400 hover:bg-zinc-100 dark:hover:bg-zinc-800"
                }`}
              >
                {p.name}
              </button>
            ))}
            {addingProfile ? (
              <span className="flex items-center gap-1">
                <input
                  autoFocus value={newProfileName}
                  onChange={(e) => setNewProfileName(e.target.value)}
                  onKeyDown={(e) => { if (e.key === "Enter") addProfile(); if (e.key === "Escape") { setAddingProfile(false); setNewProfileName(""); } }}
                  placeholder="Name…"
                  className="w-28 rounded-lg border border-zinc-300 px-2 py-1 text-sm outline-none focus:border-accent-500 dark:border-zinc-700 dark:bg-zinc-900"
                />
                <button onClick={addProfile} className="rounded-lg bg-accent-500 px-2 py-1 text-xs font-bold text-zinc-900 cursor-pointer">Add</button>
              </span>
            ) : (
              <button onClick={() => setAddingProfile(true)} className="rounded-lg border border-dashed border-zinc-300 px-2 py-1 text-xs text-zinc-500 dark:text-zinc-400 hover:border-zinc-400 hover:text-zinc-600 dark:border-zinc-700 cursor-pointer">
                + new
              </button>
            )}
          </div>

          <div className="ml-auto flex flex-wrap items-center justify-end gap-1.5">
            <SiblingLink expand />
            <ToolbarButton
              label={theme === "dark" ? "Light mode" : "Dark mode"}
              icon={theme === "dark" ? <Sun className="h-4 w-4 shrink-0" /> : <Moon className="h-4 w-4 shrink-0" />}
              onClick={() => {
                const next = theme === "dark" ? "light" : "dark";
                setTheme(next);
                db.saveUserSettings(uid, { theme: next }).catch(() => {});
              }}
            />
            <ToolbarButton
              label="Share library"
              icon={<Share2 className="h-4 w-4 shrink-0" />}
              onClick={() => setShareOpen(true)}
            />
            {/* Larger/Compact toggle is a no-op below 640px (size-large only
                scales at >=640px), so it's hidden on mobile. */}
            <span className="hidden sm:inline-flex">
              <ToolbarButton
                label={size === "large" ? "Compact view" : "Larger view"}
                icon={<ALargeSmall className="h-[19px] w-[19px] shrink-0" />}
                onClick={() => {
                  const next = size === "large" ? "compact" : "large";
                  setSize(next);
                  localStorage.setItem("lib_size", next);
                  savePrefs({ size: next });
                }}
              />
            </span>
            <ToolbarButton
              label="Contact us"
              icon={<HelpCircle className="h-4 w-4 shrink-0" />}
              onClick={() => setContactOpen(true)}
            />
            <ToolbarButton
              label="Settings"
              icon={<SettingsIcon className="h-4 w-4 shrink-0" />}
              onClick={() => setSettingsOpen(true)}
            />
            <button onClick={() => setForm({ book: null })} className={`${btnPrimary} !py-1.5`}><Plus className="h-4 w-4" /> Add</button>
          </div>
        </div>
      </header>

      {/* From sm up, the Up Next drawer's handle is fixed to the left edge
          (about 1.5rem wide) and sat over the first 10px of the library.
          Whenever there is a handle, make the left gutter clear it. Not tied
          to the tab, so switching tabs doesn't make the page jump sideways. */}
      <main className={`mx-auto max-w-6xl px-4 pt-5 ${upNext.length || nowReading.length ? "sm:pl-10" : ""}`}>
        {/* heading + stats */}
        <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
          <div>
            <h1 className="text-2xl font-bold">{activeProfile?.name}</h1>
            <div className="mt-1 flex gap-4 text-xs text-zinc-500 dark:text-zinc-400">
              <span><strong className="text-zinc-600 dark:text-zinc-300">{stats.read}</strong> finished</span>
              <span>{tRich("library.countReading", { n: stats.reading }, { n: (x) => <strong className="text-zinc-600 dark:text-zinc-300">{x}</strong> })}</span>
              <span><strong className="text-zinc-600 dark:text-zinc-300">{stats.want}</strong> wanted</span>
              <span><strong className="text-zinc-600 dark:text-zinc-300">{stats.loved}</strong> loved</span>
            </div>
          </div>
          {/* overflow-x alone computes overflow-y to `auto` too, and the active tab's
              -mb-px overhang gives it exactly 1px to scroll — enough to jiggle under
              a thumb. The strip is a horizontal scroller only. */}
          <nav className="flex max-w-full gap-1 overflow-x-auto overflow-y-hidden border-b border-zinc-200 [scrollbar-width:none] dark:border-zinc-800 [&::-webkit-scrollbar]:hidden">
            {tabBtn("library", "Library")}
            {tabBtn("recommend", "Recommend")}
            {tabBtn("holds", "Libby Holds")}
            {tabBtn("stats", "Stats")}
            {account?.is_admin && tabBtn("admin", "Admin")}
          </nav>
        </div>

        {banner && (
          <div className={`mb-4 rounded-lg border px-3 py-2 text-sm ${
            banner.isError
              ? "border-red-200 bg-red-50 text-red-700 dark:border-red-900 dark:bg-red-950/50 dark:text-red-400"
              : "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-900 dark:bg-emerald-950/50 dark:text-emerald-400"
          }`}>
            {banner.text}
          </div>
        )}

        {account?.is_admin && appSettings?.ai_credit_exhausted && (
          <div role="alert" className="mb-4 flex items-start justify-between gap-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700 dark:border-red-900 dark:bg-red-950/50 dark:text-red-400">
            <span>
              Anthropic API credit is exhausted — AI features are running on the Gemini Flash
              fallback. Add credits in the Anthropic console to restore Claude.
            </span>
            <button
              onClick={async () => {
                try {
                  await db.setAppSetting("ai_credit_exhausted", null);
                  setAppSettings({ ...appSettings, ai_credit_exhausted: null });
                } catch (e) {
                  setToast({ text: e.message, isError: true });
                }
              }}
              className="shrink-0 font-medium underline underline-offset-2 hover:no-underline"
            >
              Dismiss
            </button>
          </div>
        )}

        {tab === "library" && (
          <>
            <UpNext queue={upNext} reading={nowReading} onReorder={async (entries) => { await db.setQueuePositions(entries); refreshBooks(); }} onRemove={queueToggle} onStart={startListening} onFinish={finishBook} />
            {upNext.length === 0 && crowdPick && (
              <div className="mb-5 flex flex-wrap items-center gap-2 rounded-xl border border-accent-200/70 bg-accent-50/50 px-3 py-2.5 text-sm dark:border-accent-700/30 dark:bg-accent-700/5">
                {/* The sentence is one span: as loose children of the flex row,
                    its pieces each became a squeezed column of their own. */}
                <span className="flex min-w-0 flex-1 items-start gap-2">
                  <TrendingUp className="mt-0.5 h-4 w-4 shrink-0 text-accent-600" />
                  <span>
                    Your queue is empty — the crowd says start with{" "}
                    <strong>{crowdPick.title}</strong> ({Number(crowdPick.goodreads_rating)}★)
                  </span>
                </span>
                <button onClick={() => queueToggle(crowdPick)} className="ml-auto shrink-0 rounded-md bg-accent-500 px-2.5 py-1 text-xs font-bold text-zinc-900 hover:bg-accent-400 cursor-pointer">
                  Add to Up Next
                </button>
              </div>
            )}

            {/* toolbar */}
            <div className="mb-3 flex flex-wrap items-center gap-2">
              <div className="flex flex-wrap gap-1">
                {FILTERS.map(([f, label]) => [f, label === "status" ? t(`status.${f}`) : label ?? `Crowd ${config.crowd.absolute.filter}+`]).map(([f, label]) => (
                  <button
                    key={f}
                    onClick={() => setFilter(f)}
                    className={`rounded-md px-2 py-1 text-xs font-semibold transition cursor-pointer ${
                      filter === f ? "bg-zinc-900 text-white dark:bg-white dark:text-zinc-900" : "text-zinc-600 dark:text-zinc-400 hover:bg-zinc-100 dark:hover:bg-zinc-800"
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
              {/* Phones: search on its own row, the selects sharing rows evenly. */}
              <div className="flex w-full flex-wrap items-center gap-2 sm:ml-auto sm:w-auto">
                <div className="relative w-full sm:w-auto">
                  <input
                    value={search} onChange={(e) => setSearch(e.target.value)}
                    placeholder={t("library.searchPlaceholder")}
                    className={`${inputCls} !py-1.5 sm:!w-56 ${search ? "!pr-7" : ""}`}
                  />
                  {search && (
                    <button
                      onClick={() => setSearch("")}
                      className="absolute right-2 top-1/2 -translate-y-1/2 text-zinc-400 hover:text-zinc-600 dark:hover:text-zinc-200 cursor-pointer"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
                <select value={genre} onChange={(e) => setGenre(e.target.value)} className={`${selectCls} !py-1.5 min-w-0 grow basis-[calc(50%-0.25rem)] sm:!w-auto sm:grow-0 sm:basis-auto`} style={selectArrowStyle}>
                  {genres.map((g) => <option key={g} value={g}>{g === "all" ? "All genres" : g}</option>)}
                </select>
                <select value={minRating} onChange={(e) => setMinRating(Number(e.target.value))} className={`${selectCls} !py-1.5 min-w-0 grow basis-[calc(50%-0.25rem)] sm:!w-auto sm:grow-0 sm:basis-auto`} style={selectArrowStyle}>
                  <option value={0}>Any rating</option><option value={NOT_RATED}>Not rated</option><option value={4.5}>4.5★+</option><option value={4}>4★+</option><option value={3}>3★+</option>
                </select>
                <select value={sortBy} onChange={(e) => setSortBy(e.target.value)} className={`${selectCls} !py-1.5 min-w-0 grow basis-[calc(50%-0.25rem)] sm:!w-auto sm:grow-0 sm:basis-auto`} style={selectArrowStyle}>
                  {SORTS.map(([v, l]) => <option key={v} value={v}>Sort: {l}</option>)}
                </select>
                {(filter !== "all" || genre !== "all" || minRating !== 0 || sortBy !== "status" || search) && (
                  <button
                    onClick={() => { setFilter("all"); setGenre("all"); setMinRating(0); setSortBy("status"); setSearch(""); }}
                    className="rounded-md border border-zinc-300 px-2.5 py-1.5 text-xs font-medium text-zinc-600 hover:bg-zinc-100 dark:border-zinc-700 dark:text-zinc-400 dark:hover:bg-zinc-800 cursor-pointer"
                  >
                    Clear filters
                  </button>
                )}
                {/* view toggle */}
                <div className="flex rounded-lg border border-zinc-300/90 p-0.5 dark:border-zinc-700">
                  {[["covers", Grid3x3], ["cards", LayoutGrid], ["list", List]].map(([v, Icon]) => (
                    <button
                      key={v}
                      onClick={() => { setView(v); savePrefs({ view: v }); }}
                      className={`rounded-md px-2 py-1 text-sm transition cursor-pointer ${view === v ? "bg-zinc-900 text-white dark:bg-white dark:text-zinc-900" : "text-zinc-500 dark:text-zinc-400 hover:text-zinc-600"}`}
                      title={v}
                    >
                      <Icon className="h-4 w-4" />
                    </button>
                  ))}
                </div>
              </div>
            </div>

            <div className="mb-3 text-xs text-zinc-500 dark:text-zinc-400">{shown.length} of {books.length} entries</div>

            {!booksReady ? (
              <div className="flex justify-center py-16"><Spinner className="h-6 w-6 text-zinc-300" /></div>
            ) : shown.length === 0 ? (
              <div className="py-16 text-center text-sm text-zinc-500 dark:text-zinc-400">
                {books.length === 0 ? (
                  <>{tRich("empty.library")}</>
                ) : search ? (
                  <>{t("empty.search", { search })}</>
                ) : (
                  ["recommended", "loved", "read", "reading", "want", "dnf", "crowd"].includes(filter)
                    ? t(`empty.${filter}`, { threshold: config.crowd.absolute.filter })
                    : t("empty.filtered")
                )}
              </div>
            ) : view === "covers" ? (
              <>
                {/* Two columns below 400px: at 320 three left ~85px covers, too narrow
                    for their chips and more than a few letters of title. */}
                <div className="grid grid-cols-2 gap-3 min-[400px]:grid-cols-3 min-[400px]:gap-4 sm:grid-cols-4 md:grid-cols-5 lg:grid-cols-7">
                  {gridRows().map((row) =>
                    row.type === "promo" ? <Fragment key="promo">{mcpPromo("covers")}</Fragment>
                      : row.type === "heading"
                      ? <GroupHeading key={row.key} label={row.label} grid />
                      : <BookCoverTile key={row.book.id} {...cardProps(row.book)} />
                  )}
                  {showRecExplainer && <RecExplainerCard view="covers" />}
                </div>
                <div ref={sentinelRef} />
              </>
            ) : view === "list" ? (
              <>
                <div className="rounded-xl border border-zinc-300/90 bg-white dark:border-zinc-800 dark:bg-zinc-900">
                  {mcpPromo("list")}
                  {pageRows.map((row) =>
                    row.type === "heading"
                      ? <GroupHeading key={row.key} label={row.label} />
                      : <BookListRow key={row.book.id} {...cardProps(row.book)} />
                  )}
                  {showRecExplainer && <RecExplainerCard view="list" />}
                </div>
                <div ref={sentinelRef} />
              </>
            ) : (
              <>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                  {gridRows().map((row) =>
                    row.type === "promo" ? <Fragment key="promo">{mcpPromo("cards")}</Fragment>
                      : row.type === "heading"
                      ? <GroupHeading key={row.key} label={row.label} grid />
                      : <BookCardGrid key={row.book.id} {...cardProps(row.book)} />
                  )}
                  {showRecExplainer && <RecExplainerCard view="cards" />}
                </div>
                <div ref={sentinelRef} />
              </>
            )}
          </>
        )}

        {tab === "holds" && (
          <Holds
            books={books}
            cards={cards}
            holdLimit={prefs.hold_limit}
            onCardLimit={(key, n) => (key
              ? saveCards(cards.map((c) => (c.key === key ? { ...c, limit: n } : c)))
              : savePrefs({ hold_limit: n }))}
            onEditHold={(book) => setHold({ book, editing: true, card: cardForBook(book, cards)?.key ?? null })}
            onLibbyHold={promptHold}
            onBorrowed={markBorrowed}
          />
        )}

        {tab === "stats" && (
          <Stats
            books={books}
            goals={goals}
            onSetGoal={async (year, type, target) => {
              await db.setGoal(activeId, year, type, target);
              setGoals(await db.listGoals(activeId));
            }}
          />
        )}

        {tab === "recommend" && activeProfile && (
          <Recommend
            books={books}
            profileName={activeProfile.name}
            ageGroup={activeProfile.age_group}
            model={appSettings.default_model}
            effort={appSettings.search_effort}
            libbyKey={cards[0]?.key}
            cards={cards}
            subs={subs}
            affiliateTag={appSettings.affiliate_tag || null}
            rejected={rejected}
            blockedNarrators={blockedNarrators}
            onBlockNarrator={(name) => changeBlocked(name, true)}
            onReject={rejectTitle}
            onRejectReason={setRejectReason}
            searches={searches}
            onSaveSearch={saveSearch}
            onDeleteSearch={forgetSearch}
            onLogPicks={(rows) => db.logRecommendations(activeId, rows)}
            onPickOutcome={db.setRecommendationOutcome}
            onLibbyKeyChange={(k) => saveCards([{ key: k }, ...cards])}
            onLibbyHold={promptHold}
            onAdd={async (fields) => { const row = await db.createBook({ ...fields, profile_id: activeId }); refreshBooks(); maybePromoteAudible(fields); return row; }}
            onRate={async (id, rating) => { await db.updateBook(id, { rating }); refreshBooks(); }}
            onToast={setToast}
          />
        )}

        {tab === "admin" && account?.is_admin && (
          <Suspense fallback={<div className="flex justify-center py-16"><Spinner /></div>}>
            <Admin appSettings={appSettings} onSettingsChange={setAppSettings} onToast={setToast} />
          </Suspense>
        )}
      </main>

      {COMMISSIONS && appSettings.affiliate_tag && (
        <footer className="mt-8 pb-6 text-center text-xs text-zinc-400 dark:text-zinc-600 px-4">
          {brand.affiliateDisclosure}
        </footer>
      )}

      {/* ---- dialogs ---- */}
      {form && (
        <BookForm
          book={form.book}
          heading={form.heading}
          owned={ownedRows}
          recommenders={recommenders}
          allTags={allTags}
          seriesList={books.filter((b) => b.is_series)}
          onSave={saveBook}
          onSaveSeries={saveSeries}
          onClose={() => setForm(null)}
          onToast={setToast}
        />
      )}

      {hold && (
        <HoldModal
          book={hold.book}
          editing={hold.editing}
          chosen={hold.chosen}
          suggestWeeks={hold.suggestWeeks}
          willAdd={!hold.book.id}
          cards={cards}
          card={hold.card}
          onSave={(weeks, card) => saveHold(hold.book, weeks, card)}
          onClear={() => clearHold(hold.book)}
          onClose={() => setHold(null)}
        />
      )}

      {activeSeries && (
        <SeriesModal
          series={activeSeries}
          recommenders={recommenders}
          allTags={allTags}
          libbyKey={cards[0]?.key}
          cards={cards}
          onLibbyHold={promptHold}
          onQueueToggle={queueToggle}
          affiliateTag={appSettings.affiliate_tag || null}
          onClose={() => setSeriesOpen(null)}
          onEditHeader={() => { setForm({ book: activeSeries }); setSeriesOpen(null); }}
          onDeleteSeries={() => removeSeries(activeSeries)}
          onSaveSub={async (id, fields) => {
            // The previous row matters to withStatusEffects: it carries the start
            // date onto a volume being finished, and tells a status that actually
            // moved from one that was merely re-saved.
            if (id) await db.updateBook(id, withStatusEffects(fields, activeSeries.books?.find((b) => b.id === id)));
            else await db.createBook({
              ...withStatusEffects(fields), profile_id: activeId, parent_id: activeSeries.id,
              series_position: (activeSeries.books?.length ?? 0) + 1,
            });
            await refreshBooks();
          }}
          onDeleteSub={async (id) => { await db.deleteBook(id); refreshBooks(); }}
          onAddVolumes={async (volumes) => {
            await db.createBooks(volumes.map((v) => ({ ...v, profile_id: activeId, parent_id: activeSeries.id })));
            await refreshBooks();
          }}
          onToast={setToast}
        />
      )}

      <Suspense fallback={null}>
      {onboarding && activeProfile && (
        <OnboardingWizard
          profile={activeProfile}
          books={books}
          onRename={async (name) => {
            const p = await db.updateProfile(activeId, { name });
            setProfiles(profiles.map((x) => (x.id === activeId ? p : x)));
          }}
          onAgeGroupChange={async (age_group) => {
            const p = await db.updateProfile(activeId, { age_group });
            setProfiles(profiles.map((x) => (x.id === activeId ? p : x)));
          }}
          onImportBooks={importBooks}
          onUpdateBooks={updateBooks}
          onToast={setToast}
          onClose={() => { setOnboarding(false); setSettingsOpen(false); refreshBooks(); }}
        />
      )}

      {settingsOpen && !onboarding && activeProfile && (
        <Settings
          profile={activeProfile}
          profiles={profiles}
          books={books}
          session={session}
          onSelectProfile={selectProfile}
          onRenameProfile={async (name) => {
            const p = await db.updateProfile(activeId, { name });
            setProfiles(profiles.map((x) => (x.id === activeId ? p : x)));
            setToast({ text: "Renamed" });
          }}
          onAgeGroupChange={async (age_group) => {
            const p = await db.updateProfile(activeId, { age_group });
            setProfiles(profiles.map((x) => (x.id === activeId ? p : x)));
          }}
          onDeleteProfile={deleteActiveProfile}
          onImportBooks={importBooks}
          onUpdateBooks={updateBooks}
          onRefreshDone={refreshBooks}
          cards={cards}
          onCardsChange={saveCards}
          audibleSubscriber={!!prefs[config.prefs.storeSubscriber]}
          onAudibleSubscriberChange={(v) => savePrefs({ [config.prefs.storeSubscriber]: v })}
          subs={subs}
          onSubsChange={savePrefs}
          alerts={prefs.alerts === true}
          onAlertsChange={(v) => savePrefs({ alerts: v })}
          newBooks={prefs.new_books === true}
          onNewBooksChange={(v) => savePrefs({ new_books: v })}
          autoRecommend={prefs.auto_recommend !== false}
          onAutoRecommendChange={(v) => savePrefs({ auto_recommend: v })}
          blockedNarrators={blockedNarrators}
          onUnblockNarrator={(name) => changeBlocked(name, false)}
          onClose={() => { setSettingsOpen(false); setOnboarding(false); }}
          onSignOut={onSignOut}
          onToast={setToast}
        />
      )}
      </Suspense>

      {contactOpen && (
        <ContactModal
          email={session.user.email}
          onClose={() => setContactOpen(false)}
          onToast={setToast}
        />
      )}

      {shareOpen && activeId && (
        <ShareModal
          profile={activeProfile}
          profileId={activeId}
          copied={shareCopied}
          onToggle={async (shared) => {
            try {
              const p = await db.updateProfile(activeId, { shared });
              setProfiles(profiles.map((x) => (x.id === activeId ? p : x)));
            } catch (e) {
              setToast({ text: `Couldn't change sharing: ${e.message}`, isError: true });
            }
          }}
          onCopy={() => {
            navigator.clipboard.writeText(`${window.location.origin}/share/${activeId}`);
            setShareCopied(true);
            setTimeout(() => setShareCopied(false), 2000);
          }}
          onClose={() => setShareOpen(false)}
        />
      )}

      {/* Rendered last so it stacks on top of any open dialog (e.g. the add form). */}
      {audiblePromo && (
        <AudiblePromo
          book={audiblePromo}
          affiliateTag={appSettings.affiliate_tag || null}
          onSubscriber={() => { savePrefs({ [config.prefs.storeSubscriber]: true }); setAudiblePromo(null); }}
          onClose={() => setAudiblePromo(null)}
        />
      )}

      <Toast toast={toast} />
    </div>
  );
}

// Shown only when a library holds nothing but its two auto-recommended starter
// titles, explaining where those came from. Adapts to the active library view.
// The brand goes into each sentence as one string, not as {brand.x} between
// two pieces of text: React would render three text nodes where there was one,
// and Chrome shapes text slightly differently across node boundaries.
export function RecExplainerCard({ view }) {
  const brand = useBrand();
  const accent = "border-dashed border-accent-300 bg-accent-50/60 text-zinc-600 dark:border-accent-700/40 dark:bg-accent-700/5 dark:text-zinc-300";
  if (view === "list") {
    return (
      <div className={`flex items-center gap-2.5 border-t px-3 py-3 text-sm ${accent}`}>
        <Sparkles className="h-4 w-4 shrink-0 text-accent-600" />
        <span>{`These two popular titles were recommended for you by ${brand.recommenderName} to get you started — add a book of your own and your recommendations start matching your taste.`}</span>
      </div>
    );
  }
  if (view === "covers") {
    return (
      <div className={`flex aspect-[1/1.5] flex-col items-center justify-center rounded-lg border p-3 text-center ${accent}`}>
        <Sparkles className="mb-2 h-5 w-5 text-accent-600" />
        <p className="text-[11px] font-medium leading-snug">{`Two popular titles recommended for you by ${brand.recommenderName} to get you started`}</p>
      </div>
    );
  }
  // cards
  return (
    <div className={`flex items-center gap-3 rounded-xl border p-4 ${accent}`}>
      <Sparkles className="h-6 w-6 shrink-0 text-accent-600" />
      <p className="text-sm leading-snug">{`These two popular titles were recommended for you by ${brand.recommenderName} to get you started. Add a book of your own and your recommendations start matching your taste.`}</p>
    </div>
  );
}

// Tells people the app can be driven by their own AI assistant — a thing you
// would never discover from the library screen. Deliberately avoids leading
// with "MCP": the acronym means nothing to most people, and what they care
// about is that Claude can answer from their own shelf.
//
// Placed FIRST rather than last (unlike RecExplainerCard) because it is an
// announcement, not a footnote on the books above it.
export function McpPromoCard({ view, onOpen, onDismiss }) {
  const { t } = useKind();
  const accent = "border-dashed border-accent-300 bg-accent-50/60 text-zinc-600 dark:border-accent-700/40 dark:bg-accent-700/5 dark:text-zinc-300";
  const dismiss = (
    <button
      onClick={(e) => { e.stopPropagation(); onDismiss(); }}
      aria-label="Dismiss"
      className="shrink-0 rounded p-1 text-zinc-400 transition hover:bg-zinc-200/60 hover:text-zinc-600 dark:hover:bg-zinc-700/50 dark:hover:text-zinc-300"
    >
      <X className="h-3.5 w-3.5" />
    </button>
  );
  const link = (
    <button onClick={onOpen} className="cursor-pointer font-semibold text-accent-700 underline-offset-2 hover:underline dark:text-accent-400">
      Set it up
    </button>
  );

  if (view === "list") {
    return (
      <div className={`flex items-center gap-2.5 border-b px-3 py-3 text-sm ${accent}`}>
        <Sparkles className="h-4 w-4 shrink-0 text-accent-600" />
        <span className="flex-1">
          <strong className="font-semibold">Use your library with your own AI.</strong>{" "}
          {t("mcpPromo.bodyShort")} {link}
        </span>
        {dismiss}
      </div>
    );
  }
  if (view === "covers") {
    return (
      <div className={`relative flex aspect-[1/1.5] flex-col items-center justify-center rounded-lg border p-3 text-center ${accent}`}>
        <div className="absolute right-1 top-1">{dismiss}</div>
        <Sparkles className="mb-2 h-5 w-5 text-accent-600" />
        {/* Same words as the card view — a promo that rewrites itself per view
            reads as three different features rather than one. */}
        <p className="text-[11px] leading-snug">
          <strong className="font-semibold">Use your library with your own AI.</strong>{" "}
          {t("mcpPromo.body")}
        </p>
        <span className="mt-1.5 text-[11px]">{link}</span>
      </div>
    );
  }
  // cards
  return (
    <div className={`flex items-start gap-3 rounded-xl border p-4 ${accent}`}>
      <Sparkles className="mt-0.5 h-6 w-6 shrink-0 text-accent-600" />
      <p className="flex-1 text-sm leading-snug">
        <strong className="font-semibold">Use your library with your own AI.</strong>{" "}
        {t("mcpPromo.body")} {link}
      </p>
      {dismiss}
    </div>
  );
}

// Sharing is off until the owner turns it on here (profiles.shared). While it
// is off the link is hidden: it would only lead to "Library not found".
function ShareModal({ profile, profileId, copied, onToggle, onCopy, onClose }) {
  const url = `${window.location.origin}/share/${profileId}`;
  const shared = !!profile?.shared;
  const [saving, setSaving] = useState(false);
  const toggle = async () => {
    if (saving) return;
    setSaving(true);
    try { await onToggle(!shared); } finally { setSaving(false); }
  };
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-sm px-4">
      <div className="w-full max-w-md rounded-2xl border border-zinc-300/90 bg-white shadow-xl dark:border-zinc-700 dark:bg-zinc-900">
        <div className="flex items-center justify-between border-b border-zinc-100 px-5 py-4 dark:border-zinc-800">
          <h2 className="text-base font-semibold">Share "{profile?.name}"</h2>
          <button onClick={onClose} className="rounded-lg p-1 text-zinc-400 hover:bg-zinc-100 hover:text-zinc-600 dark:hover:bg-zinc-800 cursor-pointer">✕</button>
        </div>
        <div className="px-5 py-4 space-y-4">
          <label className="flex cursor-pointer items-center justify-between gap-3">
            <span className="text-sm font-medium">Share this library</span>
            <button
              type="button" role="switch" aria-checked={shared} aria-label="Share this library"
              onClick={toggle} disabled={saving}
              className={`relative h-6 w-11 shrink-0 cursor-pointer rounded-full transition disabled:opacity-60 ${shared ? "bg-accent-600" : "bg-zinc-300 dark:bg-zinc-700"}`}
            >
              <span className={`absolute left-0.5 top-0.5 h-5 w-5 rounded-full bg-white shadow transition-transform ${shared ? "translate-x-5" : ""}`} />
            </button>
          </label>
          <p className="text-sm text-zinc-600 dark:text-zinc-400">
            {shared
              ? "Anyone with this link can browse this library and its stats, including your notes, in read-only mode. Signed-in visitors can add books to their own library."
              : "This library is private. Turn sharing on to get a link anyone can open, read-only. It shows your books, ratings, stats and notes."}
          </p>
          {shared && <div className="flex items-center gap-2 rounded-xl border border-zinc-300/90 bg-zinc-50 px-3 py-2.5 dark:border-zinc-700 dark:bg-zinc-900/60">
            <span className="flex-1 truncate font-mono text-xs text-zinc-700 dark:text-zinc-300">{url}</span>
            <button
              onClick={onCopy}
              className="flex shrink-0 items-center gap-1.5 rounded-lg border border-zinc-300/90 bg-white px-2.5 py-1.5 text-xs font-medium transition hover:bg-zinc-50 dark:border-zinc-700 dark:bg-zinc-800 dark:hover:bg-zinc-700 cursor-pointer"
            >
              {copied ? <><Check className="h-3.5 w-3.5 text-emerald-500" /> Copied</> : <><Copy className="h-3.5 w-3.5" /> Copy</>}
            </button>
          </div>}
          <div className="flex items-center justify-between">
            {shared ? (
              <a
                href={`/share/${profileId}`}
                target="_blank"
                rel="noopener noreferrer"
                className="text-sm font-medium text-accent-600 hover:text-accent-700"
              >
                Preview →
              </a>
            ) : <span />}
            <button onClick={onClose} className="rounded-lg border border-zinc-300/90 px-4 py-2 text-sm font-medium hover:bg-zinc-50 dark:border-zinc-700 dark:hover:bg-zinc-800 cursor-pointer">
              Done
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
