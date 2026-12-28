// The Recommend tab's shelves: next in your series, more by authors you rate
// well, more read by narrators you rate well. Built from the library and the
// catalogue's own listings (src/lib/shelves.js); no model is involved, so they
// are there for readers who would rather not ask one.
import { useState, useEffect, useMemo, memo } from "react";
import { Cover, Stars, Spinner } from "./shared.jsx";
import { browseBy, resultToBook } from "../lib/metadata.js";
import { flattenBooks } from "../lib/bookUtils.js";
import { makeExcluder } from "../lib/recommend.js";
import { nextInSeries, shelfCreators, shelfGenres, shelfPicks, SHELF_BOOKS } from "../lib/shelves.js";
import { useKind } from "../kinds/KindContext.jsx";
import { Plus, ThumbsDown, Check } from "lucide-react";

// Catalogue listings are the same for everyone and change slowly; keep them
// for the session so switching tabs doesn't ask again.
const listings = new Map();
function listing(by, name, kind) {
  const key = `${kind}:${by}:${name.toLowerCase()}`;
  if (!listings.has(key)) {
    listings.set(key, browseBy(by, name, kind).catch((e) => { listings.delete(key); throw e; }));
  }
  return listings.get(key);
}

function Tile({ book, sub, action }) {
  const { config } = useKind();
  const rating = book.public_rating;
  return (
    <div data-shelf-book className="flex w-28 shrink-0 flex-col sm:w-32">
      <Cover book={book} className="aspect-square w-full" />
      <div className="mt-1.5 line-clamp-2 text-xs font-semibold leading-snug">{book.title}</div>
      <div className="truncate text-[11px] text-zinc-500 dark:text-zinc-400">{sub ?? book.author}</div>
      <div className="flex items-center gap-1 text-[11px] text-zinc-500 dark:text-zinc-400">
        {rating && <><Stars rating={rating.average} size="text-[10px]" /> {rating.average}</>}
        {config.effort.short(book) && <span className="truncate">{rating ? "· " : ""}{config.effort.short(book)}</span>}
      </div>
      {action && <div className="mt-1.5 flex gap-1">{action}</div>}
    </div>
  );
}

function Shelf({ title, children }) {
  return (
    <div data-shelf>
      <div className="mb-2 text-xs font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">{title}</div>
      <div className="flex gap-3 overflow-x-auto pb-2">{children}</div>
    </div>
  );
}

const shelfTitle = (by, name) => (by === "genre" ? `Well loved in ${name}` : `${by === "narrator" ? "More read by" : "More by"} ${name}`);

// One author's, narrator's or genre's shelf, loaded from the catalogue. Renders nothing
// when the listing is empty, fails, or holds only books already on the shelf.
function CreatorShelf({ by, name, ageGroup, excluded, onAdd, onReject }) {
  const { t, config } = useKind();
  const [results, setResults] = useState(null);
  const [done, setDone] = useState({}); // title -> "adding" | "added" | "gone"

  useEffect(() => {
    let cancelled = false;
    listing(by, name, config.kind)
      .then((r) => !cancelled && setResults(r.results ?? []))
      .catch(() => !cancelled && setResults([]));
    return () => { cancelled = true; };
  }, [by, name, config.kind]);

  if (!results) return <Shelf title={shelfTitle(by, name)}><Spinner className="h-4 w-4 text-zinc-400" /></Shelf>;
  const picks = shelfPicks(results.filter((r) => done[r.title] !== "gone"), (p) => done[p.title] !== "added" && done[p.title] !== "adding" && excluded(p), SHELF_BOOKS, ageGroup);
  if (!picks.length) return null;

  const add = async (r) => {
    setDone((d) => ({ ...d, [r.title]: "adding" }));
    try {
      await onAdd({ status: "wanttoread", ...resultToBook(r, config) });
      setDone((d) => ({ ...d, [r.title]: "added" }));
    } catch {
      setDone((d) => ({ ...d, [r.title]: undefined }));
    }
  };
  const btn = "flex cursor-pointer items-center gap-1 rounded-md border border-zinc-300/90 px-1.5 py-1 text-[11px] font-medium hover:bg-zinc-50 dark:border-zinc-700 dark:hover:bg-zinc-800";

  return (
    <Shelf title={shelfTitle(by, name)}>
      {picks.map((r) => (
        <Tile
          key={r.asin || r.google_id || r.title} book={r}
          sub={by !== "author" ? r.author : (r.series?.title ? `${r.series.title}${r.series.position ? ` #${r.series.position}` : ""}` : r.author)}
          action={done[r.title] === "added" ? (
            <span className="flex items-center gap-1 text-[11px] font-semibold text-emerald-600"><Check className="h-3 w-3" /> Added</span>
          ) : done[r.title] === "adding" ? <Spinner className="h-3.5 w-3.5 text-zinc-400" /> : (
            <>
              <button onClick={() => add(r)} className={btn} aria-label={`${t("recommend.addWant")}: ${r.title}`}><Plus className="h-3 w-3" /> Want</button>
              <button onClick={() => { setDone((d) => ({ ...d, [r.title]: "gone" })); onReject?.(r.title); }} className={btn} aria-label={`Not for me: ${r.title}`}><ThumbsDown className="h-3 w-3" /></button>
            </>
          )}
        />
      ))}
    </Shelf>
  );
}

// Memoised, and its lists worked out once per library change: the Recommend tab
// re-renders on every keystroke in the search box and every pick that streams
// in, and none of that changes what is on these shelves.
function Discover({ books, ageGroup, rejected = [], blockedNarrators = [], onAdd, onReject }) {
  const { config } = useKind();
  const { next, authors, narrators, genres } = useMemo(
    () => ({ next: nextInSeries(books), ...shelfCreators(books, config, blockedNarrators), genres: shelfGenres(books, config) }),
    [books, config, blockedNarrators]);
  const excluded = useMemo(
    () => makeExcluder({ owned: [...books, ...flattenBooks(books)], rejected: rejected.map((r) => r.title), blockedNarrators }),
    [books, rejected, blockedNarrators]);
  if (!next.length && !authors.length && !narrators.length && !genres.length) return null;

  return (
    <div data-discover className="space-y-4 rounded-xl border border-zinc-300/90 bg-white p-4 dark:border-zinc-800 dark:bg-zinc-900">
      <p className="text-sm text-zinc-600 dark:text-zinc-400">
        From your shelf and the catalogue. No AI is used for these.
      </p>
      {next.length > 0 && (
        <Shelf title="Next in your series">
          {next.map(({ series, book }) => (
            <Tile key={`${series}:${book.title}`} book={book} sub={`${series}${book.series_position ? ` #${book.series_position}` : ""}`} />
          ))}
        </Shelf>
      )}
      {authors.map((name) => <CreatorShelf key={`a:${name}`} by="author" name={name} ageGroup={ageGroup} excluded={excluded} onAdd={onAdd} onReject={onReject} />)}
      {narrators.map((name) => <CreatorShelf key={`n:${name}`} by="narrator" name={name} ageGroup={ageGroup} excluded={excluded} onAdd={onAdd} onReject={onReject} />)}
      {/* Audible best sellers that at least a thousand listeners rated 4.4 or higher. */}
      {genres.map((name) => <CreatorShelf key={`g:${name}`} by="genre" name={name} ageGroup={ageGroup} excluded={excluded} onAdd={onAdd} onReject={onReject} />)}
    </div>
  );
}

export default memo(Discover);
