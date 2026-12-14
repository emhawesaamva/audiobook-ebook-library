// Route baseline for INV-1(i): what each public path on a host answers with.
//
// Requests a fixed list of paths the way `curl -sI` does (HEAD, redirects not
// followed) and records the status code and Content-Type of each. /v1/messages
// is requested with GET, as the plan specifies, since that is the method a
// stray browser visit uses.
//
// Usage:
//   node scripts/verify-hosts.mjs                 check audiolib.io against the baseline
//   node scripts/verify-hosts.mjs --record        (re)write the baseline
//   node scripts/verify-hosts.mjs --host <url>    another host, e.g. a preview
//   node scripts/verify-hosts.mjs --file <path>   another baseline file
//   node scripts/verify-hosts.mjs --brand storylib  which brand's checks apply
//                                                   (default: from the host)
//   node scripts/verify-hosts.mjs --host https://storylib.io   StoryLib (R8):
//                                                   P-01 and its own host files
//
// The baseline is docs/baselines/audiolib-routes.json, recorded once in R0
// against production before any StoryLib change shipped. Re-record it only in a
// PR that says why (plan R0-02, "Re-baselining"). R8 extends this script to
// storylib.io.
//
// Exit code: 0 when every route matches, 1 on any difference or request error.
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { createHash } from "node:crypto";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");

// A syntactically valid id that belongs to no library. /share/* is a static
// rewrite to index.html (vercel.json), so the answer doesn't depend on the id.
const SHARE_ID = "00000000-0000-4000-8000-000000000000";

export const ROUTES = [
  { path: "/" },
  { path: "/signin" },
  { path: "/login" },
  { path: `/share/${SHARE_ID}` },
  { path: "/no-such-page-xyz" },
  { path: "/robots.txt" },
  { path: "/sitemap.xml" },
  { path: "/favicon.svg" },
  { path: "/favicon.ico" },
  { path: "/apple-touch-icon.png" },
  { path: "/icon-512.png" },
  { path: "/api/metadata?q=dune" },
  { path: "/v1/messages", method: "GET" },
];

// Named checks on a probe's results (docs/parity-checklist.md names them).
// Each returns a list of problems; empty means it holds.
const APP_ROUTES = ["/", "/signin", "/login", `/share/${SHARE_ID}`];
const isHtml200 = (r) => r?.status === 200 && /^text\/html/.test(r.content_type ?? "");
export const CHECKS = {
  // P-01: AudioLib serves / and /share/:id on a direct load; /signin, /login
  // and unknown paths are 404 there (reachable in-app only, INV-1(i)).
  // storylib.io serves the app for every one of the app's paths.
  "P-01 routes": (routes, brand = "audiolib") => {
    const at = (path) => routes.find((r) => r.path === path && (r.method ?? "HEAD") === "HEAD");
    const problems = [];
    const expect = brand === "storylib"
      ? Object.fromEntries(APP_ROUTES.map((p) => [p, "app"]))
      : { "/": "app", [`/share/${SHARE_ID}`]: "app", "/signin": 404, "/login": 404, "/no-such-page-xyz": 404 };
    for (const [path, want] of Object.entries(expect)) {
      const r = at(path);
      const ok = want === "app" ? isHtml200(r) : r?.status === want;
      if (!ok) problems.push(`${path}: want ${want === "app" ? "200 text/html" : want}, got ${r ? r.status : "no answer"}`);
    }
    return problems;
  },

  // P-95: both files answer 200 with their own types. Their bytes are checked
  // against public/hosts/<brand>/ by checkHostFiles.
  "P-95 robots and sitemap": (routes) => {
    const at = (path) => routes.find((r) => r.path === path && (r.method ?? "HEAD") === "HEAD");
    const problems = [];
    for (const [path, type] of [["/robots.txt", /^text\/plain/], ["/sitemap.xml", /xml/]]) {
      const r = at(path);
      if (r?.status !== 200 || !type.test(r.content_type ?? "")) problems.push(`${path}: got ${r ? `${r.status} ${r.content_type}` : "no answer"}`);
    }
    return problems;
  },

  // P-94: the page served at / carries exactly the head metadata of the
  // brand's entry file (title, description, canonical, og:*, JSON-LD, icons).
  "P-94 meta": (routes, brand = "audiolib", { html } = {}) => {
    if (!html) return ["/ was not fetched"];
    const want = headMeta(readFileSync(resolve(root, `${brand}.html`), "utf8"));
    const got = headMeta(html);
    const problems = [];
    for (const tag of want) if (!got.includes(tag)) problems.push(`missing ${tag.slice(0, 80)}`);
    for (const tag of got) if (!want.includes(tag)) problems.push(`unexpected ${tag.slice(0, 80)}`);
    return problems;
  },
};

// The metadata tags of a page, normalised so a built page compares equal to
// its source: <title>, <meta name|property>, canonical/icon links, JSON-LD.
export function headMeta(html) {
  const head = html.replace(/<script id="brand-first-paint">[\s\S]*?<\/script>/, "");
  const tags = [
    ...head.matchAll(/<title>[\s\S]*?<\/title>/g),
    ...head.matchAll(/<meta\s+(?:name|property)="[^"]+"[^>]*>/g),
    ...head.matchAll(/<link\s+rel="(?:canonical|icon|apple-touch-icon)"[^>]*>/g),
    ...head.matchAll(/<script type="application\/ld\+json">[\s\S]*?<\/script>/g),
  ].map((m) => m[0].replace(/\s+/g, " ").replace(/\s*\/?>$/, ">"));
  return [...new Set(tags)].sort();
}

// The per-host files (plan R8-02): each host must serve its own brand's copy
// from public/hosts/<brand>/, byte for byte. AudioLib's copies were moved there
// unchanged, so on audiolib.io this is also "the same bytes as before R8".
export const HOST_FILES = ["robots.txt", "sitemap.xml", "favicon.svg", "favicon.ico", "apple-touch-icon.png", "icon-512.png"];
const sha = (buf) => createHash("sha256").update(buf).digest("hex");

export async function checkHostFiles(host, brand) {
  const problems = [];
  for (const file of HOST_FILES) {
    const want = sha(readFileSync(resolve(root, "public/hosts", brand, file)));
    try {
      const res = await fetch(new URL(`/${file}`, host), {
        redirect: "manual", headers: { "User-Agent": "route-baseline/1.0" }, signal: AbortSignal.timeout(20_000),
      });
      const got = res.ok ? sha(Buffer.from(await res.arrayBuffer())) : `status ${res.status}`;
      if (got !== want) problems.push(`/${file}: ${res.ok ? "bytes differ" : got}`);
    } catch (e) {
      problems.push(`/${file}: ${e.message}`);
    }
  }
  return problems;
}

function arg(name) {
  const i = process.argv.indexOf(name);
  return i === -1 ? undefined : process.argv[i + 1];
}

export async function probe(host, { path, method = "HEAD" }) {
  const res = await fetch(new URL(path, host), {
    method,
    redirect: "manual",
    headers: { "User-Agent": "route-baseline/1.0" },
    signal: AbortSignal.timeout(20_000),
  });
  // A body is never needed; release the connection.
  await res.body?.cancel().catch(() => {});
  return {
    path,
    method,
    status: res.status,
    content_type: res.headers.get("content-type"),
    ...(res.status >= 300 && res.status < 400 ? { location: res.headers.get("location") } : {}),
  };
}

async function main() {
  const host = arg("--host") ?? "https://audiolib.io";
  const file = resolve(root, arg("--file") ?? "docs/baselines/audiolib-routes.json");
  const record = process.argv.includes("--record");

  const results = [];
  let failed = false;
  for (const route of ROUTES) {
    try {
      results.push(await probe(host, route));
    } catch (e) {
      failed = true;
      results.push({ path: route.path, method: route.method ?? "HEAD", error: e.message });
    }
  }

  if (record) {
    if (failed) {
      console.error("Not recording: some requests failed.");
      for (const r of results.filter((r) => r.error)) console.error(`  ${r.method} ${r.path}: ${r.error}`);
      process.exit(1);
    }
    mkdirSync(dirname(file), { recursive: true });
    const body = { host, recorded: new Date().toISOString().slice(0, 10), routes: results };
    writeFileSync(file, `${JSON.stringify(body, null, 2)}\n`);
    console.log(`Recorded ${results.length} routes from ${host} to ${file}`);
    for (const r of results) console.log(`  ${String(r.status).padEnd(4)} ${r.method.padEnd(4)} ${r.path}  ${r.content_type ?? "-"}`);
    return;
  }

  const brand = arg("--brand") ?? (/storylib/.test(host) ? "storylib" : "audiolib");
  let html;
  try {
    html = await (await fetch(new URL("/", host), { headers: { "User-Agent": "route-baseline/1.0" }, signal: AbortSignal.timeout(20_000) })).text();
  } catch (e) {
    console.log(`(could not fetch / for P-94: ${e.message})`);
  }
  for (const [name, check] of Object.entries(CHECKS)) {
    const problems = check(results.filter((r) => !r.error), brand, { html });
    console.log(problems.length ? `FAIL ${name} (${brand}): ${problems.join("; ")}` : `ok   ${name} (${brand})`);
    if (problems.length) failed = true;
  }

  const fileProblems = await checkHostFiles(host, brand);
  console.log(fileProblems.length
    ? `FAIL host files (${brand}): ${fileProblems.join("; ")}`
    : `ok   host files (${brand}): ${HOST_FILES.length} files match public/hosts/${brand}/`);
  if (fileProblems.length) failed = true;

  // storylib.io has no pre-R8 baseline: the named checks and its own files are
  // what it must pass.
  if (brand === "storylib") process.exit(failed ? 1 : 0);

  const baseline = JSON.parse(readFileSync(file, "utf8"));
  const expected = new Map(baseline.routes.map((r) => [`${r.method} ${r.path}`, r]));
  let diffs = 0;
  for (const r of results) {
    const key = `${r.method} ${r.path}`;
    const want = expected.get(key);
    const same = want && !r.error &&
      want.status === r.status && want.content_type === r.content_type && want.location === r.location;
    if (!same) {
      diffs++;
      console.log(`DIFF ${key}`);
      console.log(`  baseline: ${want ? `${want.status} ${want.content_type}${want.location ? ` -> ${want.location}` : ""}` : "(not in baseline)"}`);
      console.log(`  now:      ${r.error ? `error: ${r.error}` : `${r.status} ${r.content_type}${r.location ? ` -> ${r.location}` : ""}`}`);
    } else {
      console.log(`ok   ${key}  ${r.status} ${r.content_type}`);
    }
  }
  console.log(`\n${results.length - diffs}/${results.length} routes match ${file} on ${host}`);
  process.exit(diffs || failed ? 1 : 0);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await main();
