// The secondary creator is a role, not the narrator column (plan R3-04).
import { test, expect, afterEach } from "vitest";
import { render, cleanup } from "@testing-library/react";
import { KindProvider } from "../../src/kinds/KindContext.jsx";
import { kindConfig } from "../../src/kinds/index.js";
import { BookCardGrid, BookListRow } from "../../src/components/BookCard.jsx";
import Stats from "../../src/components/Stats.jsx";
import BookForm from "../../src/components/BookForm.jsx";

afterEach(cleanup);
const AUDIO = kindConfig("audiobook");
const NONE = { ...AUDIO, fields: AUDIO.fields.filter((f) => f.role !== "secondaryCreator") };
const book = { id: "1", title: "Dune", author: "Frank Herbert", narrator: "Scott Brick", duration_minutes: 1260, status: "read", rating: 5, date_finished: `${new Date().getFullYear()}-01-01` };
const noop = () => {};
const cardProps = { book, onEdit: noop, onDelete: noop, onOpen: noop, onQueueToggle: noop, onAdd: noop, onLibbyHold: noop, onBorrowed: noop };

const renderWith = (config, el) => render(<KindProvider config={config}>{el}</KindProvider>).container;

test("the audiobook kind shows, edits and tallies the narrator", () => {
  expect(renderWith(AUDIO, <BookCardGrid {...cardProps} />).textContent).toContain("Scott Brick");
  cleanup();
  expect(renderWith(AUDIO, <BookListRow {...cardProps} />).textContent).toContain("Scott Brick");
  cleanup();
  expect(renderWith(AUDIO, <Stats books={[book, { ...book, id: "2" }, { ...book, id: "3" }]} goals={[]} onSetGoal={noop} />).textContent).toContain("Top narrators");
  cleanup();
  expect(renderWith(AUDIO, <BookForm book={book} onSave={noop} onSaveSeries={noop} onClose={noop} onToast={noop} />).textContent).toContain("Narrator");
});

test("a kind without a secondary creator shows, edits and tallies none", () => {
  expect(renderWith(NONE, <BookCardGrid {...cardProps} />).textContent).not.toContain("Scott Brick");
  cleanup();
  expect(renderWith(NONE, <BookListRow {...cardProps} />).textContent).not.toContain("Scott Brick");
  cleanup();
  expect(renderWith(NONE, <Stats books={[book, { ...book, id: "2" }, { ...book, id: "3" }]} goals={[]} onSetGoal={noop} />).textContent).not.toContain("Top narrators");
  cleanup();
  const form = renderWith(NONE, <BookForm book={book} onSave={noop} onSaveSeries={noop} onClose={noop} onToast={noop} />);
  expect(form.textContent).not.toContain("Narrator");
  expect(form.querySelector('input[value="Scott Brick"]')).toBeNull();
});
