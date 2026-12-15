// Every parity row names a check, and every named check exists (plan R6-09).
//
// Reads docs/storylib/parity-checklist.md. A row's Check column holds one or more
// checks separated by ";", each in one of the forms the checklist defines:
//   e2e:<step>                     step("<step>", …) in coverage.mjs or mobile-audit.mjs
//   test:<file> › <name>           test("<name>", …) in <file>
//   script:<file> › <name>         check("<name>", …) (or the name as a literal) in <file>
//   leak | colour                  the R6-07 / R6-08 checks (scripts/ui-test/brand-checks.mjs)
//   manual:<release> <what>        a manual check recorded in that release's PR
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (f) => readFileSync(path.join(ROOT, f), "utf8");

export function parseChecklist(md) {
  const rows = [];
  for (const line of md.split("\n")) {
    const m = line.match(/^\| ((?:P|DIFF)-\d+) \|(.*)\|\s*$/);
    if (!m) continue;
    const cells = m[2].split("|").map((c) => c.trim());
    // Surface | Owner | Also | Check | Status
    rows.push({ id: m[1], surface: cells[0], owner: cells[1], check: cells[3] ?? "", status: cells[4] ?? "" });
  }
  return rows;
}

const E2E = read("scripts/ui-test/coverage.mjs") + read("scripts/ui-test/mobile-audit.mjs");
const stepExists = (name) => E2E.includes(`step("${name}"`) || E2E.includes(`step('${name}'`);
function testExists(file, name) {
  if (!existsSync(path.join(ROOT, file))) return false;
  const src = read(file);
  return src.includes(`test("${name}"`) || src.includes(`test('${name}'`) || src.includes(`test(\`${name}\``);
}
function scriptCheckExists(file, name) {
  if (!existsSync(path.join(ROOT, file))) return false;
  return read(file).includes(`"${name}"`) || read(file).includes(`'${name}'`);
}

export function resolveCheck(raw) {
  const c = raw.replace(/^`|`$/g, "").trim();
  if (c === "leak" || c === "colour") return existsSync(path.join(ROOT, "scripts/ui-test/brand-checks.mjs"));
  if (c.startsWith("manual:")) return /^manual:R\d+ \S/.test(c);
  if (c.startsWith("e2e:")) return stepExists(c.slice(4));
  // A whole test file (no test named): the file exists.
  const whole = c.match(/^test:([^ ›]+)$/);
  if (whole) return existsSync(path.join(ROOT, whole[1]));
  const m = c.match(/^(test|script):(.+?) › (.+)$/);
  if (!m) return false;
  return m[1] === "test" ? testExists(m[2], m[3]) : scriptCheckExists(m[2], m[3]);
}

const rows = parseChecklist(read("docs/storylib/parity-checklist.md"));

test("the checklist parses and covers every P and DIFF row", () => {
  assert.ok(rows.filter((r) => r.id.startsWith("P-")).length >= 100, `${rows.length} rows`);
  assert.ok(rows.some((r) => r.id.startsWith("DIFF-")));
});

test("every row names at least one check", () => {
  assert.deepEqual(rows.filter((r) => !r.check.replace(/`/g, "").trim()).map((r) => r.id), []);
});

// Rows marked done must have every check in place. Rows not yet done are
// listed for information: their owning release creates the checks.
test("every check on a done row exists", () => {
  const broken = [];
  for (const r of rows.filter((x) => x.status === "done")) {
    for (const c of r.check.split(";").map((s) => s.trim()).filter(Boolean)) {
      if (!resolveCheck(c)) broken.push(`${r.id}: ${c}`);
    }
  }
  assert.deepEqual(broken, []);
});

export const missingChecks = () => rows.flatMap((r) =>
  r.check.split(";").map((s) => s.trim()).filter(Boolean).filter((c) => !resolveCheck(c)).map((c) => `${r.id} (${r.owner}): ${c}`));
