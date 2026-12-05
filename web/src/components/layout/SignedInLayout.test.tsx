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

  it("sets the app name in the heading font", () => {
    render(
      <MemoryRouter>
        <SessionProvider>
          <SignedInLayout />
        </SessionProvider>
      </MemoryRouter>,
    );

    expect(screen.getByText("Sunday School Scheduler")).toHaveClass("font-heading");
  });

  it("gives the navbar its own background, with hover and focus colors that show against it", async () => {
    // A leader, so the page links render too.
    globalThis.fetch = jest.fn<typeof fetch>().mockResolvedValue({
      ok: true,
      status: 200,
      json: () => Promise.resolve({ name: "Sister Lee", role: "leader" }),
    } as Response);
    render(
      <MemoryRouter>
        <SessionProvider>
          <SignedInLayout />
        </SessionProvider>
      </MemoryRouter>,
    );

    expect(screen.getByRole("banner")).toHaveClass("bg-gray-100", "dark:bg-gray-800");
    const controls = [
      await screen.findByRole("link", { name: "Schedule" }),
      screen.getByRole("button", { name: "Sign out" }),
    ];
    for (const control of controls) {
      expect(control).toHaveClass("hover:bg-gray-200", "dark:hover:bg-gray-700", "dark:focus-visible:outline-blue-400");
    }
  });
});
