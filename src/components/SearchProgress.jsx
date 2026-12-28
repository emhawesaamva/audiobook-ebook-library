// The wait while a search runs, shown with real covers.
//
// Choosing: the reader's own books, a highlight moving along them, while the
// lines say what the model was handed (src/lib/searchProgress.js). A thin bar
// fills at the pace the last search took: an estimate, and the only one here.
// Checking: one slot per candidate. Each fills with the book's own cover as
// the catalogue confirms it; a book the catalogue doesn't have gives up its
// slot. That count is real.
import { useEffect, useState } from "react";
import { Cover } from "./shared.jsx";
import { lineAt, thinkingFraction } from "../lib/searchProgress.js";

const STAGES = [["thinking", "Choosing"], ["checking", "Checking"], ["library", "Your library"]];
const SIZE = "h-14 w-10 shrink-0";

// expected: ms to pace the first stage by. last: how long that stage took last
// time on this device, or null when there is nothing to quote.
// covers: [{ title, cover_url }] from the reader's library; may be empty.
export default function SearchProgress({ progress, expected, last, catalogue, covers = [] }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(id);
  }, []);

  const { phase, startedAt, lines, results = [], total = 0 } = progress;
  const elapsed = now - startedAt;
  const thinking = phase === "thinking";
  const found = results.filter((r) => r.found);
  const waiting = Math.max(0, total - results.length);
  const latest = found[found.length - 1];
  const stages = STAGES.filter(([key]) => key !== "library" || progress.library);
  const at = stages.findIndex(([k]) => k === phase);
  // The cover being "looked at" moves along the row.
  const looking = covers.length ? Math.floor(elapsed / 900) % covers.length : -1;

  const line = thinking
    ? lineAt(lines, elapsed)
    : phase === "checking"
      ? (latest ? `Found ${latest.title}` : `Looking each one up on ${catalogue}`)
      : "Asking your library what is in right now";
  const detail = thinking
    ? (elapsed > expected * 1.5
      ? "Taking longer than last time, still working"
      : last ? `This part took ${Math.round(last / 1000)} seconds last time` : "This is the slow part: choosing takes the longest")
    : phase === "checking"
      ? `${results.length} of ${total} checked on ${catalogue}, ${found.length} confirmed`
      : `${found.length} confirmed on ${catalogue}`;

  return (
    <div data-search-progress={phase} role="status" aria-live="polite"
      className="rounded-xl border border-zinc-300/90 bg-white px-4 py-4 dark:border-zinc-800 dark:bg-zinc-900">
      <ol className="mb-3 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs font-medium">
        {stages.map(([key, label], i) => (
          <li key={key} className={`flex items-center gap-2 ${i === at ? "text-accent-700 dark:text-accent-400" : i < at ? "text-zinc-600 dark:text-zinc-300" : "text-zinc-400 dark:text-zinc-600"}`}>
            {i > 0 && <span aria-hidden className="text-zinc-300 dark:text-zinc-700">›</span>}
            {i < at ? "✓ " : ""}{label}
          </li>
        ))}
        <li className="ml-auto tabular-nums text-zinc-500 dark:text-zinc-400" aria-hidden>{Math.floor(elapsed / 1000)}s</li>
      </ol>

      {thinking ? (
        <>
          {covers.length > 0 && (
            <div aria-hidden className="flex items-center gap-1.5 overflow-hidden py-1">
              {covers.map((b, i) => (
                <Cover key={b.title} book={b} rounded="rounded-sm"
                  className={`${SIZE} transition-all duration-500 ${i === looking ? "scale-110 opacity-100 shadow-md ring-2 ring-accent-600" : "opacity-45"}`} />
              ))}
            </div>
          )}
          <div aria-hidden className="mt-2 h-1 overflow-hidden rounded-full bg-zinc-200 dark:bg-zinc-800">
            <div className="h-full rounded-full bg-accent-600 transition-[width] duration-300 ease-linear"
              style={{ width: `${Math.round(thinkingFraction(elapsed, expected) * 100)}%` }} />
          </div>
        </>
      ) : (
        <div aria-hidden className="flex flex-wrap items-center gap-1.5">
          {found.map((r) => (
            <Cover key={r.title} book={r} rounded="rounded-sm" className={`${SIZE} animate-fade-up shadow-sm`} />
          ))}
          {Array.from({ length: waiting }, (_, i) => (
            <span key={i} style={{ animationDelay: `${(i % 5) * 0.16}s` }}
              className={`${SIZE} slot-wait rounded-sm border border-dashed border-zinc-300 bg-zinc-100 dark:border-zinc-700 dark:bg-zinc-800`} />
          ))}
        </div>
      )}

      <p key={line} className="animate-fade-up mt-3 text-sm font-medium text-zinc-800 dark:text-zinc-100">{line}{/^Found /.test(line) ? "" : "…"}</p>
      <p className="mt-0.5 text-xs text-zinc-500 dark:text-zinc-400">{detail}</p>
    </div>
  );
}
