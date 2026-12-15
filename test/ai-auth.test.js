// The AI proxy only answers signed-in callers, so claudeFetch sends the
// Supabase access token main.jsx registers.
import test from "node:test";
import assert from "node:assert/strict";
import { claudeFetch, setAiAccessToken } from "../src/lib/ai.js";

function capture() {
  const calls = [];
  globalThis.fetch = async (url, init = {}) => {
    calls.push({ url, headers: init.headers });
    return { text: async () => "{}" };
  };
  return calls;
}

test("claudeFetch sends the session token when there is one", async () => {
  const real = globalThis.fetch;
  try {
    const calls = capture();
    setAiAccessToken(async () => "tok");
    await claudeFetch({}, { "x-force-gemini": "1" });
    assert.equal(calls[0].url, "/v1/messages");
    assert.equal(calls[0].headers.Authorization, "Bearer tok");
    assert.equal(calls[0].headers["x-force-gemini"], "1");
  } finally {
    globalThis.fetch = real;
    setAiAccessToken(async () => null);
  }
});

test("claudeFetch sends no Authorization header when signed out", async () => {
  const real = globalThis.fetch;
  try {
    const calls = capture();
    await claudeFetch({});
    assert.equal("Authorization" in calls[0].headers, false);
  } finally {
    globalThis.fetch = real;
  }
});
