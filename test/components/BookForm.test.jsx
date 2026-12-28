import { test, expect, afterEach } from "vitest";
import { render, cleanup, fireEvent } from "@testing-library/react";
import BookForm, { duplicateOf } from "../../src/components/BookForm.jsx";
import { KindProvider } from "../../src/kinds/KindContext.jsx";
afterEach(cleanup);

const noop = () => {};
const form = (kind, book = { id: "1", title: "Dune", author: "F", status: "read" }) =>
  render(<KindProvider kind={kind}><BookForm book={book} onSave={noop} onSaveSeries={noop} onClose={noop} onToast={noop} /></KindProvider>).container;
const options = (c, value) => [...c.querySelectorAll(`select:has(option[value="${value}"]) option`)].map((o) => o.textContent);

test("P-39 fields", () => {
  const a = form("audiobook"); expect(a.textContent).toContain("Narrator"); cleanup();
  const e = form("ebook"); expect(e.textContent).not.toContain("Narrator");
  // With no narrator beside it, Status takes the full row.
  const statusRow = e.querySelector('select:has(option[value="wanttoread"])').closest("div.grid");
  expect(statusRow.className).not.toContain("grid-cols-2");
});

test("P-40 status labels", () => {
  expect(options(form("audiobook"), "wanttoread")).toContain("Want to Listen"); cleanup();
  const e = options(form("ebook"), "wanttoread");
  expect(e).toContain("Want to Read");
  expect(e).not.toContain("Want to Listen");
});

test("P-41 genre groups", () => {
  const groups = (c) => [...c.querySelectorAll("optgroup")].map((g) => g.label);
  expect(groups(form("audiobook"))).toContain("Young Listeners"); cleanup();
  const e = groups(form("ebook"));
  expect(e).toContain("Young Readers");
  expect(e).not.toContain("Young Listeners");
});

test("P-42 more details", () => {
  const open = (c) => { const b = [...c.querySelectorAll("button")].find((x) => /More details/.test(x.textContent)); if (b) fireEvent.click(b); return c; };
  const a = open(form("audiobook"));
  expect(a.querySelector('input[aria-label="Hours"]')).not.toBeNull(); cleanup();
  const e = open(form("ebook", { id: "1", title: "Dune", author: "F", status: "read", page_count: 688 }));
  expect(e.querySelector('input[aria-label="Hours"]')).toBeNull();
  expect(e.textContent).toContain("Pages");
  expect([...e.querySelectorAll('input[type="number"]')].some((i) => i.value === "688")).toBe(true);
});

test("a new book already on the shelf is said to be a duplicate", () => {
  const owned = [
    { id: "1", title: "Dune", author: "Frank Herbert", status: "read", asin: "B1" },
    { id: "2", title: "Run", author: "Blake Crouch", status: "wanttoread" },
  ];
  expect(duplicateOf({ title: "dune: A Novel", author: "Frank Herbert" }, owned)?.id).toBe("1");
  expect(duplicateOf({ title: "Something Else", asin: "B1" }, owned)?.id).toBe("1");
  // Same short title, a different writer: not the same book.
  expect(duplicateOf({ title: "Run", author: "Ann Patchett" }, owned)).toBeNull();
  expect(duplicateOf({ title: "" }, owned)).toBeNull();

  const add = (book) => render(<KindProvider kind="audiobook"><BookForm book={book} owned={owned} onSave={noop} onSaveSeries={noop} onClose={noop} onToast={noop} /></KindProvider>).container;
  const c = add({ title: "Dune", author: "Frank Herbert" });
  expect(c.querySelector("[data-duplicate-note]").textContent).toContain("Listened");
  cleanup();
  // Editing the book itself is not a duplicate of itself.
  expect(add(owned[0]).querySelector("[data-duplicate-note]")).toBeNull();
});

test("the form takes a heading, for asking for a rating after Finished", () => {
  const c = render(<KindProvider kind="audiobook"><BookForm book={{ id: "1", title: "Dune", status: "read" }} heading="Finished. Rate it?" onSave={noop} onSaveSeries={noop} onClose={noop} onToast={noop} /></KindProvider>).container;
  expect(c.ownerDocument.body.textContent).toContain("Finished. Rate it?");
  expect(c.ownerDocument.body.textContent).toContain("Rating");
});
