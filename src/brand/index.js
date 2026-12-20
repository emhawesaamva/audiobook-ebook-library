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

// The browser tab's title for a library (P-09).
export function pageTitle(libraryName, brand) {
  return `${libraryName} · ${brand.titleSuffix}`;
}

// The brand whose kind a library has.
export function brandForKind(kind) {
  return Object.values(BRANDS).find((b) => b.defaultKind === kind) ?? BRANDS[DEFAULT_BRAND];
}

// The other product, for the header link between the two sites. Null if it
// isn't live yet.
export function siblingBrand(brand) {
  return Object.values(BRANDS).find((b) => b.id !== brand.id && b.live) ?? null;
}

// A production host is one of the brands' own domains (with or without www).
export function isProductionHost(hostname = "") {
  const h = hostname.replace(/^www\./, "");
  return Object.values(BRANDS).some((b) => b.domain === h);
}

// Where a share page goes, given the host it was opened on and the shared
// library's kind (D-16):
//   - on a production host, a library of this host's kind renders here; one of
//     the other brand's kind redirects to that brand's domain if that brand is
//     live, and otherwise is "not found";
//   - on any other host (localhost, previews) the page takes its brand from the
//     library's kind, so preview share links render right without ?app=.
export function shareDecision({ hostname, pathname, hostBrand, kind }) {
  const owner = brandForKind(kind ?? hostBrand.defaultKind);
  if (!isProductionHost(hostname)) return { render: owner };
  if (owner.id === hostBrand.id) return { render: hostBrand };
  if (owner.live) return { redirect: `https://${owner.domain}${pathname}` };
  return { notFound: true };
}

// The fields every "the app recommended this" insert writes. All three paths
// (auto-recommender, Recommend's Add, the crowd-pick nudge) go through here.
export function recommendationFields(brand) {
  return { recommended_by: brand.recommenderName };
}
