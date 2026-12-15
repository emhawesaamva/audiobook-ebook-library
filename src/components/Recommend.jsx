// AI recommendation tab: free-text search against Claude, grounded in the
// profile's loved books/authors/genres. Accepted picks are enriched with
// real metadata (cover, narrator, duration) before saving. With a Libby
// library code configured, each pick also shows live library availability.
import { useState, useEffect } from "react";
import { Dialog, Spinner, Stars, btnPrimary, btnSecondary, inputCls, labelCls } from "./shared.jsx";
import { fetchRecommendations, friendlyAiError } from "../lib/ai.js";
import { searchBooks, resultToBook, libbyAvailability } from "../lib/metadata.js";
import { flattenBooks, libbySearchUrl, sameTitle } from "../lib/bookUtils.js";
import { suggestedHoldWeeks } from "../lib/libbyStatus.js";
import { BookOpen, Plus } from "lucide-react";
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

export default function Recommend({ books, profileName, ageGroup, model, libbyKey, affiliateTag, onLibbyKeyChange, onAdd, onLibbyHold, onToast }) {
  const brand = useBrand();
  const { t, config } = useKind();
  const [q, setQ] = useState("");
  const [res, setRes] = useState(null);
  const [loading, setLoading] = useState(false);
  const [added, setAdded] = useState({});
  const [libbyStatus, setLibbyStatus] = useState({});
  const [libbySetup, setLibbySetup] = useState(null); // book whose badge was clicked
  const [loadingMore, setLoadingMore] = useState(false);
  const [lastQ, setLastQ] = useState("");

  // Best-effort availability check at the user's library for each pick.
  useEffect(() => {
    if (!libbyKey || !res?.recommendations?.length) return;
    let cancelled = false;
    setLibbyStatus({});
    for (const r of res.recommendations) {
      libbyAvailability(libbyKey, r.title, r.author, config.kind)
        .then((status) => !cancelled && setLibbyStatus((m) => ({ ...m, [r.title]: status })))
        .catch(() => {});
    }
    return () => { cancelled = true; };
  }, [libbyKey, res]);

  // Public Audible star ratings per pick — catalog API, no AI involved.
  const [publicRatings, setPublicRatings] = useState({});
  useEffect(() => {
    if (!res?.recommendations?.length) return;
    let cancelled = false;
    for (const r of res.recommendations) {
      if (publicRatings[r.title]) continue;
      searchBooks(`${r.title} ${r.author}`, 3, config.kind)
        .then(({ results }) => {
          if (cancelled) return;
          const hit = results.find((x) => sameTitle(x.title, r.title)) ?? results[0];
          if (hit?.public_rating) setPublicRatings((m) => ({ ...m, [r.title]: hit.public_rating }));
        })
        .catch(() => {});
    }
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [res]);
  // Fuzzy "already in the library" check: catches subtitle/punctuation/article
  // variants ("Project Hail Mary: A Novel" vs "Project Hail Mary").
  const libraryTitles = [...books, ...flattenBooks(books)].map((b) => b.title);
  const inLibrary = (title) => libraryTitles.some((t) => sameTitle(t, title));
  const lovedAuthors = [...new Set(books.filter((b) => b.loved || Number(b.rating) >= 5).map((b) => b.author).filter(Boolean))];

  const go = async () => {
    if (!q.trim() || loading) return;
    setLoading(true);
    setRes(null);
    setLastQ(q);
    try {
      const result = await fetchRecommendations({ books, profileName, ageGroup, query: q, model });
      result.recommendations = result.recommendations.filter((r) => !inLibrary(r.title));
      setRes(result);
    } catch (e) {
      const friendly = friendlyAiError(e.message);
      setRes({ error: true, msg: friendly.text, retryable: friendly.retryable });
    }
    setLoading(false);
  };

  const loadMore = async () => {
    if (loadingMore || !res?.recommendations) return;
    setLoadingMore(true);
    const shown = res.recommendations.map((r) => r.title);
    try {
      const result = await fetchRecommendations({
        books, profileName, ageGroup, model,
        query: `${lastQ}\n\nGive me 5 MORE recommendations for the same request. Do not repeat any of these already-suggested titles: ${shown.join(", ")}.`,
      });
      const fresh = result.recommendations.filter(
        (r) => !inLibrary(r.title) && !shown.some((t) => sameTitle(t, r.title))
      );
      setRes((p) => ({ ...p, recommendations: [...p.recommendations, ...fresh] }));
      if (!fresh.length) onToast?.({ text: "No new suggestions this round — try refining the search" });
    } catch (e) {
      onToast?.({ text: friendlyAiError(e.message).text, isError: true });
    }
    setLoadingMore(false);
  };

  const handleAdd = async (r) => {
    setAdded((a) => ({ ...a, [r.title]: "adding" }));
    let enriched = {};
    try {
      const { results } = await searchBooks(`${r.title} ${r.author}`, 3, config.kind);
      const hit = results.find((x) => x.title.toLowerCase().includes(r.title.toLowerCase().slice(0, 20)));
      if (hit) enriched = resultToBook(hit, config);
    } catch { /* metadata is best-effort */ }
    try {
      await onAdd({
        author: r.author,
        genre: r.genre || "Science Fiction",
        subgenre: r.subgenre || "",
        status: "wanttoread",
        ...recommendationFields(brand),
        year: r.year ? Number(r.year) : null,
        ...enriched,
        title: enriched.title || r.title, // prefer canonical metadata title
      });
      setAdded((a) => ({ ...a, [r.title]: true }));
    } catch (e) {
      setAdded((a) => ({ ...a, [r.title]: false }));
      onToast?.({ text: `Add failed: ${e.message}`, isError: true });
    }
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
      {res?.recommendations?.length === 0 && <p className="text-sm text-zinc-500 dark:text-zinc-400">No new results found.</p>}

      {res?.recommendations?.map((r, i) => (
        <div key={i} className="rounded-xl border border-zinc-300/90 bg-white p-4 shadow-sm dark:border-zinc-800 dark:bg-zinc-900">
          {/* Phones stack title, details and badges; from sm up they sit side by
              side as before. At 320px the badges beside the title squeezed it
              to a word per line and pushed the store link off the card. */}
          <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between sm:gap-3">
            <div className="min-w-0">
              <span className="block text-base font-semibold sm:inline">{r.title}</span>
              <span className="text-sm text-zinc-600 sm:ml-2 dark:text-zinc-400">{r.author}</span>
              {r.year && <span className="ml-2 text-xs text-zinc-500 dark:text-zinc-400">{r.year}</span>}
              {publicRatings[r.title] && (
                <span className="ml-2 inline-flex flex-wrap items-center gap-1 align-middle">
                  <Stars rating={publicRatings[r.title].average} size="text-xs" />
                  <span className="whitespace-nowrap text-xs text-zinc-500 dark:text-zinc-400">
                    {publicRatings[r.title].average} ({publicRatings[r.title].count.toLocaleString()})
                  </span>
                  {publicRatings[r.title].polarizing && (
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
          <p className="mt-2 text-sm text-zinc-600 dark:text-zinc-300">{r.why}</p>
          {r.similarity && <p className="mt-2 text-xs text-zinc-500 dark:text-zinc-400">↔ {r.similarity}</p>}
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
            <a
              href={`https://www.goodreads.com/search?q=${encodeURIComponent(`${r.title} ${r.author}`)}`}
              target="_blank" rel="noopener noreferrer" className={`${btnSecondary} w-full whitespace-nowrap min-[360px]:w-auto min-[360px]:flex-1 sm:flex-none`}
            >
              <BookOpen className="h-4 w-4" /> Goodreads
            </a>
            {added[r.title] === true ? (
              <span className="text-sm font-semibold text-emerald-600">✓ Added</span>
            ) : added[r.title] === "adding" ? (
              <Spinner className="h-4 w-4 text-zinc-500 dark:text-zinc-400" />
            ) : (
              <button onClick={() => handleAdd(r)} className={`${btnPrimary} w-full whitespace-nowrap min-[360px]:w-auto min-[360px]:flex-1 sm:flex-none`}>
                <Plus className="h-4 w-4" /> {t("recommend.addWant")}
              </button>
            )}
          </div>
        </div>
      ))}

      {res?.recommendations?.length > 0 && (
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
