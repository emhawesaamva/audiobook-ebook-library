// Which product this page is: AudioLib or StoryLib. Resolved once at startup
// (main.jsx) and never again. Pure and Node-safe. (Plan Part D, R1-02)
import audiolib from "./audiolib.js";
import storylib from "./storylib.js";

export const BRANDS = { audiolib, storylib };
export const DEFAULT_BRAND = "audiolib";
const SESSION_KEY = "app_brand";

export function brandConfig(id) {
  const b = BRANDS[id];
  if (!b) throw new Error(`Unknown brand: ${id}`);
  return b;
}

// Only these hosts may switch brand with ?app=. On a production domain the
// address alone decides, so a crafted link can't dress audiolib.io up as
// StoryLib.
export function allowsOverride(hostname = "") {
  return hostname === "localhost" || hostname === "127.0.0.1" || hostname.endsWith(".vercel.app");
}

// Order: ?app= override (allowed hosts only, remembered for the tab in
// sessionStorage) → <meta name="app-brand"> in the served HTML → the build's
// VITE_DEFAULT_BRAND → "audiolib". Unknown ids are ignored at every step.
export function resolveBrandId({ hostname = "", search = "", session = null, metaBrand = null, envDefault = null } = {}) {
  const known = (id) => (id && BRANDS[id] ? id : null);
  if (allowsOverride(hostname)) {
    const fromQuery = known(new URLSearchParams(search).get("app"));
    if (fromQuery) {
      try { session?.setItem(SESSION_KEY, fromQuery); } catch { /* storage blocked */ }
      return fromQuery;
    }
    let remembered = null;
    try { remembered = known(session?.getItem(SESSION_KEY)); } catch { /* storage blocked */ }
    if (remembered) return remembered;
  }
  return known(metaBrand) ?? known(envDefault) ?? DEFAULT_BRAND;
}

// The fields every "the app recommended this" insert writes. All three paths
// (auto-recommender, Recommend's Add, the crowd-pick nudge) go through here.
export function recommendationFields(brand) {
  return { recommended_by: brand.recommenderName };
}
