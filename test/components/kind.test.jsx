// t / tRich and the provider (plan R2-01, R2-02).
import { test, expect, afterEach } from "vitest";
import { render, cleanup } from "@testing-library/react";
import { richText, useKind, KindProvider } from "../../src/kinds/KindContext.jsx";
import AudiblePromo from "../../src/components/AudiblePromo.jsx";

afterEach(cleanup);

test("tRich renders tags and fills placeholders", () => {
  const { container } = render(<p>{richText("Use <strong>{what}</strong> now.", {}, { what: "Paste a list" })}</p>);
  expect(container.innerHTML).toBe("<p>Use <strong>Paste a list</strong> now.</p>");
});

test("a placeholder value is never parsed as markup", () => {
  const { container } = render(<p>{richText("<title>“{title}”</title> is here.", { title: (x) => <em>{x}</em> }, { title: "a <b>x</b>" })}</p>);
  expect(container.textContent).toBe("“a <b>x</b>” is here.");
  expect(container.querySelector("b")).toBeNull();
});

test("the store promo keeps AudioLib's wording, with a hostile title", () => {
  const { container } = render(
    <KindProvider kind="audiobook">
      <AudiblePromo book={{ title: "Fire <strong>x</strong>", author: "A" }} affiliateTag="tag-20" onSubscriber={() => {}} onClose={() => {}} />
    </KindProvider>,
  );
  const text = document.body.textContent;
  expect(text).toContain("This book is on Audible");
  expect(text).toContain("“Fire <strong>x</strong>” is available on Audible — new members can grab their first audiobook free with a trial.");
  expect(document.body.querySelector('a[href^="https://www.audible.com/search?keywords="]').getAttribute("href")).toContain("&tag=tag-20");
  void container;
});

test("an unknown key renders as itself rather than crashing", () => {
  function Probe() { const { t } = useKind(); return <span>{t("no.such.key")}</span>; }
  const err = console.error; console.error = () => {};
  try {
    const { container } = render(<Probe />);
    expect(container.textContent).toBe("no.such.key");
  } finally { console.error = err; }
});
