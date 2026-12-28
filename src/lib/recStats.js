// How the recommender is doing, from recommendation_events rows. Pure.
//
// rows: [{ outcome, verified, source, model, prompt_version, books: { rating,
// status } | null }] — books is the saved book an added pick became, embedded
// through book_id.

const pct = (n, of) => (of ? Math.round((n / of) * 100) : null);

export function summariseRecommendations(rows) {
  const shown = rows.length;
  const count = (outcome) => rows.filter((r) => r.outcome === outcome).length;
  const added = count("added"), finished = count("finished"), rejected = count("rejected");
  // "Added" picks that were later finished and rated: were they right?
  const rated = rows
    .filter((r) => r.outcome === "added" && Number(r.books?.rating) > 0)
    .map((r) => Number(r.books.rating));
  const avg = rated.length ? Math.round((rated.reduce((a, b) => a + b, 0) / rated.length) * 10) / 10 : null;
  return {
    shown,
    added, addedPct: pct(added, shown),
    // Marked "Already finished": a good pick the reader got to first.
    finished, finishedPct: pct(finished, shown),
    rejected, rejectedPct: pct(rejected, shown),
    unchecked: rows.filter((r) => r.verified === false).length,
    ratedLater: rated.length,
    avgLaterRating: avg,
    lovedLater: rated.filter((r) => r >= 4).length,
  };
}

// One summary per model and prompt version, newest version first, so a change
// to either can be compared with what came before it.
export function summariseByVersion(rows) {
  const groups = new Map();
  for (const r of rows) {
    const key = `${r.prompt_version ?? "—"}|${r.model ?? "—"}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(r);
  }
  return [...groups.entries()]
    .map(([key, list]) => {
      const [promptVersion, model] = key.split("|");
      return { promptVersion, model, ...summariseRecommendations(list) };
    })
    .sort((a, b) => (a.promptVersion < b.promptVersion ? 1 : a.promptVersion > b.promptVersion ? -1 : b.shown - a.shown));
}
