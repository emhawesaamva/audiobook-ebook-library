// The wait while a search runs: a shelf that fills as the search goes.
//
// One spine per candidate. While the model is choosing, outlines appear along
// the shelf at the pace the last search took (an estimate, labelled as one).
// Once the catalogue is being checked the count is real: each spine turns
// solid as its book is confirmed, or drops out if the catalogue doesn't have
// it. The words under the shelf say what the model was handed about this
// reader (src/lib/searchProgress.js), then which book was just confirmed.
import { useEffect, useState } from "react";
import { lineAt, thinkingFraction } from "../lib/searchProgress.js";

// Spine heights and widths, fixed so the shelf doesn't reshuffle on each tick.
const HEIGHTS = [34, 42, 30, 38, 44, 32, 40, 36, 46, 31, 39, 43, 33, 41, 37];
const WIDTHS = [9, 12, 8, 11, 10, 13, 9, 12, 10, 8, 11, 9, 13, 10, 12];

const STAGES = [["thinking", "Choosing"], ["checking", "Checking"], ["library", "Your library"]];

// expected: ms to pace the first stage by. last: how long that stage took last
// time on this device, or null when there is nothing to quote.
export default function SearchProgress({ progress, expected, last, catalogue, candidates }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(id);
  }, []);

  const { phase, startedAt, lines, results = [], total } = progress;
  const elapsed = now - startedAt;
  const thinking = phase === "thinking";
  const count = thinking ? candidates : Math.max(total || 0, 1);
  const outlined = thinking ? Math.max(1, Math.ceil(thinkingFraction(elapsed, expected) * count)) : count;
  const found = results.filter((r) => r.found);
  const latest = found[found.length - 1];
  const stages = STAGES.filter(([key]) => key !== "library" || progress.library);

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
      ? `${results.length} of ${count} checked on ${catalogue}, ${found.length} confirmed`
      : `${found.length} confirmed on ${catalogue}`;

  return (
    <div data-search-progress={phase} role="status" aria-live="polite"
      className="rounded-xl border border-zinc-300/90 bg-white px-4 py-4 dark:border-zinc-800 dark:bg-zinc-900">
      <ol className="mb-3 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs font-medium">
        {stages.map(([key, label], i) => {
          const at = stages.findIndex(([k]) => k === phase);
          return (
            <li key={key} className={`flex items-center gap-2 ${i === at ? "text-accent-700 dark:text-accent-400" : i < at ? "text-zinc-600 dark:text-zinc-300" : "text-zinc-400 dark:text-zinc-600"}`}>
              {i > 0 && <span aria-hidden className="text-zinc-300 dark:text-zinc-700">›</span>}
              {i < at ? "✓ " : ""}{label}
            </li>
          );
        })}
        <li className="ml-auto tabular-nums text-zinc-500 dark:text-zinc-400" aria-hidden>{Math.floor(elapsed / 1000)}s</li>
      </ol>

      <div aria-hidden className="flex h-12 items-end gap-1 border-b-2 border-zinc-300 dark:border-zinc-700">
        {Array.from({ length: count }, (_, i) => {
          const r = thinking ? null : results[i];
          const size = { height: HEIGHTS[i % HEIGHTS.length], width: WIDTHS[i % WIDTHS.length] };
          if (i >= outlined) return <span key={i} style={size} />;
          const look = r?.found
            ? "bg-accent-600 border-accent-600"
            : r
              ? "border-zinc-300 opacity-30 dark:border-zinc-700"
              : "spine-wait border-zinc-400 dark:border-zinc-500";
          return (
            <span key={i} style={{ ...size, animationDelay: `${(i % 5) * 0.16}s` }}
              className={`rounded-t-sm border transition-colors duration-300 ${look} ${r ? "" : "animate-fade-up"}`} />
          );
        })}
      </div>

      <p key={line} className="animate-fade-up mt-3 text-sm font-medium text-zinc-800 dark:text-zinc-100">{line}{/^Found /.test(line) ? "" : "…"}</p>
      <p className="mt-0.5 text-xs text-zinc-500 dark:text-zinc-400">{detail}</p>
    </div>
  );
}
