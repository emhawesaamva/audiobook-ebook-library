import { test, expect, afterEach, vi } from "vitest";
import { render, cleanup, screen, fireEvent, waitFor } from "@testing-library/react";
import { BrandProvider } from "../../src/kinds/BrandContext.jsx";
import { KindProvider } from "../../src/kinds/KindContext.jsx";
import { brandConfig } from "../../src/brand/index.js";

let session = { user: { id: "u", email: "reader@example.com" }, access_token: "jwt" };
vi.mock("../../src/lib/supabase.js", () => ({ default: {
  auth: {
    getSession: async () => ({ data: { session } }),
    onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }), signOut: async () => {},
  },
  from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: null }) }) }) }),
} }));
vi.mock("../../src/lib/db.js", () => ({ listProfiles: async () => [
  { id: "a1", name: "Commute", kind: "audiobook" }, { id: "e1", name: "Kindle Shelf", kind: "ebook" }, { id: "a2", name: "Kids", kind: "audiobook" },
] }));
const { default: Connect } = await import("../../src/components/Connect.jsx");
afterEach(() => { cleanup(); vi.unstubAllGlobals(); window.sessionStorage.clear(); });

const open = (replies) => {
  const calls = [], went = [];
  vi.stubGlobal("fetch", async (url, init) => { calls.push({ url, init }); const [ok, d] = init ? replies.post : replies.get; return { ok, json: async () => d }; });
  render(<BrandProvider brand={brandConfig("audiolib")}><KindProvider kind="audiobook"><Connect search="?client_id=c&state=s" go={(u) => went.push(u)} /></KindProvider></BrandProvider>);
  return { calls, went };
};
const GOOD = [true, { client: "Claude", host: "claude.ai", loopback: false }];

test("shows who asks and where it leads, and sends the library and access chosen", async () => {
  session = { user: { id: "u", email: "reader@example.com" }, access_token: "jwt" };
  const { calls, went } = open({ get: GOOD, post: [true, { redirect: "https://claude.ai/cb?code=x" }] });
  await screen.findByText("Connect Claude to AudioLib?");
  expect(document.querySelector("[data-connect-host]").textContent).toBe("claude.ai");
  expect(screen.queryByText("Kindle Shelf")).toBeNull();
  fireEvent.click(screen.getByLabelText("Kids"));
  fireEvent.click(screen.getByLabelText("Read-only"));
  fireEvent.click(screen.getByRole("button", { name: "Connect" }));
  await waitFor(() => expect(went).toEqual(["https://claude.ai/cb?code=x"]));
  const post = calls.at(-1).init;
  expect(post.headers.Authorization).toBe("Bearer jwt");
  expect(JSON.parse(post.body)).toEqual({ request: { client_id: "c", state: "s" }, allow: true, profile_id: "a2", can_write: false });
});

test("a bad link is explained and leads nowhere", async () => {
  const { went } = open({ get: [false, { error: "This sign-in link isn't valid." }] });
  await screen.findByText("This sign-in link isn't valid.");
  expect(screen.queryByRole("button", { name: "Connect" })).toBeNull();
  expect(went).toEqual([]);
});

test("signed out: asks for a sign-in, and remembers to come back", async () => {
  session = null;
  open({ get: GOOD });
  await screen.findByText(/Sign in to connect/);
  await waitFor(() => expect(window.sessionStorage.getItem("connect_request")).toContain("/oauth/authorize?client_id=c&state=s"));
});
