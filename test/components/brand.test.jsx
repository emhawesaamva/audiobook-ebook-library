// The brand reaches the chrome through BrandProvider (plan R1-03).
import { describe, test, expect, afterEach } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";
import Landing from "../../src/components/Landing.jsx";
import { BrandProvider } from "../../src/kinds/BrandContext.jsx";
import { brandConfig } from "../../src/brand/index.js";

afterEach(cleanup);

const renderAs = (id) => render(<BrandProvider brand={brandConfig(id)}><Landing onSignIn={() => {}} /></BrandProvider>);

describe("Landing wordmark, mockup title and footer", () => {
  test("AudioLib by default, with no provider", () => {
    render(<Landing onSignIn={() => {}} />);
    expect(screen.getAllByText("AudioLib").length).toBeGreaterThan(0);
    expect(screen.getByText(`© ${new Date().getFullYear()} AudioLib.io`)).toBeTruthy();
  });

  test("StoryLib under the storylib brand", () => {
    renderAs("storylib");
    expect(screen.getAllByText("StoryLib").length).toBeGreaterThan(0);
    expect(screen.getAllByText("StoryLib.io").length).toBeGreaterThan(0);
    expect(screen.getByText(`© ${new Date().getFullYear()} StoryLib.io`)).toBeTruthy();
  });
});
