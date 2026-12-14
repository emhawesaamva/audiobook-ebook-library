// F-06 / D-14: the branching auth email templates.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { TEMPLATES } from "../scripts/export-auth-templates.mjs";
import { build, branch, OPEN, ELSE, CLOSE } from "../scripts/build-auth-templates.mjs";

const read = (p) => readFileSync(new URL(`../supabase/templates/${p}`, import.meta.url), "utf8");

// Render just the one if/else the generator writes, the way Go's text/template would.
function render(tpl, brand) {
  assert.ok(tpl.startsWith(OPEN) && tpl.endsWith(CLOSE));
  const body = tpl.slice(OPEN.length, -CLOSE.length);
  const i = body.indexOf(ELSE);
  return brand === "storylib" ? body.slice(0, i) : body.slice(i + ELSE.length);
}

test("F-06: committed branching templates are up to date", () => {
  const built = build();
  for (const name of TEMPLATES) assert.equal(read(`branching/${name}.html`), built[name], name);
});

test("F-06/INV-1(h): without signup_brand each email is the R0-08 export byte for byte", () => {
  for (const name of TEMPLATES) {
    const tpl = read(`branching/${name}.html`);
    assert.equal(render(tpl, undefined), read(`audiolib/${name}.html`), name);
    assert.equal(render(tpl, "audiolib"), read(`audiolib/${name}.html`), name);
  }
});

test("F-06: with signup_brand storylib each email names StoryLib and keeps the link", () => {
  for (const name of TEMPLATES) {
    const out = render(read(`branching/${name}.html`), "storylib");
    assert.match(out, /StoryLib/, name);
    assert.match(out, /href="\{\{ \.ConfirmationURL \}\}"/, name);
    assert.doesNotMatch(out, /AudioLib/i, name);
  }
});

test("F-06: email_change keeps the new address in both brands", () => {
  const tpl = read("branching/email_change.html");
  for (const brand of [undefined, "storylib"]) assert.match(render(tpl, brand), /\{\{ \.NewEmail \}\}/);
});

test("F-06: text that would close the branch early is refused", () => {
  assert.throws(() => branch("a {{ end }} b", "c"), /nest/);
  assert.throws(() => branch("a", "{{ else }}"), /nest/);
});
