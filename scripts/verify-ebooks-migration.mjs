// Verify the StoryLib schema migration before it goes to production
// (docs/storylib/PLAN-ebooks-addition.md R5-01, R5-03).
//
//   npm run db:clone-prod          # production data into the LOCAL stack
//   node scripts/verify-ebooks-migration.mjs
//
// Against the local stack only. It records a hash of every existing row in the
// tables the migration touches, applies the pending migrations
// (supabase migration up), and then requires:
//   - every existing row unchanged, apart from the new columns
//   - every profile kind 'audiobook', every book page_count NULL, every
//     feedback brand NULL
//   - share pages still read profiles (kind included) and books as anon
// Exit 0 only if all hold.
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { loadEnv, assertNotProduction, rest, root } from "./common.js";

const { url: BASE } = loadEnv();
assertNotProduction("verify-ebooks-migration.mjs");
const ANON = process.env.VITE_SUPABASE_PUBLISHABLE_KEY;

// Table → the columns the migration adds to it (excluded from the "unchanged"
// hash, then checked for their default).
const TABLES = {
  profiles: { added: ["kind"], expect: { kind: "audiobook" } },
  books: { added: ["page_count"], expect: { page_count: null } },
  reading_goals: { added: [], expect: {} },
  feedback: { added: ["brand"], expect: { brand: null } },
};

let failures = 0;
const check = (label, ok, detail = "") => {
  console.log(`${ok ? "PASS" : "FAIL"}  ${label}${detail ? ` — ${detail}` : ""}`);
  if (!ok) failures++;
};

async function allRows(table) {
  const rows = [];
  for (let offset = 0; ; offset += 1000) {
    const page = await rest(`${table}?select=*&order=id&limit=1000&offset=${offset}`);
    rows.push(...page);
    if (page.length < 1000) return rows;
  }
}

const hashRow = (row, drop) => {
  const kept = Object.fromEntries(Object.entries(row).filter(([k]) => !drop.includes(k)).sort(([a], [b]) => a.localeCompare(b)));
  return createHash("sha256").update(JSON.stringify(kept)).digest("hex");
};

async function snapshot() {
  const out = {};
  for (const [table, { added }] of Object.entries(TABLES)) {
    out[table] = new Map((await allRows(table)).map((r) => [r.id, { hash: hashRow(r, added), row: r }]));
  }
  return out;
}

// Refuse to run if the migration is already in: there would be no "before".
const probe = await fetch(`${BASE}/rest/v1/profiles?select=kind&limit=1`, {
  headers: { apikey: process.env.SUPABASE_SECRET_KEY, Authorization: `Bearer ${process.env.SUPABASE_SECRET_KEY}` },
});
if (probe.ok) {
  console.error("profiles.kind already exists: the migration is applied. Reset first (npm run db:reset, or db:clone-prod), then run this again.");
  process.exit(2);
}

const before = await snapshot();
for (const [t, m] of Object.entries(before)) console.log(`before: ${m.size} ${t}`);

console.log("\napplying pending migrations (supabase migration up)…");
execFileSync("npx", ["supabase", "migration", "up"], { cwd: root, stdio: "inherit" });

const after = await snapshot();
console.log("");
for (const [table, { expect }] of Object.entries(TABLES)) {
  const b = before[table], a = after[table];
  check(`${table}: same rows`, a.size === b.size, `${b.size} before, ${a.size} after`);
  let changed = 0, wrongDefault = 0;
  for (const [id, { hash }] of b) {
    const now = a.get(id);
    if (!now || now.hash !== hash) changed++;
    else if (Object.entries(expect).some(([k, v]) => now.row[k] !== v)) wrongDefault++;
  }
  check(`${table}: every existing row unchanged`, changed === 0, `${changed} changed`);
  if (Object.keys(expect).length) check(`${table}: new columns at their defaults (${JSON.stringify(expect)})`, wrongDefault === 0, `${wrongDefault} not`);
}

// Since 20261229000000_opt_in_sharing.sql anon reads neither table; share
// pages go through shared_library(). (When this script was written, /share/<id>
// read both as anon.)
const anonHeaders = { apikey: ANON };
const someProfile = [...after.profiles.values()][0]?.row;
if (someProfile) {
  const p = await fetch(`${BASE}/rest/v1/profiles?id=eq.${someProfile.id}&select=id,name,kind`, { headers: anonHeaders }).then((r) => r.json());
  check("anon cannot read the profile", !Array.isArray(p) || p.length === 0, JSON.stringify(p).slice(0, 120));
  const books = await fetch(`${BASE}/rest/v1/books?profile_id=eq.${someProfile.id}&select=id,page_count&limit=1`, { headers: anonHeaders });
  const bookRows = books.ok ? await books.json() : [];
  check("anon cannot read books", bookRows.length === 0, `status ${books.status}, ${bookRows.length} rows`);
} else {
  check("share page: there is a profile to read", false, "no profiles in the local database; clone production first");
}

console.log(failures ? `\n${failures} FAILURE(S): do not apply to production` : "\nMigration verified: safe to apply.");
process.exit(failures ? 1 : 0);
