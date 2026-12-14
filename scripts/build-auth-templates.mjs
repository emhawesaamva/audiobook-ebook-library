// Build the branching auth email templates (plan D-14, owner task F-06).
//
// For each template the plan names, writes supabase/templates/branching/<name>.html:
//
//   {{ if eq .Data.signup_brand "storylib" }}<storylib copy>{{ else }}<audiolib export>{{ end }}
//
// The else branch is the R0-08 export (supabase/templates/audiolib/) byte for
// byte, so an account with no signup_brand gets exactly today's email (INV-1(h)).
// Only the StoryLib copy (supabase/templates/storylib/) is hand-written.
//
// Usage: node scripts/build-auth-templates.mjs [--check]
//   --check  exit 1 if the committed branching files are out of date.
import { mkdirSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { TEMPLATES } from "./export-auth-templates.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const DIR = path.join(ROOT, "supabase", "templates");

export const OPEN = '{{ if eq .Data.signup_brand "storylib" }}';
export const ELSE = "{{ else }}";
export const CLOSE = "{{ end }}";

export function branch(storylib, audiolib) {
  for (const marker of ["{{ else", "{{ end", "{{- else", "{{- end"]) {
    if (storylib.includes(marker) || audiolib.includes(marker)) {
      throw new Error(`template text contains "${marker}"; the branch would nest wrongly`);
    }
  }
  return OPEN + storylib + ELSE + audiolib + CLOSE;
}

export function build() {
  return Object.fromEntries(TEMPLATES.map((name) => [
    name,
    branch(
      readFileSync(path.join(DIR, "storylib", `${name}.html`), "utf8"),
      readFileSync(path.join(DIR, "audiolib", `${name}.html`), "utf8"),
    ),
  ]));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const check = process.argv.includes("--check");
  const out = path.join(DIR, "branching");
  mkdirSync(out, { recursive: true });
  let stale = 0;
  for (const [name, text] of Object.entries(build())) {
    const file = path.join(out, `${name}.html`);
    if (check) {
      if (!existsSync(file) || readFileSync(file, "utf8") !== text) { console.error(`stale: ${file}`); stale++; }
    } else {
      writeFileSync(file, text);
      console.log(`wrote ${path.relative(ROOT, file)}`);
    }
  }
  if (stale) process.exit(1);
}
