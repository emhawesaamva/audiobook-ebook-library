import { test, expect, afterEach } from "vitest";
import { render, cleanup } from "@testing-library/react";
import { BookCardGrid, BookListRow } from "../../src/components/BookCard.jsx";
import { KindProvider } from "../../src/kinds/KindContext.jsx";
afterEach(cleanup);

const noop = () => {};
const book = { id: "1", title: "Dune", author: "Frank Herbert", narrator: "Scott Brick", duration_minutes: 1260, page_count: 688, status: "read", rating: 4.5, loved: true, is_series: false };
const props = { book, onEdit: noop, onDelete: noop, onOpen: noop, onQueueToggle: noop, onAdd: noop, onLibbyHold: noop, onBorrowed: noop };
const as = (kind, el) => render(<KindProvider kind={kind}>{el}</KindProvider>).container.textContent;

test("P-21 card view", () => {
  const a = as("audiobook", <BookCardGrid {...props} />); cleanup();
  const e = as("ebook", <BookCardGrid {...props} />);
  expect(a).toContain("Scott Brick");
  expect(a).toContain("21h");
  expect(e).not.toContain("Scott Brick");
  expect(e).toContain("688 pages");
});

test("P-23 list row", () => {
  const a = as("audiobook", <BookListRow {...props} />); cleanup();
  const e = as("ebook", <BookListRow {...props} />);
  expect(a).toContain("Scott Brick");
  expect(e).not.toContain("Scott Brick");
  expect(e).toContain("688 p");
});
