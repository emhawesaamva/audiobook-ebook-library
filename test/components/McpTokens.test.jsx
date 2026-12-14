import { test, expect, afterEach } from "vitest";
import { render, cleanup } from "@testing-library/react";
import McpTokens from "../../src/components/McpTokens.jsx";
import { BrandProvider } from "../../src/kinds/BrandContext.jsx";
import { KindProvider } from "../../src/kinds/KindContext.jsx";
import { brandConfig } from "../../src/brand/index.js";
afterEach(cleanup);

test("P-85 connect instructions", () => {
  const text = (id, kind) => {
    const { container } = render(<BrandProvider brand={brandConfig(id)}><KindProvider kind={kind}><McpTokens profile={{ id: "p", name: "Shelf" }} onToast={() => {}} /></KindProvider></BrandProvider>);
    const t = container.textContent; cleanup(); return t;
  };
  const a = text("audiolib", "audiobook"), e = text("storylib", "ebook");
  expect(a).toContain("https://audiolib.io/api/mcp");
  expect(a).toContain("what should I listen to next?");
  expect(e).toContain("https://storylib.io/api/mcp");
  expect(e).toContain("what should I read next?");
  expect(brandConfig("storylib").mcp.name).toBe("storylib");
});
