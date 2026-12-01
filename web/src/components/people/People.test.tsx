import { afterEach, beforeEach, describe, expect, it, jest } from "@jest/globals";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import { GENERIC_ERROR_MESSAGE } from "../../model/errors.ts";
import { TOKEN_KEY } from "../session/SessionContexts.ts";
import SessionProvider from "../session/SessionProvider.tsx";
import People from "./People.tsx";

const originalFetch = globalThis.fetch;

const leaderC = { personId: "p3", name: "Leader C", role: "leader" };
const teacherB = { personId: "p2", name: "Teacher B", role: "teacher" };
const newcomer = { personId: "p9", name: "Teacher Z", role: "teacher" };

const respond = (status: number, body: unknown) =>
  ({ ok: status >= 200 && status < 300, status, json: () => Promise.resolve(body) }) as Response;

// GET /api/people answers `before` until POST /api/people has answered 201,
// then `before` with the new person too. StrictMode loads the list twice, so
// the order of calls alone can't say which answer is due.
function mockPeopleApi(before: unknown[], post: [status: number, body: unknown] = [201, { person: newcomer }]) {
  let added = false;
  const fetchMock = jest.fn<typeof fetch>((_input, init) => {
    if (init?.method === "POST") {
      added = post[0] === 201;
      return Promise.resolve(respond(...post));
    }
    return Promise.resolve(respond(200, { people: added ? [...before, newcomer] : before }));
  });
  globalThis.fetch = fetchMock;
  return fetchMock;
}

const posts = (fetchMock: jest.Mock<typeof fetch>) =>
  fetchMock.mock.calls.filter(([input, init]) => input === "/api/people" && init?.method === "POST");

// The real presenters, service and ServerFacade, with only fetch replaced.
function renderPeople() {
  render(
    <MemoryRouter>
      <SessionProvider>
        <People />
      </SessionProvider>
    </MemoryRouter>,
  );
}

const names = (list: HTMLElement) =>
  within(list)
    .getAllByRole("listitem")
    .map((item) => item.textContent);

beforeEach(() => {
  sessionStorage.setItem(TOKEN_KEY, "token-123");
});

afterEach(() => {
  sessionStorage.clear();
  globalThis.fetch = originalFetch;
});

describe("People", () => {
  it("shows that it's loading until the list arrives", () => {
    globalThis.fetch = jest.fn<typeof fetch>().mockReturnValue(new Promise(() => {}));

    renderPeople();

    expect(screen.getByRole("heading", { name: "People" })).toBeInTheDocument();
    expect(screen.getAllByRole("status")[0]).toHaveTextContent("Loading people…");
  });

  it("lists everyone with their role, in the API's order", async () => {
    const fetchMock = mockPeopleApi([leaderC, teacherB]);

    renderPeople();

    const list = await screen.findByRole("list", { name: "People" });
    expect(names(list)).toEqual(["Leader CLeader", "Teacher BTeacher"]);
    expect(fetchMock).toHaveBeenCalledWith("/api/people", {
      method: "GET",
      headers: { Authorization: "Bearer token-123" },
    });
  });

  it("says so when there's no one", async () => {
    mockPeopleApi([]);

    renderPeople();

    expect(await screen.findByText("There's no one here yet.")).toBeInTheDocument();
  });

  it("shows the generic error, and no list, when the API fails", async () => {
    globalThis.fetch = jest.fn<typeof fetch>().mockResolvedValue(respond(503, { error: "Down." }));

    renderPeople();

    expect(await screen.findByRole("alert")).toHaveTextContent(GENERIC_ERROR_MESSAGE);
    expect(screen.queryByRole("list")).not.toBeInTheDocument();
    expect(screen.queryByText("There's no one here yet.")).not.toBeInTheDocument();
  });

  describe("adding a person", () => {
    async function fillInForm(name: string, email: string) {
      const user = userEvent.setup();
      const form = within(await screen.findByRole("region", { name: "Add a person" }));
      await user.type(form.getByLabelText("Name"), name);
      if (email) {
        await user.type(form.getByLabelText("Email (optional)"), email);
      }
      await user.click(form.getByRole("button", { name: "Add person" }));
      return { user, form };
    }

    it("adds the person, clears the form, and lists them without a reload", async () => {
      const fetchMock = mockPeopleApi([leaderC, teacherB]);
      renderPeople();
      await screen.findByRole("list", { name: "People" });

      const { form } = await fillInForm("Teacher Z", "z@example.com");

      expect(await form.findByText("Added Teacher Z. They can now be assigned to a class.")).toBeInTheDocument();
      expect(await screen.findByText("Teacher Z")).toBeInTheDocument();
      expect(names(screen.getByRole("list", { name: "People" }))).toHaveLength(3);
      expect(form.getByLabelText("Name")).toHaveValue("");
      expect(form.getByLabelText("Email (optional)")).toHaveValue("");
      expect(screen.queryByRole("alert")).not.toBeInTheDocument();
      expect(fetchMock).toHaveBeenCalledWith("/api/people", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: "Bearer token-123" },
        body: JSON.stringify({ name: "Teacher Z", email: "z@example.com" }),
      });
      expect(fetchMock).toHaveBeenLastCalledWith("/api/people", expect.objectContaining({ method: "GET" }));
    });

    it("adds someone without an email", async () => {
      const fetchMock = mockPeopleApi([]);
      renderPeople();

      const { form } = await fillInForm("Teacher Z", "");

      expect(await form.findByText(/^Added Teacher Z/)).toBeInTheDocument();
      expect(fetchMock).toHaveBeenCalledWith(
        "/api/people",
        expect.objectContaining({ method: "POST", body: JSON.stringify({ name: "Teacher Z" }) }),
      );
    });

    it("ignores another click while the person saves, so nobody is added twice", async () => {
      let answerPost: (response: Response) => void = () => {};
      const fetchMock = jest.fn<typeof fetch>((_input, init) =>
        init?.method === "POST"
          ? new Promise<Response>((resolve) => (answerPost = resolve))
          : Promise.resolve(respond(200, { people: [] })),
      );
      globalThis.fetch = fetchMock;
      renderPeople();

      const { user, form } = await fillInForm("Teacher Z", "");

      const button = form.getByRole("button", { name: "Adding the person…" });
      expect(button).toHaveAttribute("aria-disabled", "true");
      await user.click(button);
      expect(posts(fetchMock)).toHaveLength(1);

      answerPost(respond(201, { person: newcomer }));

      expect(await form.findByRole("button", { name: "Add person" })).toHaveAttribute("aria-disabled", "false");
    });

    it("shows the API's message next to the form and keeps what was typed when the email is taken (409)", async () => {
      const message = "Teacher B already has that email address.";
      const fetchMock = mockPeopleApi([leaderC, teacherB], [409, { error: message }]);
      renderPeople();
      await screen.findByRole("list", { name: "People" });

      const { form } = await fillInForm("Teacher Z", "b@example.com");

      const alert = await form.findByRole("alert");
      expect(alert).toHaveTextContent(message);
      expect(form.getByLabelText("Email (optional)")).toHaveAttribute("aria-describedby", alert.id);
      expect(form.getByLabelText("Name")).toHaveValue("Teacher Z");
      expect(form.getByLabelText("Email (optional)")).toHaveValue("b@example.com");
      expect(form.getByRole("status")).toBeEmptyDOMElement();
      expect(names(screen.getByRole("list", { name: "People" }))).toHaveLength(2);
      expect(fetchMock).toHaveBeenLastCalledWith("/api/people", expect.objectContaining({ method: "POST" }));
    });
  });
});
