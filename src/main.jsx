import { createRoot } from "react-dom/client";
import { useState, useEffect } from "react";
import supabase from "./lib/supabase.js";
import { setAiAccessToken } from "./lib/ai.js";
import Login from "./components/Login.jsx";
import Landing from "./components/Landing.jsx";
import App from "./App.jsx";
import SharePage from "./components/SharePage.jsx";
import Connect from "./components/Connect.jsx";
import { CONNECT_PATH, takeConnect } from "./lib/connect.js";
import { btnPrimary, inputCls, labelCls, Dialog } from "./components/shared.jsx";
import { BrandProvider } from "./kinds/BrandContext.jsx";
import { KindProvider } from "./kinds/KindContext.jsx";
import { resolveBrandId, brandConfig } from "./brand/index.js";
import "./index.css";

setAiAccessToken(async () => (await supabase.auth.getSession()).data.session?.access_token ?? null);

// Which product this is, decided once from the address (plan R1-02).
const brand = brandConfig(resolveBrandId({
  hostname: window.location.hostname,
  search: window.location.search,
  session: (() => { try { return window.sessionStorage; } catch { return null; } })(),
  metaBrand: document.querySelector('meta[name="app-brand"]')?.getAttribute("content") ?? null,
  envDefault: import.meta.env.VITE_DEFAULT_BRAND ?? null,
}));
// index.html's inline script already set it before first paint; this is the
// authoritative pass (it also knows the build default), so drop any other.
for (const c of [...document.documentElement.classList]) {
  if (c.startsWith("brand-") && c !== `brand-${brand.id}`) document.documentElement.classList.remove(c);
}
document.documentElement.classList.add(`brand-${brand.id}`);

// Apply saved theme and display size before first paint to avoid a flash.
// Defaults: light theme, large size.
document.documentElement.classList.toggle(
  "dark",
  localStorage.getItem("lib_theme") === "dark"
);
document.documentElement.classList.toggle(
  "size-large",
  localStorage.getItem("lib_size") !== "compact"
);

function NewPasswordForm({ onDone }) {
  const [password, setPassword] = useState("");
  const [error, setError] = useState(null);
  const save = async (e) => {
    e.preventDefault();
    const { error: err } = await supabase.auth.updateUser({ password });
    if (err) setError(err.message);
    else onDone();
  };
  return (
    <Dialog title="Set a new password" onClose={onDone}>
      <form onSubmit={save} className="space-y-3">
        <div>
          <label className={labelCls}>New password</label>
          <input type="password" required minLength={6} value={password}
            onChange={(e) => setPassword(e.target.value)} className={inputCls} autoComplete="new-password" />
        </div>
        {error && <p className="text-sm text-red-600">{error}</p>}
        <button type="submit" className={`${btnPrimary} w-full`}>Save password</button>
      </form>
    </Dialog>
  );
}

function AuthGate({ startOnLogin = false }) {
  const [session, setSession] = useState(undefined); // undefined = loading
  const [recovery, setRecovery] = useState(false);
  const [showLogin, setShowLogin] = useState(startOnLogin);

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => setSession(data.session));
    const { data: sub } = supabase.auth.onAuthStateChange((event, s) => {
      setSession(s);
      if (event === "PASSWORD_RECOVERY") setRecovery(true);
    });
    return () => sub.subscription.unsubscribe();
  }, []);

  // Signed in on the way to connecting an assistant: go back to that page.
  const userId = session?.user?.id;
  useEffect(() => {
    const address = userId && takeConnect();
    if (address) window.location.replace(address);
  }, [userId]);

  if (session === undefined) {
    return (
      <div className="flex min-h-screen items-center justify-center text-sm text-zinc-500 dark:text-zinc-400">
        Loading…
      </div>
    );
  }
  if (!session) {
    return showLogin
      ? <Login onBack={() => setShowLogin(false)} />
      : <Landing onSignIn={() => setShowLogin(true)} />;
  }
  return (
    <>
      <App session={session} onSignOut={() => supabase.auth.signOut()} />
      {recovery && <NewPasswordForm onDone={() => setRecovery(false)} />}
    </>
  );
}

// Route /share/{profileId} to the public read-only view; everything else through AuthGate.
// Signed-out visitors see the landing page; /signin (or /login) deep-links to the form.
const path = window.location.pathname;
const shareMatch = path.match(/^\/share\/([^/]+)/);
if (shareMatch) {
  createRoot(document.getElementById("root")).render(<SharePage profileId={shareMatch[1]} hostBrand={brand} />);
} else if (path === CONNECT_PATH) {
  createRoot(document.getElementById("root")).render(<BrandProvider brand={brand}><KindProvider kind={brand.defaultKind}><Connect /></KindProvider></BrandProvider>);
} else {
  const startOnLogin = path === "/signin" || path === "/login";
  // The brand's kind for everything signed in or out: the app lists only that
  // kind's libraries (R5-02), so the active library always agrees with it.
  createRoot(document.getElementById("root")).render(<BrandProvider brand={brand}><KindProvider kind={brand.defaultKind}><AuthGate startOnLogin={startOnLogin} /></KindProvider></BrandProvider>);
}
