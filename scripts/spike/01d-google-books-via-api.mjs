// R4-00 rerun with Google Books, keyed (F-09), through the app's own metadata
// API (R4-02 search), so the key stays in Vercel and never reaches this machine.
//
//   SPIKE_API=https://<preview>.vercel.app node scripts/spike/01d-google-books-via-api.mjs
//
// Part 1, item 1: the same 50 titles as 01/01b, structured title + author
// query, first 5 results: right work in the top 3, page count, cover, ratings,
// and the server's response time (p90).
// Part 2, item 2: page counts for the 253 series volumes 02 found on Audible,
// titles cleaned as 02b does.
//
// Ratings are counted as the app shows them: the API returns public_rating
// only with 10 or more ratings, so this is stricter than 01's "any rating".
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { loadSample, titleMatches, authorMatches, pct, table, save, OUT_DIR, UA } from "./common.mjs";

const API = (process.env.SPIKE_API ?? "").replace(/\/$/, "");
if (!API) { console.error("Set SPIKE_API to the deployment's origin."); process.exit(2); }

// Google allows 100 requests a minute; stay well under.
const GAP_MS = 700;
let last = 0;
async function lookup(title, author) {
  const wait = last + GAP_MS - Date.now();
  if (wait > 0) await new Promise((r) => setTimeout(r, wait));
  last = Date.now();
  const u = `${API}/api/metadata?kind=ebook&limit=5&title=${encodeURIComponent(title)}&author=${encodeURIComponent(author ?? "")}`;
  const t0 = Date.now();
  const r = await fetch(u, { headers: { "User-Agent": UA } });
  const ms = Date.now() - t0;
  const body = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(`HTTP ${r.status} ${body.error ?? ""}`.trim()), { ms });
  return { results: body.results ?? [], ms, cached: /HIT/i.test(r.headers.get("x-vercel-cache") ?? "") };
}

// Same cleaning as 02b-series-rescore.mjs.
const cleanAudibleTitle = (t) => String(t ?? "")
  .replace(/\s*\([^()]*\)\s*$/, "")
  .replace(/:\s*[^:]*,\s*book\s+[\w.]+\s*$/i, "")
  .replace(/\s+/g, " ")
  .trim();
const firstAuthor = (a) => String(a ?? "").split(/,|—/)[0].trim();

// ---- part 1 ----
const sample = loadSample();
const part1 = [];
for (const row of sample) {
  const out = { id: row.id, title: row.title };
  try {
    const { results, ms, cached } = await lookup(row.title, row.author);
    const rank = results.slice(0, 3).findIndex((x) => titleMatches(x.title, row) && authorMatches((x.author ?? "").split(", "), row));
    const hit = rank >= 0 ? results[rank] : null;
    Object.assign(out, { ms, cached, rank: rank >= 0 ? rank + 1 : null, pages: hit?.page_count ?? null,
      cover: !!hit?.cover_url, rating: hit?.public_rating ? `${hit.public_rating.average} (${hit.public_rating.count})` : null,
      genre: hit?.genre ?? null, expected_genre: row.expected_genre });
  } catch (e) {
    Object.assign(out, { error: e.message, ms: e.ms ?? null });
  }
  part1.push(out);
  console.error(`${row.id} ${out.rank ?? out.error ?? "miss"} ${row.title}`);
}
const n = part1.length;
const hits = part1.filter((r) => r.rank);
const times = part1.filter((r) => r.ms != null && !r.cached).map((r) => r.ms).sort((a, b) => a - b);
const p90 = times.length ? times[Math.min(times.length - 1, Math.ceil(times.length * 0.9) - 1)] : null;
console.log(table(part1.map((r) => ({ id: r.id, title: r.title.slice(0, 34), rank: r.rank ?? (r.error ? "error" : "miss"),
  pages: r.pages ?? "", cover: r.cover ? "y" : "", rating: r.rating ?? "", genre: r.genre ?? "", ms: r.ms ?? "" })),
  ["id", "title", "rank", "pages", "cover", "rating", "genre", "ms"]));

// ---- part 2 ----
const series = JSON.parse(readFileSync(join(OUT_DIR, "02-audible-series.json"), "utf8"));
const part2 = [];
for (const s of series.results) {
  for (const v of s.volumes ?? []) {
    const title = cleanAudibleTitle(v.title);
    const out = { series: s.id, position: v.position, title };
    try {
      const { results } = await lookup(title, firstAuthor(v.author));
      const want = { id: "vol", title, author: firstAuthor(v.author) };
      const hit = results.find((x) => titleMatches(x.title, want) && authorMatches((x.author ?? "").split(", "), want));
      out.pages = hit?.page_count ?? null;
    } catch (e) {
      out.error = e.message;
    }
    part2.push(out);
  }
  console.error(`${s.id} series done (${part2.length} volumes so far)`);
}

const summary = {
  item1: {
    errors: part1.filter((r) => r.error).length,
    top3: pct(hits.length, n),
    pages: pct(hits.filter((r) => r.pages).length, n),
    cover: pct(hits.filter((r) => r.cover).length, n),
    ratings_atLeast10: pct(hits.filter((r) => r.rating).length, n),
    genreExact: pct(hits.filter((r) => r.genre === r.expected_genre).length, n),
    p90_ms_uncached: p90,
  },
  item2: {
    volumes: part2.length,
    errors: part2.filter((r) => r.error).length,
    volumesWithPages: pct(part2.filter((r) => r.pages).length, part2.length),
  },
};
console.log("\nSummary (item 1 denominator = all 50):\n" + JSON.stringify(summary, null, 2));
console.log("D-08 targets: top-3 >= 90%, pages >= 80%, cover >= 90%, ratings >= 50%, series-volume pages >= 70%, p90 <= 3000 ms");
console.error("saved", save("01d-google-books-keyed.json", { ranAt: new Date().toISOString(), via: "app metadata API (R4-02 search)", summary, part1, part2 }));
