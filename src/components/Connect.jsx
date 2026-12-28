// The page an assistant sends someone to when they connect it: sign in, choose
// the one library it may use, and say yes or no (api/_lib/oauth-core.js).
//
// The assistant's name is whatever it called itself, so the page also shows
// the address the reader would be sent back to, which it cannot fake.
import { useState, useEffect } from "react";
import supabase from "../lib/supabase.js";
import { listProfiles } from "../lib/db.js";
import { rememberConnect, takeConnect } from "../lib/connect.js";
import Login from "./Login.jsx";
import { btnPrimary, btnSecondary, Spinner } from "./shared.jsx";
import { useBrand } from "../kinds/BrandContext.jsx";
import { useKind } from "../kinds/KindContext.jsx";

const Page = ({ children }) => (
  <div className="flex min-h-screen items-center justify-center p-4">
    <div data-connect className="w-full max-w-md rounded-xl border border-zinc-300/90 bg-white p-6 shadow-sm dark:border-zinc-800 dark:bg-zinc-900">{children}</div>
  </div>
);

export default function Connect({ search = window.location.search, go = (url) => window.location.assign(url) }) {
  const brand = useBrand();
  const { config } = useKind();
  const [session, setSession] = useState(undefined);
  const [request, setRequest] = useState(null);     // { client, host, loopback }
  const [libraries, setLibraries] = useState(null);
  const [chosen, setChosen] = useState(null);
  const [readOnly, setReadOnly] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);         // stops the page
  const [problem, setProblem] = useState(null);     // can be tried again

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => setSession(data.session));
    const { data: sub } = supabase.auth.onAuthStateChange((_e, s) => setSession(s));
    return () => sub.subscription.unsubscribe();
  }, []);

  useEffect(() => {
    fetch(`/api/oauth/authorize${search}`)
      .then(async (r) => {
        const d = await r.json();
        if (!r.ok || !d.client) setError(d.error ?? "This sign-in link didn't work.");
        else setRequest(d);
      })
      .catch(() => setError("Couldn't reach the server. Reload to try again."));
  }, [search]);

  const userId = session?.user?.id;
  useEffect(() => {
    if (!userId) return;
    takeConnect(); // signed in: no need to be brought back here
    listProfiles(userId)
      .then((all) => {
        const mine = all.filter((p) => (p.kind ?? "audiobook") === config.kind);
        setLibraries(mine);
        setChosen(mine[0]?.id ?? null);
      })
      .catch((e) => setError(e.message));
  }, [userId, config.kind]);

  useEffect(() => {
    if (session === null && request) rememberConnect(`/oauth/authorize${search}`);
  }, [session, request, search]);

  const answer = async (allow) => {
    setBusy(true); setProblem(null);
    try {
      const token = (await supabase.auth.getSession()).data.session?.access_token;
      const r = await fetch("/api/oauth/authorize", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ request: Object.fromEntries(new URLSearchParams(search)), allow, profile_id: chosen, can_write: !readOnly }),
      });
      const d = await r.json();
      if (!d.redirect) throw new Error(d.error_description ?? d.error ?? "That didn't work.");
      go(d.redirect);
    } catch (e) {
      setProblem(e.message);
      setBusy(false);
    }
  };

  if (error) {
    return (
      <Page>
        <h1 className="text-lg font-bold">Can't connect</h1>
        <p className="mt-2 text-sm text-zinc-600 dark:text-zinc-300">{error}</p>
        <a href="/" className={`${btnSecondary} mt-4`}>Open {brand.name}</a>
      </Page>
    );
  }
  if (session === undefined || !request) return <Page><Spinner /></Page>;
  if (!session) {
    return (
      <>
        <p data-connect-note className="px-4 pt-6 text-center text-sm text-zinc-600 dark:text-zinc-300">
          Sign in to connect <strong>{request.client}</strong> to {brand.name}.
        </p>
        <Login />
      </>
    );
  }
  if (!libraries) return <Page><Spinner /></Page>;
  if (!libraries.length) {
    return (
      <Page>
        <h1 className="text-lg font-bold">No library yet</h1>
        <p className="mt-2 text-sm text-zinc-600 dark:text-zinc-300">Create a library in {brand.name} first, then connect again.</p>
        <a href="/" className={`${btnPrimary} mt-4`}>Open {brand.name}</a>
      </Page>
    );
  }

  return (
    <Page>
      <h1 className="text-lg font-bold">Connect {request.client} to {brand.name}?</h1>
      <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">
        Signed in as {session.user.email}.{" "}
        <button onClick={() => supabase.auth.signOut({ scope: "local" })} className="cursor-pointer underline">Use another account</button>
      </p>

      <fieldset className="mt-4 space-y-2">
        <legend className="mb-1 text-sm font-medium">Which library may it use?</legend>
        {libraries.map((l) => (
          <label key={l.id} className="flex cursor-pointer items-center gap-2 rounded-lg border border-zinc-300/90 px-3 py-2 text-sm dark:border-zinc-700">
            <input type="radio" name="library" value={l.id} checked={chosen === l.id} onChange={() => setChosen(l.id)} className="accent-accent-500" />
            {l.name}
          </label>
        ))}
      </fieldset>

      <p className="mt-4 text-sm text-zinc-600 dark:text-zinc-300">
        It will be able to see this library's books, ratings and notes{readOnly ? "." : ", and add, change and delete books."}{" "}
        It can{readOnly ? " see" : " also set"} which library card you use, which is shared by all your libraries.
      </p>
      <label className="mt-2 flex w-fit cursor-pointer items-center gap-2 text-sm text-zinc-600 dark:text-zinc-300">
        <input type="checkbox" checked={readOnly} onChange={(e) => setReadOnly(e.target.checked)} className="accent-accent-500" />
        Read-only
      </label>

      <p className="mt-4 rounded-lg bg-zinc-100 px-3 py-2 text-xs text-zinc-600 dark:bg-zinc-800 dark:text-zinc-300">
        You'll be sent to <strong data-connect-host className="break-all">{request.host}</strong>.{" "}
        {request.loopback
          ? "That is a program on this computer. Only continue if you just started connecting one."
          : "Only continue if you know that address and just asked to connect it."}
      </p>

      {problem && <p role="alert" className="mt-3 text-sm text-red-600 dark:text-red-400">{problem}</p>}
      <div className="mt-4 flex justify-end gap-2">
        <button onClick={() => answer(false)} disabled={busy} className={btnSecondary}>Cancel</button>
        <button onClick={() => answer(true)} disabled={busy || !chosen} className={btnPrimary}>{busy ? <Spinner /> : "Connect"}</button>
      </div>
      <p className="mt-3 text-xs text-zinc-500 dark:text-zinc-400">You can disconnect it any time in Settings.</p>
    </Page>
  );
}
