// F-06 / D-14: send all five auth emails through a real (local) Supabase stack
// using the branching templates, and check each body against its source.
// LOCAL STACK ONLY. Never point this at a hosted project.
//
// Usage: node scripts/verify-auth-templates-local.mjs <empty-workdir>
//
// Copies supabase/ into <workdir> with its own project_id and ports (544xx, so
// the usual 543xx stack can keep running), turns on confirmations and the five
// templates, starts it, then for each brand (absent / "storylib") triggers the
// confirmation, recovery, magic link, invite and email change emails. Each
// received HTML body, with the link and new address put back as template
// tags, must equal the brand's source file byte for byte.
import { execSync } from "node:child_process";
import { cpSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { TEMPLATES } from "./export-auth-templates.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const WORKDIR = process.argv[2];
if (!WORKDIR) throw new Error("usage: verify-auth-templates-local.mjs <empty-workdir>");
const API = "http://127.0.0.1:54421";
const MAIL = "http://127.0.0.1:54424";
const SUBJECTS = JSON.parse(readFileSync(path.join(ROOT, "supabase/templates/audiolib/manifest.json"), "utf8")).templates;

cpSync(path.join(ROOT, "supabase"), path.join(WORKDIR, "supabase"), { recursive: true });
const cfgPath = path.join(WORKDIR, "supabase/config.toml");
let cfg = readFileSync(cfgPath, "utf8")
  .replace(/^project_id = .*$/m, 'project_id = "storylib-email-verify"')
  .replace(/^(\s*(?:port|shadow_port) = )543(\d\d)$/gm, "$1544$2")
  .replace(/^inspector_port = 8083$/m, "inspector_port = 8183")
  .replace(/(\[auth\.email\][^[]*?)enable_confirmations = false/, "$1enable_confirmations = true")
  .replace(/(\[db\.seed\][^[]*?)enabled = true/, "$1enabled = false");
for (const name of TEMPLATES) {
  cfg += `\n[auth.email.template.${name}]\nsubject = ${JSON.stringify(SUBJECTS[name].subject)}\ncontent_path = "./supabase/templates/branching/${name}.html"\n`;
}
writeFileSync(cfgPath, cfg);

const sh = (cmd) => execSync(cmd, { cwd: WORKDIR, stdio: ["ignore", "pipe", "pipe"] }).toString();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function keys() {
  const out = sh("supabase status -o env");
  const get = (...names) => {
    for (const n of names) { const m = out.match(new RegExp(`^${n}="?([^"\\n]+)"?`, "m")); if (m) return m[1]; }
    throw new Error(`none of ${names} in supabase status`);
  };
  return { anon: get("ANON_KEY", "PUBLISHABLE_KEY"), service: get("SERVICE_ROLE_KEY", "SECRET_KEY") };
}

async function mail(to, subject) {
  for (let i = 0; i < 30; i++) {
    const list = await (await fetch(`${MAIL}/api/v1/search?query=${encodeURIComponent(`to:${to}`)}`)).json();
    const msg = (list.messages ?? []).find((m) => m.Subject === subject);
    if (msg) return (await (await fetch(`${MAIL}/api/v1/message/${msg.ID}`)).json()).HTML;
    await sleep(500);
  }
  const all = await (await fetch(`${MAIL}/api/v1/messages?limit=50`)).json();
  console.error(`no "${subject}" to ${to}; mailbox has:`, (all.messages ?? []).map((m) => `${m.To?.[0]?.Address} | ${m.Subject}`));
  return null;
}

// Put the per-email values back as the template tags they came from, and undo
// the mail transport's own encoding (CRLF line ends and one closing CRLF, which
// every email gets whatever its template says).
const untemplate = (html, newEmail) => {
  let out = html.replace(/\r\n/g, "\n").replace(/\n$/, "").replace(/href="[^"]*\/auth\/v1\/verify\?[^"]*"/g, 'href="{{ .ConfirmationURL }}"');
  if (newEmail) out = out.split(newEmail).join("{{ .NewEmail }}");
  return out;
};

console.error("starting stack in", WORKDIR);
try { sh("supabase stop --no-backup"); } catch { /* not running */ }
sh("supabase start -x studio,imgproxy,vector,logflare,edge-runtime,realtime,storage-api,postgres-meta,supavisor");
await sleep(3000); // let auth settle before the first request
let failed = 0;
try {
  const { anon, service } = keys();
  const H = (key, token) => ({ apikey: key, Authorization: `Bearer ${token ?? key}`, "Content-Type": "application/json" });
  const post = (p, body, h = H(anon)) => fetch(`${API}${p}`, { method: "POST", headers: h, body: JSON.stringify(body) });

  // For its first seconds the local stack sends Supabase's built-in templates
  // (custom ones load a little after start), so send throwaway sign-ups until
  // one arrives with the configured subject.
  for (let i = 0; ; i++) {
    if (i === 20) throw new Error("custom templates never loaded");
    const warm = `verify-warmup-${i}-${Date.now()}@example.test`;
    await post("/auth/v1/signup", { email: warm, password: "verify-password-123" });
    await sleep(1500);
    const list = await (await fetch(`${MAIL}/api/v1/search?query=${encodeURIComponent(`to:${warm}`)}`)).json();
    if ((list.messages ?? []).some((m) => m.Subject === SUBJECTS.confirmation.subject)) break;
  }

  for (const brand of [null, "storylib"]) {
    const dir = brand ?? "audiolib";
    const tag = `${dir}-${Date.now()}`;
    const data = brand ? { signup_brand: brand } : undefined;
    const email = `verify-${tag}@example.test`;
    const password = "verify-password-123";
    const got = {};

    const signup = await post("/auth/v1/signup", { email, password, ...(data ? { data } : {}) });
    if (!signup.ok) console.error(`signup ${signup.status}: ${(await signup.text()).slice(0, 300)}`);
    got.confirmation = { html: await mail(email, SUBJECTS.confirmation.subject) };
    // Confirm by the admin API so the account can sign in.
    const users = await (await fetch(`${API}/auth/v1/admin/users?per_page=200`, { headers: H(service) })).json();
    const user = users.users.find((u) => u.email === email);
    await fetch(`${API}/auth/v1/admin/users/${user.id}`, { method: "PUT", headers: H(service), body: JSON.stringify({ email_confirm: true }) });

    await sleep(1500);
    await post("/auth/v1/recover", { email });
    got.recovery = { html: await mail(email, SUBJECTS.recovery.subject) };

    await sleep(1500);
    await post("/auth/v1/otp", { email, create_user: false });
    got.magic_link = { html: await mail(email, SUBJECTS.magic_link.subject) };

    const session = await (await post("/auth/v1/token?grant_type=password", { email, password })).json();
    const newEmail = `verify-new-${tag}@example.test`;
    await sleep(1500);
    await fetch(`${API}/auth/v1/user`, { method: "PUT", headers: H(anon, session.access_token), body: JSON.stringify({ email: newEmail }) });
    got.email_change = { html: (await mail(newEmail, SUBJECTS.email_change.subject)) ?? (await mail(email, SUBJECTS.email_change.subject)), newEmail };

    const invited = `verify-invite-${tag}@example.test`;
    await post("/auth/v1/invite", { email: invited, ...(data ? { data } : {}) }, H(service));
    got.invite = { html: await mail(invited, SUBJECTS.invite.subject) };

    for (const name of TEMPLATES) {
      const want = readFileSync(path.join(ROOT, "supabase/templates", dir, `${name}.html`), "utf8");
      const { html, newEmail: ne } = got[name];
      const ok = html != null && untemplate(html, ne) === want;
      if (!ok) failed++;
      console.log(`${ok ? "ok  " : "FAIL"} ${dir.padEnd(8)} ${name}`);
      if (!ok) console.log(`  want: ${JSON.stringify(want)}\n  got:  ${JSON.stringify(html && untemplate(html, ne))}`);
    }
  }
} finally {
  sh("supabase stop --no-backup");
}
console.log(failed ? `${failed} email(s) differ` : "all 10 emails match their source byte for byte");
process.exit(failed ? 1 : 0);
