import { test, expect, afterEach } from "vitest";
import { render, cleanup } from "@testing-library/react";
import { LoadFailed } from "../../src/App.jsx";
import { KindProvider } from "../../src/kinds/KindContext.jsx";
afterEach(cleanup);

test("P-02 load screens", () => {
  for (const kind of ["audiobook", "ebook"]) {
    const { container } = render(<KindProvider kind={kind}><LoadFailed message="boom" onRetry={() => {}} /></KindProvider>);
    expect(container.textContent).toMatch(/Couldn.t load your libraries/);
    expect(container.textContent).toMatch(/Your books are safe/);
    cleanup();
  }
});
