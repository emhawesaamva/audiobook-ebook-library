// The sign-up call per brand (D-14, R8-04): AudioLib's is unchanged; StoryLib's
// tags the account and sends the confirmation link back to its own origin.
import { test, expect, vi, afterEach } from "vitest";
import { render, cleanup, fireEvent, waitFor } from "@testing-library/react";

const signUp = vi.fn(async () => ({ data: { session: null }, error: null }));
vi.mock("../../src/lib/supabase.js", () => ({
  default: {
    auth: { signUp },
    from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: null }) }) }) }),
  },
}));

const { default: Login } = await import("../../src/components/Login.jsx");
const { BrandProvider } = await import("../../src/kinds/BrandContext.jsx");
const { KindProvider } = await import("../../src/kinds/KindContext.jsx");
const { brandConfig } = await import("../../src/brand/index.js");
afterEach(() => { cleanup(); signUp.mockClear(); });

async function signUpAs(brandId) {
  const brand = brandConfig(brandId);
  const { container, getAllByText } = render(
    <BrandProvider brand={brand}><KindProvider kind={brand.defaultKind}><Login /></KindProvider></BrandProvider>,
  );
  fireEvent.click(getAllByText("Create account").find((el) => el.tagName === "BUTTON"));
  fireEvent.change(container.querySelector("input[type=email]"), { target: { value: "reader@example.test" } });
  fireEvent.change(container.querySelector("input[type=password]"), { target: { value: "secret-123" } });
  fireEvent.submit(container.querySelector("form"));
  await waitFor(() => expect(signUp).toHaveBeenCalledTimes(1));
  return signUp.mock.calls[0][0];
}

test("AudioLib's sign-up sends exactly email and password", async () => {
  expect(await signUpAs("audiolib")).toEqual({ email: "reader@example.test", password: "secret-123" });
});

test("R8-04 StoryLib's sign-up returns to its own origin and tags the account", async () => {
  expect(await signUpAs("storylib")).toEqual({
    email: "reader@example.test", password: "secret-123",
    options: { emailRedirectTo: window.location.origin, data: { signup_brand: "storylib" } },
  });
});
