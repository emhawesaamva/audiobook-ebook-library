import { test, expect, afterEach } from "vitest";
import { render, cleanup } from "@testing-library/react";
import Stats from "../../src/components/Stats.jsx";
import { KindProvider } from "../../src/kinds/KindContext.jsx";
afterEach(cleanup);

const y = new Date().getFullYear();
const books = [1, 2, 3].map((i) => ({ id: String(i), title: `B${i}`, author: "A", narrator: "N", genre: "Fantasy", status: "read", rating: 4, page_count: 300, duration_minutes: 600, date_finished: `${y}-01-0${i}` }));

test("P-68 top lists", () => {
  const titles = (kind) => {
    const { container } = render(<KindProvider kind={kind}><Stats books={books} goals={[]} onSetGoal={() => {}} /></KindProvider>);
    const t = container.textContent; cleanup(); return t;
  };
  const a = titles("audiobook"), e = titles("ebook");
  expect(a).toContain("Top narrators");
  expect(e).not.toContain("Top narrators");
  expect(e).toContain("Top authors");
  expect(e).toContain("Top genres");
});
