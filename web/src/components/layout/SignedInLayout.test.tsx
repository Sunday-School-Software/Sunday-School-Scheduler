import { afterEach, beforeEach, describe, expect, it, jest } from "@jest/globals";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router";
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

function mockCaller(role: "leader" | "teacher") {
  globalThis.fetch = jest.fn<typeof fetch>().mockResolvedValue({
    ok: true,
    status: 200,
    json: () => Promise.resolve({ name: "Sister Lee", role }),
  } as Response);
}

function renderAt(path: string) {
  render(
    <MemoryRouter initialEntries={[path]}>
      <SessionProvider>
        <Routes>
          <Route element={<SignedInLayout />}>
            <Route path="/schedule" element={<p>Schedule page</p>} />
            <Route path="/people" element={<p>People page</p>} />
            <Route path="/assignments" element={<p>Assignments page</p>} />
          </Route>
        </Routes>
      </SessionProvider>
    </MemoryRouter>,
  );
}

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

  describe("menu on a phone", () => {
    async function openableMenu() {
      mockCaller("leader");
      renderAt("/schedule");
      const button = await screen.findByRole("button", { name: "Menu" });
      const menu = document.getElementById(button.getAttribute("aria-controls")!)!;
      return { button, menu, user: userEvent.setup() };
    }

    it("starts closed, opens over the page from the right, and closes from its close button", async () => {
      const { button, menu, user } = await openableMenu();

      expect(button).toHaveClass("sm:hidden");
      expect(button).toHaveAttribute("aria-expanded", "false");
      // Closed, the panel sits off the right edge and out of the tab order; from sm up it's a row.
      expect(menu).toHaveClass("invisible", "translate-x-full", "sm:visible", "sm:static", "sm:translate-x-0");
      expect(menu).toContainElement(screen.getByRole("link", { name: "Schedule" }));
      expect(menu).toContainElement(screen.getByRole("button", { name: "Sign out" }));

      await user.click(button);
      expect(button).toHaveAttribute("aria-expanded", "true");
      // Open, it's a full-height panel that slides in from the right, with its links and Sign out
      // on the right, and focus moves into it because it covers the Menu button.
      expect(menu).toHaveClass("visible", "translate-x-0", "absolute", "inset-y-0", "right-0", "items-end");
      expect(menu).not.toHaveClass("invisible", "translate-x-full");
      expect(screen.getByRole("navigation", { name: "Pages" })).toHaveClass("items-end");
      const close = screen.getByRole("button", { name: "Close menu" });
      expect(close).toHaveFocus();

      await user.click(close);
      expect(button).toHaveAttribute("aria-expanded", "false");
      expect(menu).toHaveClass("invisible", "translate-x-full");
      expect(button).toHaveFocus();
    });

    it("darkens the page while open, keeps it out of reach, and closes on a tap outside", async () => {
      const { button, menu, user } = await openableMenu();
      const backdrop = menu.previousElementSibling as HTMLElement;
      const page = screen.getByText("Schedule page").parentElement!;

      // The drawer and backdrop sit in a screen-sized layer that clips the closed drawer, so a phone
      // doesn't count it as page width and zoom the page out. Closed, the layer lets taps through.
      const layer = menu.parentElement!;
      expect(layer).toHaveClass("fixed", "inset-0", "overflow-hidden", "pointer-events-none", "sm:static");
      expect(backdrop).toHaveClass("bg-black/50", "opacity-0", "sm:hidden");
      expect(backdrop).not.toHaveClass("pointer-events-auto");
      expect(page).not.toHaveAttribute("inert");

      await user.click(button);
      expect(backdrop).toHaveClass("opacity-100", "pointer-events-auto");
      expect(page).toHaveAttribute("inert");

      await user.click(backdrop);
      expect(button).toHaveAttribute("aria-expanded", "false");
      expect(backdrop).toHaveClass("opacity-0");
      expect(page).not.toHaveAttribute("inert");
      expect(button).toHaveFocus();
    });

    it("opens from the keyboard, and Escape closes it and puts focus back on the button", async () => {
      const { button, menu, user } = await openableMenu();

      button.focus();
      await user.keyboard("{Enter}");
      expect(button).toHaveAttribute("aria-expanded", "true");
      expect(screen.getByRole("button", { name: "Close menu" })).toHaveFocus();

      await user.tab();
      expect(screen.getByRole("link", { name: "Schedule" })).toHaveFocus();
      await user.keyboard("{Escape}");
      expect(button).toHaveAttribute("aria-expanded", "false");
      expect(menu).toHaveClass("invisible");
      expect(button).toHaveFocus();
    });

    it("closes after choosing a link, goes to that page and still marks the active link", async () => {
      const { button, menu, user } = await openableMenu();

      await user.click(button);
      await user.click(screen.getByRole("link", { name: "People" }));

      expect(screen.getByText("People page")).toBeInTheDocument();
      expect(button).toHaveAttribute("aria-expanded", "false");
      expect(menu).toHaveClass("invisible");
      expect(screen.getByRole("link", { name: "People" })).toHaveAttribute("aria-current", "page");
      expect(screen.getByRole("link", { name: "People" })).toHaveClass("underline");
    });

    it("gives a teacher, who has only Sign out, no menu button and keeps Sign out in view", async () => {
      mockCaller("teacher");
      renderAt("/assignments");

      expect(await screen.findByText("Assignments page")).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Menu" })).not.toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Sign out" }).parentElement).not.toHaveClass("invisible");
    });
  });
});
