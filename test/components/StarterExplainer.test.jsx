import { test, expect, afterEach } from "vitest";
import { render, cleanup } from "@testing-library/react";
import { RecExplainerCard } from "../../src/App.jsx";
import { BrandProvider } from "../../src/kinds/BrandContext.jsx";
import { brandConfig } from "../../src/brand/index.js";
afterEach(cleanup);

test("P-30 starter explainer", () => {
  for (const view of ["list", "covers", "cards"]) {
    for (const [id, name] of [["audiolib", "AudioLib"], ["storylib", "StoryLib"]]) {
      const { container } = render(<BrandProvider brand={brandConfig(id)}><RecExplainerCard view={view} /></BrandProvider>);
      expect(container.textContent).toContain(`recommended for you by ${name}`);
      cleanup();
    }
  }
});
