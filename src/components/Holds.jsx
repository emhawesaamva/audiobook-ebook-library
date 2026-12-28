// Holds tab: every book with a recorded Libby hold, soonest first, grouped by
// weeks remaining. Editing or clearing a hold lives only here — the rest of the
// app just records them.
import { Cover, StatusChip } from "./shared.jsx";
import {
  getStatus, hasHold, holdWeeksLeft, holdGroupLabel, libbySearchUrl,
} from "../lib/bookUtils.js";
import { bridgePicks, holdBudgets, holdLikelyReady } from "../lib/holdQueue.js";
import { cardForBook, cardLabel } from "../lib/libbyCards.js";
import { Clock, Pencil, Library, BookCheck } from "lucide-react";
import { useKind } from "../kinds/KindContext.jsx";

const days = (n) => `${n} day${n === 1 ? "" : "s"}`;

// What to do about the queue: slots left on the card, which waits to join
// next, and what is on the shelf now that fits before the next hold lands.
// All of it is worked out from the library (src/lib/holdQueue.js); nothing is
// asked of a model.
//
// cards: the reader's library cards. With none set up the panel still counts
// holds against one unnamed card, whose limit is holdLimit. With several, each
// card has its own line, and every suggestion names the card it is at.
//
// Each suggested title opens Libby in a new tab and, alongside it, asks whether
// a hold was placed, the same as the Libby link in a book's menu. The click
// is never intercepted.
function QueuePanel({ books, cards, holdLimit, onCardLimit, onLibbyHold }) {
  const { config } = useKind();
  const list = cards.length ? cards : [{ key: null, name: "", limit: holdLimit }];
  const several = list.length > 1;
  const budget = holdBudgets(books, list);
  const bridge = bridgePicks(books, config);
  const link = (book) => libbySearchUrl(book, cardForBook(book, cards)?.key, config.libby.searchSegment);
  const at = (book) => (several ? ` at ${cardLabel(cardForBook(book, cards))}` : "");
  const full = budget.cards.filter((c) => c.left === 0);
  // The cached wait, in whole weeks, to start the hold form from.
  const weeksFor = (b) => (Number(b.libby_wait_days) > 0 ? Math.max(1, Math.ceil(Number(b.libby_wait_days) / 7)) : null);
  const unit = config.kind === "ebook" ? "pages" : "minutes";
  const row = "flex items-center gap-2 py-1 text-sm";

  return (
    <div data-hold-queue className="mb-4 space-y-3 rounded-xl border border-zinc-300/90 bg-white p-3 text-sm dark:border-zinc-800 dark:bg-zinc-900">
      {budget.cards.map(({ card, used, limit, left }) => (
        <div key={card.key ?? "card"} className="flex flex-wrap items-center gap-x-3 gap-y-1" data-hold-budget>
          <span className="font-semibold">
            {several && <span data-hold-card>{cardLabel(card)}: </span>}
            {limit == null
              ? `${used} hold${used === 1 ? "" : "s"} recorded`
              : `${used} of ${limit} holds used · ${left} left`}
          </span>
          <label className="ml-auto flex items-center gap-1.5 text-xs text-zinc-500 dark:text-zinc-400">
            {several ? "This card allows" : "My card allows"}
            <input
              key={`${card.key}:${limit ?? "unset"}`} type="number" min="1" max="99" inputMode="numeric"
              aria-label={several ? `Holds ${cardLabel(card)} allows` : "Holds my library card allows"}
              defaultValue={limit ?? ""} placeholder="?"
              onBlur={(e) => {
                const n = Math.floor(Number(e.target.value));
                const next = n > 0 && n < 100 ? n : null;
                if (next !== limit) onCardLimit?.(card.key, next);
              }}
              className="w-14 rounded-md border border-zinc-300/90 bg-white px-1.5 py-1 text-center text-sm dark:border-zinc-700 dark:bg-zinc-900"
            />
            holds
          </label>
        </div>
      ))}

      {budget.worth.length > 0 && (
        <div data-hold-worth>
          <div className="text-xs font-semibold uppercase tracking-wide text-zinc-500 dark:text-zinc-400">
            Worth a hold next (longest waits first)
          </div>
          {budget.worth.map(({ book: b }) => (
            <div key={b.id ?? b.title} className={row}>
              <a href={link(b)} target="_blank" rel="noopener noreferrer" data-hold-suggestion onClick={() => onLibbyHold?.(b, weeksFor(b))} className="min-w-0 flex-1 truncate font-medium hover:underline">{b.title}</a>
              <span className="shrink-0 text-xs text-zinc-500 dark:text-zinc-400">
                {b.libby_wait_days != null ? `about ${days(Number(b.libby_wait_days))} if placed now` : "all copies out"}{at(b)}
              </span>
            </div>
          ))}
        </div>
      )}
      {full.length > 0 && full.length === budget.cards.length && (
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
                  <a href={link(book)} target="_blank" rel="noopener noreferrer" data-hold-suggestion onClick={() => onLibbyHold?.(book)} className="min-w-0 flex-1 truncate font-medium hover:underline">{book.title}</a>
                  <span className="shrink-0 text-xs text-zinc-500 dark:text-zinc-400">
                    {config.effort.short(book)} · about {days(n)} for you{at(book)}
                  </span>
                </div>
              ))}
              <p className="text-[11px] text-zinc-400 dark:text-zinc-500">
                {several ? "Available now at the library named." : "Available now at your library."} Your pace: about {Math.round(bridge.pace.perDay)} {unit} a day, from {bridge.pace.books} books finished in the last {bridge.pace.window} days.
              </p>
            </>
          )}
        </div>
      )}
    </div>
  );
}

export default function Holds({ books, cards = [], holdLimit, onCardLimit, onEditHold, onBorrowed, onLibbyHold }) {
  // Series members can carry their own hold, so walk headers and children
  // alike; a header itself never has one (its status is derived).
  const held = books
    .flatMap((b) => (b.is_series ? (b.books ?? []).map((c) => ({ ...c, _parentSeries: b })) : [b]))
    .filter(hasHold)
    // Copies on the shelf mean the hold has very likely come through, whatever
    // the typed wait says: it joins the "may be ready" group.
    .map((b) => ({ book: b, weeksLeft: holdLikelyReady(b) ? 0 : holdWeeksLeft(b), live: holdLikelyReady(b) }))
    .sort((a, z) => a.weeksLeft - z.weeksLeft || (a.book.title ?? "").localeCompare(z.book.title ?? ""));

  const panel = <QueuePanel books={books} cards={cards} holdLimit={holdLimit} onCardLimit={onCardLimit} onLibbyHold={onLibbyHold} />;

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
              libbyKey={cardForBook(row.book, cards)?.key}
              cardName={cards.length > 1 ? cardLabel(cardForBook(row.book, cards)) : null}
              onEditHold={() => onEditHold(row.book)}
              onBorrowed={() => onBorrowed(row.book)}
            />
          )
        )}
      </div>
    </>
  );
}

function HoldRow({ book, weeksLeft, live, libbyKey, cardName, onEditHold, onBorrowed }) {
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
          {cardName && <span data-hold-row-card>{cardName} · </span>}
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
