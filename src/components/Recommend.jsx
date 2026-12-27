// AI recommendation tab: free-text search against Claude, grounded in the
// reader's taste profile (src/lib/tasteProfile.js). The model's candidates are
// checked against the catalogue before any is shown (src/lib/recommend.js), so
// every card carries the catalogue's cover, narrator, length, series and
// rating. With a Libby library code configured, each pick also shows live
// library availability. "Not for me" is remembered and fed back into the
// profile.
import { useState, useEffect } from "react";
import { Dialog, Spinner, Stars, Cover, btnPrimary, btnSecondary, inputCls, labelCls } from "./shared.jsx";
import { fetchRecommendations, friendlyAiError, DEFAULT_PICKS } from "../lib/ai.js";
import { verifyPicks, makeExcluder } from "../lib/recommend.js";
import { searchBooks, resultToBook, libbyAvailability } from "../lib/metadata.js";
import { flattenBooks, libbySearchUrl, sameTitle } from "../lib/bookUtils.js";
import { fieldWithRole } from "../kinds/fields.js";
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
function LibbyBadge({ status, book, libbyKey, onHold }) {
  const { config } = useKind();
  if (!status) return null;
  const base = "shrink-0 rounded-md px-2.5 py-1.5 text-xs font-bold";
  const href = libbySearchUrl(book, libbyKey, config.libby.searchSegment);
  // Suggest the wait Libby already reported, rounded up to whole weeks — and
  // nothing at all when it is on the shelf, since there is no wait to record.
  const click = () => onHold?.(book, suggestedHoldWeeks(status));
  if (!status.owned)
    return <span className={`${base} bg-zinc-100 text-zinc-400 dark:bg-zinc-800 dark:text-zinc-500`}>NOT ON LIBBY</span>;
  if (status.available)
    return <a href={href} target="_blank" rel="noopener noreferrer" onClick={click} className={`${base} bg-emerald-100 text-emerald-700 hover:bg-emerald-200 dark:bg-emerald-950 dark:text-emerald-400 dark:hover:bg-emerald-900`}>LIBBY ✓ AVAILABLE</a>;
  return (
    <a href={href} target="_blank" rel="noopener noreferrer" onClick={click} className={`${base} bg-info-100 text-info-700 hover:bg-info-200 dark:bg-info-950 dark:text-info-400 dark:hover:bg-info-900`}>
      LIBBY · {status.waitDays != null ? `~${status.waitDays}d wait` : `${status.holds} holds`}
    </a>
  );
}

// How many picks "More recommendations" reveals at a time.
const MORE_PICKS = 5;

export default function Recommend({ books, profileName, ageGroup, model, libbyKey, affiliateTag, rejected = [], onLibbyKeyChange, onAdd, onReject, onLibbyHold, onToast }) {
  const brand = useBrand();
  const { t, config } = useKind();
  const [q, setQ] = useState("");
  // { headline, note, shown, reserve, checked } or { error, msg, retryable }.
  // shown: the picks on screen. reserve: verified picks held back, which "More
  // recommendations" reveals before asking the model again.
  const [res, setRes] = useState(null);
  const [loading, setLoading] = useState(false);
  const [added, setAdded] = useState({});
  const [libbyStatus, setLibbyStatus] = useState({});
  const [libbySetup, setLibbySetup] = useState(null); // book whose badge was clicked
  const [loadingMore, setLoadingMore] = useState(false);
  const [lastQ, setLastQ] = useState("");
  // Titles turned down in this session, on top of the saved ones.
  const [dismissed, setDismissed] = useState([]);

  const shown = res?.shown ?? [];
  const shownKey = shown.map((r) => r.title).join("|");

  // Best-effort availability check at the user's library for each pick.
  useEffect(() => {
    if (!libbyKey || !shown.length) return;
    let cancelled = false;
    for (const r of shown) {
      if (libbyStatus[r.title]) continue;
      libbyAvailability(libbyKey, r.title, r.author, config.kind)
        .then((status) => !cancelled && setLibbyStatus((m) => ({ ...m, [r.title]: status })))
        .catch(() => {});
    }
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [libbyKey, shownKey]);

  const owned = [...books, ...flattenBooks(books)];
  const lovedAuthors = [...new Set(books.filter((b) => b.loved || Number(b.rating) >= 5).map((b) => b.author).filter(Boolean))];
  const secondary = fieldWithRole(config, "secondaryCreator");

  // The model's candidates, checked against the catalogue and stripped of
  // anything owned or turned down. Returns { checked, picks }.
  const screen = async (candidates, alsoSkip = []) => {
    const excluded = makeExcluder({ owned, rejected: [...rejected, ...dismissed, ...alsoSkip] });
    const fresh = candidates.filter((r) => !excluded(r));
    const { checked, picks } = await verifyPicks(fresh, { search: searchBooks, kind: config.kind, source: config.metadata.source });
    // Again, now that each pick has its catalogue title and id.
    return { checked, picks: picks.filter((r) => !excluded(r)) };
  };

  const go = async () => {
    if (!q.trim() || loading) return;
    setLoading(true);
    setRes(null);
    setLastQ(q);
    setLibbyStatus({});
    try {
      const result = await fetchRecommendations({ books, profileName, ageGroup, query: q, model, rejected: [...rejected, ...dismissed], config });
      const { checked, picks } = await screen(result.recommendations);
      setRes({
        headline: result.headline, note: result.note, checked,
        shown: picks.slice(0, DEFAULT_PICKS), reserve: picks.slice(DEFAULT_PICKS),
      });
    } catch (e) {
      const friendly = friendlyAiError(e.message);
      setRes({ error: true, msg: friendly.text, retryable: friendly.retryable });
    }
    setLoading(false);
  };

  const loadMore = async () => {
    if (loadingMore || !res?.shown) return;
    // Verified picks held back from the last answer come first: no new request.
    if (res.reserve.length) {
      setRes((p) => ({ ...p, shown: [...p.shown, ...p.reserve.slice(0, MORE_PICKS)], reserve: p.reserve.slice(MORE_PICKS) }));
      return;
    }
    setLoadingMore(true);
    const seen = res.shown.map((r) => r.title);
    try {
      const result = await fetchRecommendations({
        books, profileName, ageGroup, model, rejected: [...rejected, ...dismissed], config,
        query: `${lastQ}\n\nGive me MORE recommendations for the same request. Do not repeat any of these already-suggested titles: ${seen.join(", ")}.`,
      });
      const { picks } = await screen(result.recommendations, seen);
      setRes((p) => ({ ...p, shown: [...p.shown, ...picks.slice(0, MORE_PICKS)], reserve: picks.slice(MORE_PICKS) }));
      if (!picks.length) onToast?.({ text: "No new suggestions this round — try refining the search" });
    } catch (e) {
      onToast?.({ text: friendlyAiError(e.message).text, isError: true });
    }
    setLoadingMore(false);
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
      await onAdd({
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
    } catch (e) {
      setAdded((a) => ({ ...a, [r.title]: false }));
      onToast?.({ text: `Add failed: ${e.message}`, isError: true });
    }
  };

  // "Not for me": off the screen now, and never suggested again.
  const reject = (r) => {
    const title = r.catalog?.title || r.title;
    setDismissed((d) => [...d, title, r.title]);
    setRes((p) => ({ ...p, shown: p.shown.filter((x) => x !== r) }));
    onReject?.(title);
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
          <p className="mt-3 text-sm text-zinc-700 dark:text-zinc-200">{r.why}</p>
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
              <span className="text-sm font-semibold text-emerald-600">✓ {state === "read" ? "Added as finished" : "Added"}</span>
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

      {shown.length > 0 && (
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
