import { afterEach, beforeEach, describe, expect, it, jest } from "@jest/globals";
import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { TOKEN_KEY } from "../session/SessionContexts.ts";
import SessionProvider from "../session/SessionProvider.tsx";
import SignedInLayout from "./SignedInLayout.tsx";

const originalFetch = globalThis.fetch;

beforeEach(() => {
  localStorage.setItem(TOKEN_KEY, "token-123");
  globalThis.fetch = jest.fn<typeof fetch>().mockReturnValue(new Promise(() => {}));
});

afterEach(() => {
  localStorage.clear();
  globalThis.fetch = originalFetch;
});

describe("SignedInLayout", () => {
  it("lets the navbar span the window instead of a narrow centered column", () => {
    render(
      <MemoryRouter>
        <SessionProvider>
          <SignedInLayout />
        </SessionProvider>
      </MemoryRouter>,
    );

    const navbar = screen.getByText("Sunday School Scheduler").parentElement!;
    expect(navbar).not.toHaveClass("max-w-2xl");
    expect(navbar).not.toHaveClass("mx-auto");
    expect(navbar).toHaveClass("flex-wrap", "justify-between");
    expect(screen.getByRole("button", { name: "Sign out" })).toBeInTheDocument();
  });
});
