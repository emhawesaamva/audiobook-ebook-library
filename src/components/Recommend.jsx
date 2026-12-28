// AI recommendation tab: free-text search against Claude, grounded in the
// reader's taste profile (src/lib/tasteProfile.js). The model's candidates are
// checked against the catalogue before any is shown (src/lib/recommend.js), so
// every card carries the catalogue's cover, narrator, length, series and
// rating. With a Libby library code configured, each pick also shows live
// library availability. "Not for me" is remembered and fed back into the
// profile.
import { useState, useEffect, useRef, useMemo } from "react";
import { Dialog, Spinner, Stars, Cover, btnPrimary, btnSecondary, inputCls, labelCls } from "./shared.jsx";
import { fetchRecommendations, friendlyAiError, tasteBlockFor, DEFAULT_PICKS, CANDIDATES, PROMPT_VERSION, DEFAULT_MODEL } from "../lib/ai.js";
import { verifyPicks, startAtBookOne, makeExcluder, matchPick, pickForSaving } from "../lib/recommend.js";
import { searchBooks, browseBy, seriesVolumes, resultToBook, libbyAvailability, libbyAcrossCards } from "../lib/metadata.js";
import { cardLabel } from "../lib/libbyCards.js";
import { flattenBooks, libbySearchUrl, sameTitle } from "../lib/bookUtils.js";
import { fieldWithRole } from "../kinds/fields.js";
import Discover from "./Discover.jsx";
import SearchProgress from "./SearchProgress.jsx";
import { BestWayLine } from "./BestWay.jsx";
import { bestWay } from "../lib/bestWay.js";
import { creditNames, makeNarratorBlock } from "../lib/narrators.js";
import { thinkingLines, waitingCovers, expectedMs, lastMs, rememberMs, CATALOGUE_NAMES } from "../lib/searchProgress.js";
import { suggestedHoldWeeks } from "../lib/libbyStatus.js";
import { BookOpen, Plus, Check, ThumbsDown } from "lucide-react";
import { useBrand } from "../kinds/BrandContext.jsx";
import { recommendationFields } from "../brand/index.js";
import { useKind } from "../kinds/KindContext.jsx";

// Shown when the user clicks a Libby badge without a library code configured.
function LibbySetupDialog({ book, onSave, onClose }) {
  const { config } = useKind();
  const [code, setCode] = useState("");
  return (
    <Dialog title="Connect your Libby library" onClose={onClose}>
      <p className="text-sm text-zinc-600 dark:text-zinc-300">
        With your library's code saved, Libby badges show live availability and wait times from
        your library's actual catalog.
      </p>
      <ol className="mt-2 list-decimal space-y-1 pl-5 text-sm text-zinc-600 dark:text-zinc-300">
        <li>Open <a href="https://libbyapp.com" target="_blank" rel="noopener noreferrer" className="text-accent-600 hover:underline">libbyapp.com</a> and go to your library</li>
        <li>Look at the address bar: <span className="rounded bg-zinc-100 px-1 font-mono text-xs dark:bg-zinc-800">libbyapp.com/library/<strong>code</strong></span></li>
        <li>Paste that last part below</li>
      </ol>
      <div className="mt-3">
        <label className={labelCls}>Library code</label>
        <input
          autoFocus value={code}
          onChange={(e) => setCode(e.target.value.trim().toLowerCase())}
          onKeyDown={(e) => e.key === "Enter" && code && onSave(code)}
          placeholder="e.g. lapl" className={inputCls}
        />
      </div>
      <div className="mt-4 flex gap-2">
        <button onClick={() => code && onSave(code)} disabled={!code} className={`${btnPrimary} flex-1`}>
          Save & check availability
        </button>
        <a
          href={libbySearchUrl(book, null, config.libby.searchSegment)} target="_blank" rel="noopener noreferrer"
          onClick={onClose} className={btnSecondary}
        >
          Skip — just search
        </a>
      </div>
    </Dialog>
  );
}

// Opening a badge asks whether a hold was placed, same as the Libby links in
// the library. These recommendations aren't saved books yet, so confirming a
// hold is what adds them (see saveHold in App).
// With several library cards, status.card is the one with the best answer
// (on the shelf, else the shortest wait): the badge names it and links there.
function LibbyBadge({ status, book, libbyKey, onHold }) {
  const { config } = useKind();
  if (!status) return null;
  const base = "shrink-0 rounded-md px-2.5 py-1.5 text-xs font-bold";
  const href = libbySearchUrl(book, status.card?.key ?? libbyKey, config.libby.searchSegment);
  const where = status.card ? <span data-pick-card> · {cardLabel(status.card).toUpperCase()}</span> : null;
  // Suggest the wait Libby already reported, rounded up to whole weeks — and
  // nothing at all when it is on the shelf, since there is no wait to record.
  const click = () => onHold?.(book, suggestedHoldWeeks(status), { card: status.card?.key ?? null });
  if (!status.owned)
    return <span className={`${base} bg-zinc-100 text-zinc-400 dark:bg-zinc-800 dark:text-zinc-500`}>NOT ON LIBBY</span>;
  if (status.available)
    return <a href={href} target="_blank" rel="noopener noreferrer" onClick={click} className={`${base} bg-emerald-100 text-emerald-700 hover:bg-emerald-200 dark:bg-emerald-950 dark:text-emerald-400 dark:hover:bg-emerald-900`}>LIBBY ✓ AVAILABLE{where}</a>;
  return (
    <a href={href} target="_blank" rel="noopener noreferrer" onClick={click} className={`${base} bg-info-100 text-info-700 hover:bg-info-200 dark:bg-info-950 dark:text-info-400 dark:hover:bg-info-900`}>
      LIBBY · {status.waitDays != null ? `~${status.waitDays}d wait` : `${status.holds} holds`}{where}
    </a>
  );
}

// How many picks "More recommendations" reveals at a time.
const MORE_PICKS = 5;

// Reasons offered after "Not for me". The narrator one only where the kind
// has narrators. Free text is not offered: the reasons go into a prompt, and
// a fixed list keeps them short and comparable.
const NARRATOR_REASON = "Don't like the narrator";
const REJECT_REASONS = ["Not my kind of book", "Too long", NARRATOR_REASON, "Heard bad things about it"];
// A full-cast credit can run to dozens of names; offer the first few.
const BLOCK_CHOICES = 6;

// narrator: a full name, or "" for anyone. Kinds without narrators never set it.
const NO_LIMITS = { maxLength: null, firstOnly: false, availableNow: false, narrator: "" };
// How many of a narrator's books the model is told about, and how many known
// names the narrator box suggests.
const NARRATOR_TITLES = 40;
const NARRATOR_HINTS = 30;

// rejected: [{ title, reason }], the recommendations this library turned down.
// blockedNarrators: names never to suggest; onBlockNarrator(name) adds one and
// resolves to whether it was saved.
// onLogPicks / onPickOutcome record what was shown and what became of it;
// both are best-effort and never hold up the screen.
// searches: this library's saved searches, newest first; onSaveSearch /
// onDeleteSearch keep them. Best-effort, like the event log.
export default function Recommend({ books, profileName, ageGroup, model, effort, libbyKey, cards = [], subs = {}, affiliateTag, rejected = [], blockedNarrators = [], onBlockNarrator, searches = [], onSaveSearch, onDeleteSearch, onLibbyKeyChange, onAdd, onReject, onRejectReason, onLogPicks, onPickOutcome, onLibbyHold, onRate, onToast }) {
  const brand = useBrand();
  const { t, config } = useKind();
  const [q, setQ] = useState("");
  // { headline, note, shown, reserve, checked } or { error, msg, retryable }.
  // shown: the picks on screen. reserve: verified picks held back, which "More
  // recommendations" reveals before asking the model again.
  const [res, setRes] = useState(null);
  const [loading, setLoading] = useState(false);
  // While a search runs: { phase, startedAt, lines, results, total, library }.
  // See SearchProgress.jsx.
  const [progress, setProgress] = useState(null);
  const [added, setAdded] = useState({});
  // Picks added as finished: title -> { id, rating }, for rating them here.
  const [finished, setFinished] = useState({});
  const [libbyStatus, setLibbyStatus] = useState({});
  const [libbySetup, setLibbySetup] = useState(null); // book whose badge was clicked
  const [loadingMore, setLoadingMore] = useState(false);
  const [lastQ, setLastQ] = useState("");
  // Titles turned down in this session, on top of the saved ones.
  const [dismissed, setDismissed] = useState([]);
  // The pick just turned down, while its "why?" row is on screen.
  const [lastRejected, setLastRejected] = useState(null);
  const [profileOpen, setProfileOpen] = useState(false);
  // Limits on what is shown, applied to the catalogue's and the library's own
  // data, never to what the model says about a book.
  const [filters, setFilters] = useState(NO_LIMITS);
  const lengthSteps = config.kind === "ebook" ? [200, 300, 400, 600] : [300, 600, 900, 1200];
  const lengthLabel = (n) => (config.kind === "ebook" ? `${n} pages` : `${n / 60} hours`);
  const rejectedTitles = rejected.map((r) => r.title);
  // The current list, for a search already running when a name is added.
  const blockedNow = useRef(blockedNarrators);
  blockedNow.current = blockedNarrators;
  // Pick title -> its recommendation_events id, once logged.
  const events = useRef(new Map());

  // Record picks as they reach the screen. offset: how many were already there.
  const log = (picks, source, searchId, offset = 0) => {
    if (!onLogPicks || !picks.length) return;
    const rows = picks.map((r, i) => ({
      search_id: searchId, source, rank: offset + i, verified: r.verified !== false,
      title: r.catalog?.title || r.title, author: r.catalog?.author || r.author || null, asin: r.catalog?.asin ?? null,
      model: model || DEFAULT_MODEL, prompt_version: PROMPT_VERSION,
    }));
    Promise.resolve(onLogPicks(rows))
      .then((saved) => (saved ?? []).forEach((e, i) => picks[i] && events.current.set(picks[i].title, e.id)))
      .catch(() => {});
  };
  const outcome = (r, what, bookId = null) => {
    const id = events.current.get(r.title);
    if (id && onPickOutcome) Promise.resolve(onPickOutcome(id, what, bookId)).catch(() => {});
  };

  // A book's availability: at the one library, or the best across the
  // reader's cards, with the card it came from.
  const availabilityOf = (title, author) => (cards.length > 1
    ? libbyAcrossCards(cards, title, author, config.kind).then((best) => ({ ...best.avail, card: best.card }))
    : libbyAvailability(libbyKey, title, author, config.kind));
  const cardKeys = cards.map((c) => c.key).join(",");
  // The set of cards the answers on screen were asked of.
  const askedOf = useRef(cardKeys);

  const shown = res?.shown ?? [];
  const shownKey = shown.map((r) => r.title).join("|");

  // Best-effort availability check at the user's library for each pick.
  useEffect(() => {
    if (!libbyKey || !shown.length) return;
    let cancelled = false;
    // A changed set of cards makes every answer on screen out of date.
    const stale = askedOf.current !== cardKeys;
    if (stale) { askedOf.current = cardKeys; setLibbyStatus({}); }
    for (const r of shown) {
      if (!stale && libbyStatus[r.title]) continue;
      availabilityOf(r.title, r.author)
        .then((status) => !cancelled && setLibbyStatus((m) => ({ ...m, [r.title]: status })))
        .catch(() => {});
    }
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [libbyKey, cardKeys, shownKey]);

  const owned = useMemo(() => [...books, ...flattenBooks(books)], [books]);
  const lovedAuthors = useMemo(
    () => [...new Set(books.filter((b) => b.loved || Number(b.rating) >= 5).map((b) => b.author).filter(Boolean))],
    [books]);
  const secondary = fieldWithRole(config, "secondaryCreator");
  // Read by a named narrator: the limit as typed, and the narrators already on
  // the shelf (most books first) to pick from.
  const narrator = secondary ? filters.narrator.trim() : "";
  const knownNarrators = useMemo(() => {
    if (!secondary) return [];
    const count = new Map();
    for (const b of owned) for (const n of creditNames(b[secondary.key])) count.set(n, (count.get(n) ?? 0) + 1);
    return [...count].sort((a, b) => b[1] - a[1]).slice(0, NARRATOR_HINTS).map(([n]) => n);
  }, [owned, secondary]);
  // The catalogue's own list of what they have read, kept for the last name
  // asked about. null when the catalogue didn't answer.
  const listing = useRef({ name: "", reply: null });
  const listedFor = async (name) => {
    if (listing.current.name !== name || !listing.current.reply) {
      listing.current = { name, reply: await browseBy("narrator", name, config.kind, NARRATOR_TITLES).catch(() => null) };
    }
    return listing.current.reply;
  };

  // The model's candidates, checked against the catalogue and stripped of
  // anything owned or turned down. Returns { checked, picks }.
  // report: called with what to merge into the search-progress state.
  const screen = async (candidates, alsoSkip = [], report = () => {}) => {
    const excluded = makeExcluder({ owned, rejected: [...rejectedTitles, ...dismissed, ...alsoSkip], blockedNarrators });
    const fresh = candidates.filter((r) => !excluded(r));
    const results = [];
    report({ phase: "checking", total: fresh.length, results });
    const readByThem = makeNarratorBlock(narrator ? [narrator] : []);
    // With a narrator named, only their editions can match. Their own list is
    // looked in first: a plain search may not return their edition at all.
    const search = !narrator ? searchBooks : async (query, limit, kind) => {
      const pick = fresh.find((r) => `${r.title} ${r.author ?? ""}`.trim() === query);
      const theirs = listing.current.name === narrator ? listing.current.reply : null;
      if (pick && matchPick(pick, theirs?.results)) return theirs;
      const reply = await searchBooks(query, limit, kind);
      return { ...reply, results: (reply.results ?? []).filter((r) => readByThem(r[secondary.key])) };
    };
    const { checked, picks } = await verifyPicks(fresh, {
      search, kind: config.kind, source: config.metadata.source, blockedNarrators,
      onProgress: ({ pick, found, hit }) => { results.push({ title: hit?.title || pick.title, found, cover_url: hit?.cover_url ?? null }); report({ results: [...results] }); },
    });
    // A series they haven't started is offered from its first book.
    const fromTheStart = checked
      ? await startAtBookOne(picks, { volumes: (asin) => seriesVolumes(asin, config.kind), owned })
      : picks;
    // Again, now that each pick has its catalogue title and id.
    let kept = fromTheStart.filter((r) => !excluded(r));
    // The length and series limits need the catalogue's record; unchecked
    // picks have none, so they pass (and the screen says they're unchecked).
    if (checked) {
      kept = kept.filter((r) => {
        const length = Number(config.effort.of(r.catalog));
        if (filters.maxLength && length > 0 && length > filters.maxLength) return false;
        if (filters.firstOnly && Number(r.catalog.series?.position) > 1) return false;
        // Checked again: a series' first book may have had another narrator.
        if (narrator && !readByThem(r.catalog[secondary.key])) return false;
        return true;
      });
    }
    if (filters.availableNow && libbyKey) {
      report({ phase: "library" });
      const states = await Promise.all(kept.map((r) =>
        availabilityOf(r.title, r.author).catch(() => null)));
      setLibbyStatus((m) => ({ ...m, ...Object.fromEntries(kept.map((r, i) => [r.title, states[i]]).filter(([, st]) => st)) }));
      kept = kept.filter((_, i) => states[i]?.owned && states[i]?.available);
    }
    return { checked, picks: kept };
  };
  // The limits, said to the model too, so its candidates aim at them.
  const limitsText = (theirs = null) => {
    const parts = [];
    if (narrator) parts.push(`an audiobook narrated by ${narrator}`);
    if (filters.maxLength) parts.push(`no longer than ${lengthLabel(filters.maxLength)}`);
    if (filters.firstOnly) parts.push("a standalone or the first book of a series");
    if (filters.availableNow && libbyKey) parts.push("widely held by public libraries");
    if (!parts.length) return "";
    const excluded = makeExcluder({ owned, rejected: [...rejectedTitles, ...dismissed], blockedNarrators });
    const titles = (theirs?.results ?? []).filter((r) => !excluded({ title: r.title, catalog: r })).map((r) => `${r.title} (${r.author})`);
    return `\n\nLimits: each pick must be ${parts.join("; ")}.`
      + (titles.length ? `\nBooks the catalogue lists as narrated by ${narrator}. Prefer the ones that fit: ${titles.join("; ")}.` : "");
  };

  const go = async () => {
    // A narrator alone is enough to ask for.
    const ask = q.trim() || (narrator ? `Audiobooks narrated by ${narrator}` : "");
    if (!ask || loading) return;
    setLoading(true);
    setRes(null);
    setLastQ(ask);
    setLibbyStatus({});
    setLastRejected(null);
    const startedAt = Date.now();
    setProgress({
      phase: "thinking", startedAt, results: [], total: 0, library: !!(filters.availableNow && libbyKey),
      lines: thinkingLines({ books, profileName, ageGroup, rejected, config }),
      covers: waitingCovers(books),
    });
    let theirs = null;
    if (narrator) {
      const refuse = (msg) => { setRes({ error: true, msg, retryable: false }); setProgress(null); setLoading(false); };
      if (makeNarratorBlock(blockedNarrators)(narrator)) return refuse(`You asked never to be suggested books read by ${narrator}. Allow them again in Settings first.`);
      theirs = await listedFor(narrator);
      // The catalogue answered and has nobody by that name: no point asking.
      if (theirs?.source === config.metadata.source && !theirs.results?.length) return refuse(`The catalogue has nothing read by “${narrator}”. Check the spelling, and use their full name.`);
    }
    // Picks reach the screen as the model writes them. Each candidate is
    // checked on its own, in the model's order (best first), and its card
    // appears as soon as the catalogue confirms it.
    const searchId = crypto.randomUUID();
    const reportTo = (patch) => setProgress((p) => p && { ...p, ...patch });
    const found = [];        // verified picks, in order
    const unchecked = [];    // candidates the catalogue did not answer for
    const results = [];      // one per candidate, for the progress row
    const keys = new Set();
    let answered = false, started = false, headline = "", queue = Promise.resolve();
    const onPick = (candidate) => {
      // How long the model took to produce its first candidate paces the next wait.
      if (!started) { started = true; rememberMs(Date.now() - startedAt); }
      // The catalogue lookup starts now, alongside the ones before it; only
      // putting the card on screen waits its turn, so the order stays the
      // model's. Checked one after another, a slow lookup held up every pick
      // behind it.
      const lookup = screen([candidate]);
      lookup.catch(() => {}); // reported below, when its turn comes
      queue = queue.then(async () => {
        const { checked, picks } = await lookup;
        if (!checked) unchecked.push(...picks);
        else answered = true;
        const pick = checked ? picks[0] : null;
        const key = pick && (pick.catalog.asin || pick.catalog.google_id || pick.catalog.title);
        const fresh = !!pick && !keys.has(key) && !makeNarratorBlock(blockedNow.current)(pick.catalog.narrator);
        if (fresh) {
          keys.add(key);
          found.push(pick);
          // Functional, so a pick turned down mid-search stays gone and the
          // next one takes its place.
          setRes((p) => {
            const base = p && !p.error ? p : { headline, note: "", checked: true, searchId, shown: [], reserve: [] };
            return base.shown.length < DEFAULT_PICKS
              ? { ...base, headline, shown: [...base.shown, pick] }
              : { ...base, headline, reserve: [...base.reserve, pick] };
          });
        }
        results.push({ title: pick?.catalog.title || candidate.title, found: fresh, cover_url: pick?.catalog.cover_url ?? null });
        reportTo({ phase: "checking", total: Math.max(CANDIDATES, results.length), results: [...results] });
      }).catch((e) => console.error("A pick could not be shown", e)); // one bad pick must not stop the rest
    };
    try {
      const result = await fetchRecommendations({
        books, profileName, ageGroup, query: `${ask}${limitsText(theirs)}`, model, effort, rejected, blockedNarrators, config,
        onPick, onHeadline: (h) => { headline = h; },
      });
      await queue;
      headline = result.headline || headline;
      if (!answered && unchecked.length) {
        // The catalogue answered for none of them: show them, marked unchecked.
        setRes({ headline, note: result.note, checked: false, searchId, shown: unchecked.slice(0, DEFAULT_PICKS), reserve: unchecked.slice(DEFAULT_PICKS) });
        log(unchecked.slice(0, DEFAULT_PICKS), "search", searchId);
      } else {
        setRes((p) => (p && !p.error
          ? { ...p, headline, note: result.note }
          : { headline, note: result.note, checked: true, searchId, shown: [], reserve: [] }));
        log(found.slice(0, DEFAULT_PICKS), "search", searchId);
        if (found.length) {
          Promise.resolve(onSaveSearch?.({ id: searchId, query: ask, filters, headline, picks: found.map((r) => pickForSaving(r, config)) })).catch(() => {});
        }
      }
    } catch (e) {
      await queue;
      const friendly = friendlyAiError(e.message);
      // Picks already on screen stay there; the failure is said beside them.
      if (found.length) onToast?.({ text: friendly.text, isError: true });
      else setRes({ error: true, msg: friendly.text, retryable: friendly.retryable });
    }
    setProgress(null);
    setLoading(false);
  };

  const loadMore = async () => {
    if (loadingMore || !res?.shown) return;
    // Verified picks held back from the last answer come first: no new request.
    if (res.reserve.length) {
      log(res.reserve.slice(0, MORE_PICKS), "search", res.searchId, res.shown.length);
      setRes((p) => ({ ...p, shown: [...p.shown, ...p.reserve.slice(0, MORE_PICKS)], reserve: p.reserve.slice(MORE_PICKS) }));
      return;
    }
    setLoadingMore(true);
    const seen = res.shown.map((r) => r.title);
    try {
      const theirs = narrator ? await listedFor(narrator) : null;
      const result = await fetchRecommendations({
        books, profileName, ageGroup, model, effort, rejected, blockedNarrators, config,
        query: `${lastQ}${limitsText(theirs)}\n\nGive me MORE recommendations for the same request. Do not repeat any of these already-suggested titles: ${seen.join(", ")}.`,
      });
      const { picks } = await screen(result.recommendations, seen);
      const searchId = crypto.randomUUID();
      log(picks.slice(0, MORE_PICKS), "more", searchId);
      setRes((p) => ({ ...p, searchId, shown: [...p.shown, ...picks.slice(0, MORE_PICKS)], reserve: picks.slice(MORE_PICKS) }));
      if (!picks.length) onToast?.({ text: "No new suggestions this round — try refining the search" });
    } catch (e) {
      onToast?.({ text: friendlyAiError(e.message).text, isError: true });
    }
    setLoadingMore(false);
  };

  // A saved search, back on screen: its picks minus anything since added or
  // turned down. Nothing is asked of the model or the catalogue.
  const reopen = (s) => {
    const excluded = makeExcluder({ owned, rejected: [...rejectedTitles, ...dismissed], blockedNarrators });
    const picks = (s.picks ?? []).filter((r) => !excluded(r));
    setQ(s.query);
    setLastQ(s.query);
    setFilters({ ...NO_LIMITS, ...(s.filters ?? {}) });
    setLibbyStatus({});
    setLastRejected(null);
    setRes({ headline: s.headline ?? "", note: "", checked: true, searchId: s.id, shown: picks.slice(0, DEFAULT_PICKS), reserve: picks.slice(DEFAULT_PICKS) });
  };

  // The book to save for a pick: the catalogue's own record when it was
  // verified, otherwise the old best-effort lookup.
  const bookFor = async (r) => {
    if (r.catalog) return resultToBook(r.catalog, config);
    try {
      const { results } = await searchBooks(`${r.title} ${r.author}`, 3, config.kind);
      const hit = results.find((x) => sameTitle(x.title, r.title));
      return hit ? resultToBook(hit, config) : {};
    } catch { return {}; /* metadata is best-effort */ }
  };

  const handleAdd = async (r, status = "wanttoread") => {
    setAdded((a) => ({ ...a, [r.title]: "adding" }));
    const enriched = await bookFor(r);
    try {
      const row = await onAdd({
        author: r.author,
        // The catalogue's genre wins (spread below); the model's is the fallback.
        genre: r.genre || "",
        subgenre: r.subgenre || "",
        status,
        ...recommendationFields(brand),
        year: r.year ? Number(r.year) : null,
        ...enriched,
        title: enriched.title || r.title, // prefer canonical metadata title
      });
      setAdded((a) => ({ ...a, [r.title]: status }));
      if (status === "read" && row?.id) setFinished((m) => ({ ...m, [r.title]: { id: row.id, rating: null } }));
      outcome(r, status === "read" ? "finished" : "added", row?.id ?? null);
    } catch (e) {
      setAdded((a) => ({ ...a, [r.title]: false }));
      onToast?.({ text: `Add failed: ${e.message}`, isError: true });
    }
  };

  // Stars for a pick just added as finished.
  const rate = (r, rating) => {
    const row = finished[r.title];
    if (!row || !onRate) return;
    setFinished((m) => ({ ...m, [r.title]: { ...row, rating } }));
    Promise.resolve(onRate(row.id, rating)).catch((e) => {
      setFinished((m) => ({ ...m, [r.title]: row }));
      onToast?.({ text: `Rating not saved: ${e.message}`, isError: true });
    });
  };

  // "Not for me": off the screen now, and never suggested again.
  const reject = (r) => {
    const title = r.catalog?.title || r.title;
    setDismissed((d) => [...d, title, r.title]);
    setRes((p) => ({ ...p, shown: p.shown.filter((x) => x !== r) }));
    onReject?.(title);
    outcome(r, "rejected");
    setLastRejected({ title, narrators: secondary ? creditNames(r.catalog?.[secondary.key]) : [] });
  };
  const giveReason = (reason) => {
    onRejectReason?.(lastRejected.title, reason);
    // One bad voice can be one book or every book: ask which.
    const isBlocked = makeNarratorBlock(blockedNarrators);
    const names = lastRejected.narrators.filter((n) => !isBlocked(n)).slice(0, BLOCK_CHOICES);
    setLastRejected(reason === NARRATOR_REASON && onBlockNarrator && names.length ? { ...lastRejected, choosing: names } : null);
  };
  // Never this narrator again: saved, and their other picks leave the screen.
  // A pick already added stays, since it is on the shelf now.
  const block = async (name) => {
    if (!(await onBlockNarrator(name))) return;
    const isBlocked = makeNarratorBlock([name]);
    const keep = (r) => added[r.title] || !isBlocked(r.catalog?.narrator);
    setRes((p) => (p?.shown ? { ...p, shown: p.shown.filter(keep), reserve: p.reserve.filter(keep) } : p));
    setLastRejected((l) => {
      const choosing = (l?.choosing ?? []).filter((n) => n !== name);
      return choosing.length ? { ...l, choosing } : null;
    });
  };

  return (
    <div className="mx-auto max-w-2xl space-y-4">
      <p className="text-sm text-zinc-600 dark:text-zinc-400">
        Ask anything — describe a mood, genre, author, or a book you loved and want more of.
      </p>
      <div className="flex gap-2">
        <input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && go()}
          placeholder="What are you looking for?"
          className={inputCls}
        />
        <button onClick={go} disabled={loading} className={btnPrimary}>
          {loading ? <Spinner /> : "Find"}
        </button>
      </div>

      <div data-pick-filters className="flex flex-wrap items-center gap-2 text-xs">
        <select
          aria-label="Longest length" value={filters.maxLength ?? ""}
          onChange={(e) => setFilters((f) => ({ ...f, maxLength: e.target.value ? Number(e.target.value) : null }))}
          className="cursor-pointer rounded-full border border-zinc-300/90 bg-white px-3 py-1.5 font-medium dark:border-zinc-700 dark:bg-zinc-900"
        >
          <option value="">Any length</option>
          {lengthSteps.map((n) => <option key={n} value={n}>Up to {lengthLabel(n)}</option>)}
        </select>
        {secondary && (
          <>
            <input
              type="text" list="known-narrators" aria-label="Narrator" placeholder="Any narrator" maxLength={80}
              value={filters.narrator}
              onChange={(e) => setFilters((f) => ({ ...f, narrator: e.target.value }))}
              onKeyDown={(e) => e.key === "Enter" && go()}
              className={`w-40 rounded-full border px-3 py-1.5 font-medium ${narrator
                ? "border-accent-600 bg-accent-100 text-accent-700 dark:bg-accent-700/20 dark:text-accent-400"
                : "border-zinc-300/90 bg-white dark:border-zinc-700 dark:bg-zinc-900"}`}
            />
            <datalist id="known-narrators">{knownNarrators.map((n) => <option key={n} value={n} />)}</datalist>
          </>
        )}
        {[
          ["firstOnly", "Standalone or first in series", true],
          ["availableNow", cards.length > 1 ? "Available now at one of my libraries" : "Available now at my library", !!libbyKey],
        ].map(([key, label, usable]) => usable && (
          <button
            key={key} type="button" aria-pressed={filters[key]}
            onClick={() => setFilters((f) => ({ ...f, [key]: !f[key] }))}
            className={`cursor-pointer rounded-full border px-3 py-1.5 font-medium ${filters[key]
              ? "border-accent-600 bg-accent-100 text-accent-700 dark:bg-accent-700/20 dark:text-accent-400"
              : "border-zinc-300/90 bg-white dark:border-zinc-700 dark:bg-zinc-900"}`}
          >
            {label}
          </button>
        ))}
      </div>

      {loading && progress && (
        <SearchProgress
          progress={progress} covers={progress.covers} expected={expectedMs()} last={lastMs()}
          catalogue={CATALOGUE_NAMES[config.metadata.source] ?? "the catalogue"}
        />
      )}

      {res?.error && (
        <div className="flex flex-wrap items-center gap-2">
          <p className="text-sm text-red-600 dark:text-red-400">{res.msg}</p>
          {/* Only where retrying can actually help. The one non-retryable case
              is a bad or missing key, and inviting someone to try again against
              that produces the identical failure forever. */}
          {res.retryable && (
            <button onClick={go} disabled={loading} className={`${btnSecondary} !py-1 text-xs`}>
              Try again
            </button>
          )}
        </div>
      )}
      {lastRejected?.choosing && (
        <div data-block-narrator className="flex flex-wrap items-center gap-2 rounded-xl border border-zinc-300/90 bg-zinc-50 px-3 py-2.5 text-sm dark:border-zinc-800 dark:bg-zinc-900/60">
          <span className="text-zinc-600 dark:text-zinc-300">Never suggest books read by</span>
          {lastRejected.choosing.map((name) => (
            <button key={name} onClick={() => block(name)} className={`${btnSecondary} !py-1 text-xs`}>{name}</button>
          ))}
          <button onClick={() => setLastRejected(null)} className="cursor-pointer px-1 text-xs text-zinc-500 hover:underline dark:text-zinc-400">No, just this book</button>
        </div>
      )}
      {lastRejected && !lastRejected.choosing && (
        <div data-reject-reason className="flex flex-wrap items-center gap-2 rounded-xl border border-zinc-300/90 bg-zinc-50 px-3 py-2.5 text-sm dark:border-zinc-800 dark:bg-zinc-900/60">
          <span className="text-zinc-600 dark:text-zinc-300">
            Won't suggest <span className="font-medium">{lastRejected.title}</span> again. Why not?
          </span>
          {REJECT_REASONS.filter((why) => lastRejected.narrators.length || why !== NARRATOR_REASON).map((why) => (
            <button key={why} onClick={() => giveReason(why)} className={`${btnSecondary} !py-1 text-xs`}>{why}</button>
          ))}
          <button onClick={() => setLastRejected(null)} className="cursor-pointer px-1 text-xs text-zinc-500 hover:underline dark:text-zinc-400">Skip</button>
        </div>
      )}
      {res?.headline && <p className="text-base font-bold">{res.headline}</p>}
      {res?.note && <p className="text-sm italic text-zinc-600 dark:text-zinc-400">{res.note}</p>}
      {res?.shown && res.checked === false && shown.length > 0 && (
        <p className="text-sm text-zinc-500 dark:text-zinc-400" data-picks-unchecked>
          The catalogue couldn't be reached, so these picks haven't been checked against it.
        </p>
      )}
      {res?.shown?.length === 0 && <p className="text-sm text-zinc-500 dark:text-zinc-400">No new results found.</p>}

      {shown.map((r) => {
        const c = r.catalog ?? {};
        const title = c.title || r.title;
        const rating = c.public_rating;
        const length = r.catalog ? config.effort.short(c) : null;
        const series = c.series?.title
          ? (c.series.position ? `Book ${c.series.position} of ${c.series.title}` : c.series.title)
          : null;
        const state = added[r.title];
        // Held back until the library has answered (when there is one to
        // ask), so the advice doesn't change a moment after it appears.
        const advice = libbyKey && !libbyStatus[r.title] ? null : bestWay({
          library: libbyKey ? libbyStatus[r.title] : null,
          offer: c.offer ?? null, subs, several: cards.length > 1,
          storeName: config.kind === "ebook" ? "Kindle" : "Audible",
        });
        return (
        <div key={r.title} data-pick className="rounded-xl border border-zinc-300/90 bg-white p-4 shadow-sm dark:border-zinc-800 dark:bg-zinc-900">
          <div className="flex gap-3">
            {r.catalog && <Cover book={{ title, cover_url: c.cover_url }} className="h-24 w-16 shrink-0 sm:h-28 sm:w-[4.75rem]" />}
            <div className="min-w-0 flex-1">
              {/* Phones stack title, details and badges; from sm up they sit side by
                  side as before. At 320px the badges beside the title squeezed it
                  to a word per line and pushed the store link off the card. */}
              <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between sm:gap-3">
                <div className="min-w-0">
                  <span className="block text-base font-semibold sm:inline">{title}</span>
                  <span className="text-sm text-zinc-600 sm:ml-2 dark:text-zinc-400">{c.author || r.author}</span>
                  {(c.year || r.year) && <span className="ml-2 text-xs text-zinc-500 dark:text-zinc-400">{c.year || r.year}</span>}
                  {rating && (
                    <span className="ml-2 inline-flex flex-wrap items-center gap-1 align-middle">
                      <Stars rating={rating.average} size="text-xs" />
                      <span className="whitespace-nowrap text-xs text-zinc-500 dark:text-zinc-400">
                        {rating.average} ({rating.count.toLocaleString()})
                      </span>
                      {rating.polarizing && (
                        <span
                          className="rounded bg-violet-100 px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-violet-700 dark:bg-violet-950 dark:text-violet-300"
                          title={t("recommend.polarizingTitle")}
                        >
                          ⚡ polarizing
                        </span>
                      )}
                    </span>
                  )}
                </div>
                <div className="flex shrink-0 flex-wrap items-center gap-1.5 sm:justify-end">
                  {libbyKey ? (
                    <LibbyBadge status={libbyStatus[r.title]} book={r} libbyKey={libbyKey} onHold={onLibbyHold} />
                  ) : (
                    <button
                      onClick={() => setLibbySetup(r)}
                      className="shrink-0 cursor-pointer rounded-md bg-info-100 px-2.5 py-1.5 text-xs font-bold text-info-700 hover:bg-info-200 dark:bg-info-950 dark:text-info-400 dark:hover:bg-info-900"
                    >
                      LIBBY ↗
                    </button>
                  )}
                  <a
                    href={config.links.store(r, affiliateTag)}
                    target="_blank" rel="noopener noreferrer"
                    className="shrink-0 rounded-md bg-accent-100 px-2.5 py-1.5 text-xs font-bold text-accent-700 hover:bg-accent-200 dark:bg-accent-700/20 dark:text-accent-400 dark:hover:bg-accent-700/40"
                  >
                    {t("links.storeButton")}
                  </a>
                </div>
              </div>
              {(series || length || (secondary && c[secondary.key])) && (
                <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400" data-pick-details>
                  {[series, length, secondary && c[secondary.key] ? `${secondary.label}: ${c[secondary.key]}` : null].filter(Boolean).join(" · ")}
                </p>
              )}
            </div>
          </div>
          <BestWayLine advice={state ? null : advice} className="mt-2" />
          <p className="mt-3 text-sm text-zinc-700 dark:text-zinc-200">{r.why}</p>
          {r.instead_of && (
            <p data-pick-start-here className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">
              Suggested for <span className="font-medium">{r.instead_of.title}</span>, book {r.instead_of.position} of this series. This is where it starts.
            </p>
          )}
          {r.similarity && <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">↔ {r.similarity}</p>}
          {c.description && <p className="mt-2 line-clamp-3 text-sm text-zinc-500 dark:text-zinc-400">{c.description}</p>}
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <a
                href={`https://www.goodreads.com/search?q=${encodeURIComponent(`${r.title} ${r.author}`)}`}
                target="_blank" rel="noopener noreferrer" className={`${btnSecondary} whitespace-nowrap`}
              >
                <BookOpen className="h-4 w-4" /> Goodreads
              </a>
              {!state && (
                <>
                  <button onClick={() => reject(r)} className={`${btnSecondary} whitespace-nowrap`}>
                    <ThumbsDown className="h-4 w-4" /> Not for me
                  </button>
                  <button onClick={() => handleAdd(r, "read")} className={`${btnSecondary} whitespace-nowrap`}>
                    <Check className="h-4 w-4" /> Already finished
                  </button>
                </>
              )}
            </div>
            {state === "wanttoread" || state === "read" ? (
              <span className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm font-semibold text-emerald-600">
                ✓ {state === "read" ? "Added as finished" : "Added"}
                {state === "read" && finished[r.title] && onRate && (
                  <span data-pick-rate className="flex items-center gap-1.5 font-normal text-zinc-600 dark:text-zinc-300">
                    {finished[r.title].rating ? "Your rating" : "Rate it"}
                    <Stars rating={finished[r.title].rating} onChange={(v) => rate(r, v)} size="text-xl" />
                  </span>
                )}
              </span>
            ) : state === "adding" ? (
              <Spinner className="h-4 w-4 text-zinc-500 dark:text-zinc-400" />
            ) : (
              <button onClick={() => handleAdd(r)} className={`${btnPrimary} w-full whitespace-nowrap min-[360px]:w-auto min-[360px]:flex-1 sm:flex-none`}>
                <Plus className="h-4 w-4" /> {t("recommend.addWant")}
              </button>
            )}
          </div>
        </div>
        );
      })}

      {shown.length > 0 && !loading && (
        <button onClick={loadMore} disabled={loadingMore} className={`${btnSecondary} w-full`}>
          {loadingMore ? <><Spinner /> Finding more…</> : "More recommendations"}
        </button>
      )}

      {libbySetup && (
        <LibbySetupDialog
          book={libbySetup}
          onSave={(code) => { onLibbyKeyChange?.(code); setLibbySetup(null); onToast?.({ text: "Libby library saved — checking availability" }); }}
          onClose={() => setLibbySetup(null)}
        />
      )}

      {searches.length > 0 && (
        <div data-saved-searches className="rounded-xl border border-zinc-300/90 bg-white p-4 dark:border-zinc-800 dark:bg-zinc-900">
          <div className="mb-2 text-xs font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">Your recent searches</div>
          <ul className="divide-y divide-zinc-100 dark:divide-zinc-800">
            {searches.map((s) => (
              <li key={s.id} className="flex items-center gap-2 py-1.5">
                <button onClick={() => reopen(s)} className="min-w-0 flex-1 cursor-pointer text-left text-sm hover:underline">
                  <span className="block truncate">{s.query}</span>
                  <span className="text-xs text-zinc-500 dark:text-zinc-400">
                    {new Date(s.created_at).toLocaleDateString()} · {(s.picks ?? []).length} picks
                  </span>
                </button>
                <button
                  onClick={() => onDeleteSearch?.(s.id)} aria-label={`Forget the search: ${s.query}`}
                  className="shrink-0 cursor-pointer rounded-md px-2 py-1 text-xs text-zinc-500 hover:bg-zinc-100 dark:text-zinc-400 dark:hover:bg-zinc-800"
                >
                  Forget
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}

      <Discover books={books} ageGroup={ageGroup} rejected={rejected} blockedNarrators={blockedNarrators} onAdd={onAdd} onReject={onReject} />

      {/* Exactly what the model is told about this reader, word for word. */}
      <div className="rounded-xl border border-zinc-300/90 bg-white dark:border-zinc-800 dark:bg-zinc-900">
        <button
          onClick={() => setProfileOpen((o) => !o)} aria-expanded={profileOpen}
          className="flex w-full cursor-pointer items-center justify-between px-4 py-3 text-left text-xs font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400"
        >
          What the recommender knows about you
          <span aria-hidden="true">{profileOpen ? "−" : "+"}</span>
        </button>
        {profileOpen && (
          <div className="border-t border-zinc-100 px-4 py-3 dark:border-zinc-800">
            <p className="mb-2 text-sm text-zinc-600 dark:text-zinc-400">
              This is sent with every request, word for word, and nothing else about you is. It is built from your
              ratings, statuses, tags and the picks you turned down. Your notes are never included.
            </p>
            <pre data-taste-profile className="max-h-96 overflow-auto whitespace-pre-wrap break-words rounded-lg bg-zinc-50 p-3 text-xs text-zinc-700 dark:bg-zinc-950 dark:text-zinc-300">
              {tasteBlockFor({ books, profileName, ageGroup, rejected, blockedNarrators, config })}
            </pre>
          </div>
        )}
      </div>

      {lovedAuthors.length > 0 && (
        <div className="rounded-xl border border-zinc-300/90 bg-white p-4 dark:border-zinc-800 dark:bg-zinc-900">
          <div className="mb-2 text-xs font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">Loved authors</div>
          <div className="flex flex-wrap gap-1.5">
            {lovedAuthors.map((a) => (
              <span key={a} className="rounded-md bg-violet-100 px-2 py-0.5 text-xs font-medium text-violet-700 dark:bg-violet-950 dark:text-violet-300">
                {a}
              </span>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
