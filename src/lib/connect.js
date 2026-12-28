// The connector's sign-in page: remembering the request while someone signs
// in. Google sends them back to the site's front page, not to where they were,
// so the address is kept for this tab and returned to (main.jsx).
const KEY = "connect_request";
const KEEP_MS = 15 * 60_000;
export const CONNECT_PATH = "/oauth/authorize";

export function rememberConnect(address, store = window.sessionStorage, now = Date.now()) {
  try { store.setItem(KEY, JSON.stringify([address, now])); } catch { /* storage blocked */ }
}
export function takeConnect(store = window.sessionStorage, now = Date.now()) {
  try {
    const raw = store.getItem(KEY);
    store.removeItem(KEY);
    const [address, at] = JSON.parse(raw ?? "[]");
    return typeof address === "string" && address.startsWith(`${CONNECT_PATH}?`) && now - at < KEEP_MS ? address : null;
  } catch { return null; }
}
