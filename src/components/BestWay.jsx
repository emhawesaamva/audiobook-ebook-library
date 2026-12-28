// "Best way to get it": one line of advice on a pick or a wanted book
// (src/lib/bestWay.js works it out; this shows it).
import { useState, useEffect } from "react";
import { bestWay, libraryFromBook } from "../lib/bestWay.js";
import { storeOffer } from "../lib/metadata.js";
import { useKind } from "../kinds/KindContext.jsx";
import { Route } from "lucide-react";

const TONE = {
  borrow: "text-emerald-700 dark:text-emerald-400",
  included: "text-emerald-700 dark:text-emerald-400",
  hold: "text-info-700 dark:text-info-400",
  credit: "text-zinc-700 dark:text-zinc-200",
  buy: "text-zinc-700 dark:text-zinc-200",
};

export function BestWayLine({ advice, className = "" }) {
  if (!advice) return null;
  return (
    <p data-best-way={advice.way} className={`flex items-start gap-1.5 text-xs ${className}`}>
      <Route className="mt-0.5 h-3.5 w-3.5 shrink-0 text-zinc-400" aria-hidden="true" />
      <span>
        <span className="sr-only">Best way to get it: </span>
        <span className={`font-semibold ${TONE[advice.way] ?? ""}`}>{advice.text}</span>
        {advice.alt && <span className="text-zinc-500 dark:text-zinc-400">. Sooner: {advice.alt.charAt(0).toLowerCase() + advice.alt.slice(1)}</span>}
      </span>
    </p>
  );
}

// The store's offer for a title changes slowly; keep each for the session so
// reopening a menu doesn't ask again.
const offers = new Map();
function offerOf(asin) {
  if (!offers.has(asin)) {
    offers.set(asin, storeOffer(asin).then((r) => r?.offer ?? null).catch(() => { offers.delete(asin); return null; }));
  }
  return offers.get(asin);
}

// The advice for a book already in the library: its cached availability, plus
// the store's offer looked up by ASIN when it has one (audiobooks only: the
// ebook catalogue has no price to give).
export function BookBestWay({ book, cards = [], subs = {}, className = "" }) {
  const { config } = useKind();
  const priced = config.kind !== "ebook" && !!book.asin;
  const [offer, setOffer] = useState(null);
  const [asked, setAsked] = useState(!priced);
  useEffect(() => {
    if (!priced) return;
    let cancelled = false;
    offerOf(book.asin).then((o) => { if (!cancelled) { setOffer(o); setAsked(true); } });
    return () => { cancelled = true; };
  }, [priced, book.asin]);

  // Not until the store has answered: advice that changes a moment after it
  // appears is worse than a moment's wait.
  if (!asked) return null;
  const advice = bestWay({
    library: cards.length ? libraryFromBook(book, cards) : null,
    offer, subs, several: cards.length > 1,
    storeName: config.kind === "ebook" ? "Kindle" : "Audible",
  });
  return <BestWayLine advice={advice} className={className} />;
}
