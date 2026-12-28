// Holds tab: every book with a recorded Libby hold, soonest first, grouped by
// weeks remaining. Editing or clearing a hold lives only here — the rest of the
// app just records them.
import { Cover, StatusChip } from "./shared.jsx";
import {
  getStatus, hasHold, holdWeeksLeft, holdGroupLabel, libbySearchUrl,
} from "../lib/bookUtils.js";
import { bridgePicks, holdBudget, holdLikelyReady } from "../lib/holdQueue.js";
import { Clock, Pencil, Library, BookCheck } from "lucide-react";
import { useKind } from "../kinds/KindContext.jsx";

const days = (n) => `${n} day${n === 1 ? "" : "s"}`;

// What to do about the queue: slots left on the card, which waits to join
// next, and what is on the shelf now that fits before the next hold lands.
// All of it is worked out from the library (src/lib/holdQueue.js); nothing is
// asked of a model.
function QueuePanel({ books, libbyKey, holdLimit, onHoldLimit }) {
  const { config } = useKind();
  const budget = holdBudget(books, holdLimit);
  const bridge = bridgePicks(books, config);
  const link = (book) => libbySearchUrl(book, libbyKey, config.libby.searchSegment);
  const unit = config.kind === "ebook" ? "pages" : "minutes";
  const row = "flex items-center gap-2 py-1 text-sm";

  return (
    <div data-hold-queue className="mb-4 space-y-3 rounded-xl border border-zinc-300/90 bg-white p-3 text-sm dark:border-zinc-800 dark:bg-zinc-900">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1" data-hold-budget>
        <span className="font-semibold">
          {budget.limit == null
            ? `${budget.used} hold${budget.used === 1 ? "" : "s"} recorded`
            : `${budget.used} of ${budget.limit} holds used · ${budget.left} left`}
        </span>
        <label className="ml-auto flex items-center gap-1.5 text-xs text-zinc-500 dark:text-zinc-400">
          My card allows
          <input
            key={budget.limit ?? "unset"} type="number" min="1" max="99" inputMode="numeric" aria-label="Holds my library card allows"
            defaultValue={budget.limit ?? ""} placeholder="?"
            onBlur={(e) => {
              const n = Math.floor(Number(e.target.value));
              const next = n > 0 && n < 100 ? n : null;
              if (next !== budget.limit) onHoldLimit?.(next);
            }}
            className="w-14 rounded-md border border-zinc-300/90 bg-white px-1.5 py-1 text-center text-sm dark:border-zinc-700 dark:bg-zinc-900"
          />
          holds
        </label>
      </div>

      {budget.worth.length > 0 && (
        <div data-hold-worth>
          <div className="text-xs font-semibold uppercase tracking-wide text-zinc-500 dark:text-zinc-400">
            Worth a hold next (longest waits first)
          </div>
          {budget.worth.map((b) => (
            <div key={b.id ?? b.title} className={row}>
              <a href={link(b)} target="_blank" rel="noopener noreferrer" className="min-w-0 flex-1 truncate font-medium hover:underline">{b.title}</a>
              <span className="shrink-0 text-xs text-zinc-500 dark:text-zinc-400">
                {b.libby_wait_days != null ? `about ${days(Number(b.libby_wait_days))} if placed now` : "all copies out"}
              </span>
            </div>
          ))}
        </div>
      )}
      {budget.limit != null && budget.left === 0 && (
        <p className="text-xs text-zinc-500 dark:text-zinc-400">Every hold slot is in use. The next one frees up when a hold comes through.</p>
      )}

      {bridge.next && (
        <div data-hold-bridge>
          <div className="text-xs font-semibold uppercase tracking-wide text-zinc-500 dark:text-zinc-400">
            While you wait for {bridge.next.title} (about {days(bridge.horizon)})
          </div>
          {!bridge.pace ? (
            <p className="py-1 text-xs text-zinc-500 dark:text-zinc-400">
              Finish two books with a finish date and a length, and this will show what is on the shelf now that you could finish first.
            </p>
          ) : bridge.picks.length === 0 ? (
            <p className="py-1 text-xs text-zinc-500 dark:text-zinc-400">
              Nothing you want is both on the shelf now and short enough to finish first at your pace.
            </p>
          ) : (
            <>
              {bridge.picks.slice(0, 5).map(({ book, days: n }) => (
                <div key={book.id ?? book.title} className={row}>
                  <a href={link(book)} target="_blank" rel="noopener noreferrer" className="min-w-0 flex-1 truncate font-medium hover:underline">{book.title}</a>
                  <span className="shrink-0 text-xs text-zinc-500 dark:text-zinc-400">
                    {config.effort.short(book)} · about {days(n)} for you
                  </span>
                </div>
              ))}
              <p className="text-[11px] text-zinc-400 dark:text-zinc-500">
                Available now at your library. Your pace: about {Math.round(bridge.pace.perDay)} {unit} a day, from {bridge.pace.books} books finished in the last {bridge.pace.window} days.
              </p>
            </>
          )}
        </div>
      )}
    </div>
  );
}

export default function Holds({ books, libbyKey, holdLimit, onHoldLimit, onEditHold, onBorrowed }) {
  // Series members can carry their own hold, so walk headers and children
  // alike; a header itself never has one (its status is derived).
  const held = books
    .flatMap((b) => (b.is_series ? (b.books ?? []).map((c) => ({ ...c, _parentSeries: b })) : [b]))
    .filter(hasHold)
    // Copies on the shelf mean the hold has very likely come through, whatever
    // the typed wait says: it joins the "may be ready" group.
    .map((b) => ({ book: b, weeksLeft: holdLikelyReady(b) ? 0 : holdWeeksLeft(b), live: holdLikelyReady(b) }))
    .sort((a, z) => a.weeksLeft - z.weeksLeft || (a.book.title ?? "").localeCompare(z.book.title ?? ""));

  const panel = <QueuePanel books={books} libbyKey={libbyKey} holdLimit={holdLimit} onHoldLimit={onHoldLimit} />;

  if (!held.length) {
    return (
      <>
      {panel}
      <div className="py-16 text-center text-sm text-zinc-500 dark:text-zinc-400">
        <Clock className="mx-auto mb-3 h-8 w-8 text-zinc-300 dark:text-zinc-700" />
        <p className="mx-auto max-w-md leading-relaxed">
          No holds recorded yet. Open a Libby link on a book you want or that&rsquo;s been recommended,
          and you&rsquo;ll be asked how long the wait is — holds you record show up here, counting down.
        </p>
      </div>
      </>
    );
  }

  // Headings are emitted on change; the sort above keeps equal weeks adjacent.
  let prev;
  const rows = [];
  for (const entry of held) {
    if (entry.weeksLeft !== prev) {
      rows.push({ type: "heading", weeksLeft: entry.weeksLeft, key: `h-${entry.weeksLeft}` });
      prev = entry.weeksLeft;
    }
    rows.push({ type: "book", ...entry });
  }

  const ready = held.filter((h) => h.weeksLeft === 0).length;

  return (
    <>
      {panel}
      <div className="mb-4 text-xs text-zinc-500 dark:text-zinc-400">
        {held.length} book{held.length === 1 ? "" : "s"} on hold
        {ready > 0 && <> · <strong className="text-accent-600">{ready}</strong> may be ready</>}
      </div>

      <div className="overflow-hidden rounded-xl border border-zinc-300/90 bg-white dark:border-zinc-800 dark:bg-zinc-900">
        {rows.map((row) =>
          row.type === "heading" ? (
            <div
              key={row.key}
              className={`border-b px-3 py-1.5 text-[11px] font-bold uppercase tracking-wider ${
                row.weeksLeft === 0
                  ? "border-accent-200/70 bg-accent-50/70 text-accent-700 dark:border-accent-700/30 dark:bg-accent-700/10 dark:text-accent-400"
                  : "border-zinc-100 bg-zinc-50/70 text-zinc-400 dark:border-zinc-800/60 dark:bg-zinc-900/40 dark:text-zinc-500"
              }`}
            >
              {holdGroupLabel(row.weeksLeft)}
            </div>
          ) : (
            <HoldRow
              key={row.book.id}
              book={row.book}
              weeksLeft={row.weeksLeft}
              live={row.live}
              libbyKey={libbyKey}
              onEditHold={() => onEditHold(row.book)}
              onBorrowed={() => onBorrowed(row.book)}
            />
          )
        )}
      </div>
    </>
  );
}

function HoldRow({ book, weeksLeft, live, libbyKey, onEditHold, onBorrowed }) {
  const { t, config } = useKind();
  const placed = new Date(`${book.hold_date}T00:00:00`);
  const elapsed = Math.max(0, Math.round((Date.now() - placed) / 86_400_000 / 7));

  return (
    // Phones: the countdown joins the meta line and the actions drop to their
    // own row under the text (ml-12 = cover + gap), because cover, countdown
    // column and three buttons alone are wider than a 320px screen.
    <div className="group flex flex-wrap items-center gap-x-3 gap-y-1.5 border-b border-zinc-100 px-2 py-2 transition last:border-b-0 hover:bg-zinc-50 dark:border-zinc-800/60 dark:hover:bg-zinc-900/60">
      <Cover book={book} className="h-14 w-9 shrink-0" rounded="rounded" />
      <div className="min-w-0 flex-1">
        <div className="truncate text-sm font-semibold">{book.title}</div>
        <div className="truncate text-xs text-zinc-600 dark:text-zinc-400">
          {book.author}
          {book._parentSeries && <span className="text-accent-600"> · {book._parentSeries.title}</span>}
        </div>
        <div className="mt-0.5 text-[11px] text-zinc-400 dark:text-zinc-500">
          {book.hold_weeks}-week hold · placed {elapsed === 0 ? "this week" : `${elapsed} week${elapsed === 1 ? "" : "s"} ago`}
          {live && <span data-hold-live className="font-semibold text-accent-600"> · copies are on the shelf now</span>}
          <span className="sm:hidden">
            {" · "}
            {weeksLeft === 0
              ? <span className="font-bold uppercase text-accent-600">Maybe ready</span>
              : <span className="font-semibold text-zinc-600 dark:text-zinc-300">{weeksLeft} week{weeksLeft === 1 ? "" : "s"} left</span>}
          </span>
        </div>
      </div>

      <div className="hidden shrink-0 sm:block"><StatusChip status={getStatus(book)} /></div>

      <div className="hidden w-24 shrink-0 text-right sm:block">
        {weeksLeft === 0 ? (
          <span className="text-xs font-bold uppercase tracking-wide text-accent-600">Maybe ready</span>
        ) : (
          <>
            <div className="text-sm font-bold leading-none">{weeksLeft}</div>
            <div className="text-[10px] uppercase tracking-wide text-zinc-400 dark:text-zinc-500">
              week{weeksLeft === 1 ? "" : "s"} left
            </div>
          </>
        )}
      </div>

      <div className="flex shrink-0 basis-full items-center gap-1 pl-12 sm:basis-auto sm:pl-0">
        {/* Labelled, not another icon: a hold coming through is the only reason
            anyone opens this page, and this is the action that resolves it. */}
        <button
          onClick={onBorrowed}
          className="rounded-md border border-accent-500/60 px-2 py-1 text-xs font-semibold text-accent-700 transition hover:bg-accent-50 dark:text-accent-400 dark:hover:bg-accent-700/10 cursor-pointer"
          title={t("holds.borrowedTitle")}
        >
          <BookCheck className="mr-1 inline h-3.5 w-3.5" />Borrowed
        </button>
        <a
          href={libbySearchUrl(book, libbyKey, config.libby.searchSegment)}
          target="_blank"
          rel="noopener noreferrer"
          className="rounded-md p-1.5 text-zinc-400 transition hover:bg-zinc-100 hover:text-zinc-600 dark:hover:bg-zinc-800 dark:hover:text-zinc-300"
          aria-label={`Open ${book.title} in Libby`}
          title="Open in Libby"
        >
          <Library className="h-4 w-4" />
        </a>
        <button
          onClick={onEditHold}
          className="rounded-md p-1.5 text-zinc-400 transition hover:bg-zinc-100 hover:text-zinc-600 dark:hover:bg-zinc-800 dark:hover:text-zinc-300 cursor-pointer"
          aria-label={`Edit hold on ${book.title}`}
          title="Edit hold"
        >
          <Pencil className="h-4 w-4" />
        </button>
      </div>
    </div>
  );
}
