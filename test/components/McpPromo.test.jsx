import { test, expect, afterEach } from "vitest";
import { render, cleanup } from "@testing-library/react";
import { McpPromoCard } from "../../src/App.jsx";
import { KindProvider } from "../../src/kinds/KindContext.jsx";
import { kindConfig } from "../../src/kinds/index.js";
afterEach(cleanup);

test("P-31 mcp promo", () => {
  for (const view of ["list", "covers", "cards"]) {
    const a = render(<KindProvider kind="audiobook"><McpPromoCard view={view} onOpen={() => {}} onDismiss={() => {}} /></KindProvider>).container.textContent; cleanup();
    const e = render(<KindProvider kind="ebook"><McpPromoCard view={view} onOpen={() => {}} onDismiss={() => {}} /></KindProvider>).container.textContent; cleanup();
    expect(a).toContain("ask it what to listen to next");
    expect(e).toContain("ask it what to read next");
  }
  expect(kindConfig("audiobook").prefs.mcpPromoDismissedAt).toBe("mcp_promo_dismissed_at");
  expect(kindConfig("ebook").prefs.mcpPromoDismissedAt).toBe("mcp_promo_dismissed_at_ebook");
});
