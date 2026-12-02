import { afterEach, beforeEach, describe, expect, it, jest } from "@jest/globals";
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import App from "./App.tsx";
import { TOKEN_KEY } from "./components/session/SessionContexts.ts";
import SessionProvider from "./components/session/SessionProvider.tsx";

const originalFetch = globalThis.fetch;

// jsdom has no fetch (or Response), so every test that renders a component
// that calls the API must mock it. Build responses as plain objects. Each
// path gets its own [status, body]. Signed-in pages load the caller from
// /api/me first, and the dashboard then loads /api/assignments, so tests that
// reach it answer both.
function mockFetch(responses: Record<string, [number, unknown]>) {
  const fetchMock = jest.fn<typeof fetch>((input) => {
    const [status, body] = (typeof input === "string" && responses[input]) || [404, {}];
    return Promise.resolve({
      ok: status >= 200 && status < 300,
      status,
      json: () => Promise.resolve(body),
    } as Response);
  });
  globalThis.fetch = fetchMock;
  return fetchMock;
}

const NO_ASSIGNMENTS: [number, unknown] = [200, { assignments: [] }];
const TEACHER: [number, unknown] = [200, { name: "Teacher A", role: "teacher" }];
const LEADER: [number, unknown] = [200, { name: "Sister Lee", role: "leader" }];
const SCHEDULE: [number, unknown] = [
  200,
  {
    schedule: [
      {
        classId: "c1",
        name: "Gospel Doctrine",
        date: "2026-12-06",
        numTeachers: 1,
        coverage: "tentative",
        teachers: [{ personId: "p1", personName: "Teacher A", status: "pending" }],
      },
    ],
  },
];

function renderApp(path: string) {
  render(
    <MemoryRouter initialEntries={[path]}>
      <SessionProvider>
        <App />
      </SessionProvider>
    </MemoryRouter>,
  );
  return userEvent.setup();
}

async function signIn(user: ReturnType<typeof userEvent.setup>, password: string) {
  await user.type(screen.getByLabelText("Email"), "teacher@example.com");
  await user.type(screen.getByLabelText("Password"), password);
  await user.click(screen.getByRole("button", { name: "Sign in" }));
}

beforeEach(() => {
  localStorage.clear();
});

afterEach(() => {
  globalThis.fetch = originalFetch;
});

describe("App", () => {
  it.each(["/", "/somewhere"])("sends a signed-out visitor who opens %s to the login screen", (path) => {
    renderApp(path);

    expect(screen.getByRole("heading", { name: "Sign in" })).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Your assignments" })).not.toBeInTheDocument();
  });

  it("opens the dashboard after a successful sign-in", async () => {
    const fetchMock = mockFetch({
      "/api/login": [200, { accessToken: "token-123" }],
      "/api/me": TEACHER,
      "/api/assignments": NO_ASSIGNMENTS,
    });
    const user = renderApp("/login");

    await signIn(user, "Secret-1");

    expect(await screen.findByRole("heading", { name: "Your assignments" })).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith("/api/login", expect.objectContaining({ method: "POST" }));
    expect(localStorage.getItem(TOKEN_KEY)).toBe("token-123");
  });

  it("shows an error and keeps the email after a failed sign-in", async () => {
    mockFetch({ "/api/login": [401, { error: "Wrong email or password." }] });
    const user = renderApp("/login");

    await signIn(user, "wrong");

    expect(await screen.findByRole("alert")).toHaveTextContent("Wrong email or password.");
    expect(screen.getByLabelText("Email")).toHaveValue("teacher@example.com");
    expect(screen.getByRole("heading", { name: "Sign in" })).toBeInTheDocument();
    expect(localStorage.getItem(TOKEN_KEY)).toBeNull();
  });

  it("opens a new tab on the dashboard when the stored token is valid", async () => {
    localStorage.setItem(TOKEN_KEY, "token-123");
    mockFetch({ "/api/me": TEACHER, "/api/assignments": NO_ASSIGNMENTS });

    renderApp("/login");

    expect(await screen.findByRole("heading", { name: "Your assignments" })).toBeInTheDocument();
    expect(
      await screen.findByText("You have no assignments in the next 4 Sundays."),
    ).toBeInTheDocument();
  });

  it("signs out other tabs when this tab clears the session", async () => {
    localStorage.setItem(TOKEN_KEY, "token-123");
    mockFetch({
      "/api/logout": [200, {}],
      "/api/me": TEACHER,
      "/api/assignments": NO_ASSIGNMENTS,
    });
    const firstTab = renderApp("/");
    renderApp("/");

    await waitFor(() => {
      expect(screen.getAllByRole("heading", { name: "Your assignments" })).toHaveLength(2);
    });
    await firstTab.click(screen.getAllByRole("button", { name: "Sign out" })[0]!);

    expect(localStorage.getItem(TOKEN_KEY)).toBeNull();
    act(() => {
      window.dispatchEvent(
        new StorageEvent("storage", {
          key: TOKEN_KEY,
          newValue: null,
          oldValue: "token-123",
          storageArea: localStorage,
        }),
      );
    });

    expect(await screen.findAllByRole("heading", { name: "Sign in" })).toHaveLength(2);
  });

  it("returns to the login screen when the API rejects the token while loading assignments", async () => {
    localStorage.setItem(TOKEN_KEY, "expired-token");
    mockFetch({ "/api/me": TEACHER, "/api/assignments": [401, { error: "You're not signed in." }] });

    renderApp("/");

    expect(await screen.findByRole("heading", { name: "Sign in" })).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(localStorage.getItem(TOKEN_KEY)).toBeNull();
  });

  it("signs out, clears the token and returns to the login screen", async () => {
    localStorage.setItem(TOKEN_KEY, "token-123");
    const fetchMock = mockFetch({
      "/api/logout": [200, {}],
      "/api/me": TEACHER,
      "/api/assignments": NO_ASSIGNMENTS,
    });
    const user = renderApp("/");

    await user.click(screen.getByRole("button", { name: "Sign out" }));

    expect(await screen.findByRole("heading", { name: "Sign in" })).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/logout",
      expect.objectContaining({
        method: "POST",
        headers: expect.objectContaining({ Authorization: "Bearer token-123" }),
      }),
    );
    expect(localStorage.getItem(TOKEN_KEY)).toBeNull();
  });

  it("lands a leader on the schedule, with links to their own assignments and back", async () => {
    localStorage.setItem(TOKEN_KEY, "token-123");
    mockFetch({ "/api/me": LEADER, "/api/schedule": SCHEDULE, "/api/assignments": NO_ASSIGNMENTS });
    const user = renderApp("/");

    expect(await screen.findByRole("heading", { name: "Schedule" })).toBeInTheDocument();
    expect(await screen.findByRole("row", { name: /Gospel Doctrine/ })).toHaveTextContent(
      "Gospel DoctrineTentativeTeacher A: Pending",
    );
    expect(screen.getByRole("link", { name: "Schedule" })).toHaveAttribute("aria-current", "page");

    await user.click(screen.getByRole("link", { name: "Your assignments" }));

    expect(screen.getByRole("heading", { name: "Your assignments" })).toBeInTheDocument();
    expect(
      await screen.findByText("You have no assignments in the next 4 Sundays."),
    ).toBeInTheDocument();

    await user.click(screen.getByRole("link", { name: "Schedule" }));

    expect(screen.getByRole("heading", { name: "Schedule" })).toBeInTheDocument();
  });

  it("lands an admin on the schedule too", async () => {
    localStorage.setItem(TOKEN_KEY, "token-123");
    mockFetch({ "/api/me": [200, { name: "Admin", role: "admin" }], "/api/schedule": SCHEDULE });

    renderApp("/");

    expect(await screen.findByRole("heading", { name: "Schedule" })).toBeInTheDocument();
  });

  it.each(["/", "/schedule", "/people"])("never shows a teacher who opens %s the leaders' pages or their links", async (path) => {
    localStorage.setItem(TOKEN_KEY, "token-123");
    const fetchMock = mockFetch({ "/api/me": TEACHER, "/api/assignments": NO_ASSIGNMENTS });

    renderApp(path);

    expect(await screen.findByRole("heading", { name: "Your assignments" })).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Schedule" })).not.toBeInTheDocument();
    expect(screen.queryByRole("navigation")).not.toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "People" })).not.toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalledWith("/api/schedule", expect.anything());
    expect(fetchMock).not.toHaveBeenCalledWith("/api/people", expect.anything());
  });

  it("lets a leader add a person on the people page, who's then in the schedule's assign picker", async () => {
    localStorage.setItem(TOKEN_KEY, "token-123");
    const newcomer = { personId: "p9", name: "Teacher Z", role: "teacher" };
    let added = false;
    globalThis.fetch = jest.fn<typeof fetch>((input, init) => {
      const respond = ([status, body]: [number, unknown]) =>
        Promise.resolve({ ok: status >= 200 && status < 300, status, json: () => Promise.resolve(body) } as Response);
      if (input === "/api/people" && init?.method === "POST") {
        added = true;
        return respond([201, { person: newcomer }]);
      }
      if (input === "/api/people") {
        return respond([200, { people: added ? [newcomer] : [] }]);
      }
      return respond(input === "/api/me" ? LEADER : SCHEDULE);
    });
    const user = renderApp("/people");

    expect(await screen.findByRole("heading", { name: "People" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "People" })).toHaveAttribute("aria-current", "page");
    await user.type(await screen.findByLabelText("Name"), "Teacher Z");
    await user.click(screen.getByRole("button", { name: "Add person" }));
    expect(await screen.findByText(/^Added Teacher Z/)).toBeInTheDocument();

    await user.click(screen.getByRole("link", { name: "Schedule" }));
    await user.click(await screen.findByRole("button", { name: /^Edit teachers for Gospel Doctrine/ }));

    expect(await screen.findByRole("option", { name: "Teacher Z" })).toBeInTheDocument();
  });

  it("shows the error, and still lets the user sign out, when the API can't say who they are", async () => {
    localStorage.setItem(TOKEN_KEY, "token-123");
    mockFetch({
      "/api/me": [503, { error: "DynamoDB couldn't be reached." }],
      "/api/logout": [200, {}],
    });
    const user = renderApp("/");

    expect(await screen.findByRole("alert")).toHaveTextContent("Something went wrong. Please try again.");
    expect(screen.queryByRole("heading", { name: "Your assignments" })).not.toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Schedule" })).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Sign out" }));

    expect(await screen.findByRole("heading", { name: "Sign in" })).toBeInTheDocument();
  });

  it("returns to the login screen when the API rejects the token while finding out who's signed in", async () => {
    localStorage.setItem(TOKEN_KEY, "expired-token");
    mockFetch({ "/api/me": [401, { error: "You're not signed in." }] });

    renderApp("/schedule");

    expect(await screen.findByRole("heading", { name: "Sign in" })).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(localStorage.getItem(TOKEN_KEY)).toBeNull();
  });

  it("walks a new person through signing up, verifying their email and signing in", async () => {
    const fetchMock = mockFetch({
      "/api/register": [201, {}],
      "/api/register/verify": [200, {}],
      "/api/login": [200, { accessToken: "token-123" }],
      "/api/me": TEACHER,
      "/api/assignments": NO_ASSIGNMENTS,
    });
    const user = renderApp("/login");

    await user.click(screen.getByRole("link", { name: "Create an account" }));
    await user.type(screen.getByLabelText("Name"), "Teacher C");
    await user.type(screen.getByLabelText("Email"), "teacher@example.com");
    await user.type(screen.getByLabelText("Password"), "Secret-1");
    await user.click(screen.getByRole("button", { name: "Create account" }));

    expect(await screen.findByRole("heading", { name: "Verify your email" })).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("We emailed a code to teacher@example.com.");
    await user.type(screen.getByLabelText("Code"), "123456");
    await user.click(screen.getByRole("button", { name: "Verify email" }));

    expect(await screen.findByRole("heading", { name: "Sign in" })).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("Your email is verified.");
    expect(screen.getByLabelText("Email")).toHaveValue("teacher@example.com");
    await user.type(screen.getByLabelText("Password"), "Secret-1");
    await user.click(screen.getByRole("button", { name: "Sign in" }));

    expect(
      await screen.findByText("You have no assignments in the next 4 Sundays."),
    ).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/register/verify",
      expect.objectContaining({ body: JSON.stringify({ email: "teacher@example.com", code: "123456" }) }),
    );
  });

  it("says so, and stays on the sign-up page, when the email already has an account", async () => {
    mockFetch({
      "/api/register": [409, { error: "There's already an account with this email. Sign in instead.", problem: "exists" }],
    });
    const user = renderApp("/signup");

    await user.type(screen.getByLabelText("Name"), "Teacher C");
    await user.type(screen.getByLabelText("Email"), "teacher@example.com");
    await user.type(screen.getByLabelText("Password"), "Secret-1");
    await user.click(screen.getByRole("button", { name: "Create account" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "There's already an account with this email. Sign in instead.",
    );
    expect(screen.getByRole("heading", { name: "Create an account" })).toBeInTheDocument();
  });

  it("sends someone who signs in before verifying to enter their code", async () => {
    mockFetch({
      "/api/login": [403, { error: "Verify your email before you sign in.", problem: "not-verified" }],
    });
    const user = renderApp("/login");

    await signIn(user, "Secret-1");

    expect(await screen.findByRole("heading", { name: "Verify your email" })).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("Verify your email before you sign in.");
    expect(screen.getByLabelText("Email")).toHaveValue("teacher@example.com");
    expect(localStorage.getItem(TOKEN_KEY)).toBeNull();
  });
});
