import { afterEach, beforeEach, describe, expect, it, jest } from "@jest/globals";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import { formatDate, formatLongDate, nextSundays } from "../../dates.ts";
import { GENERIC_ERROR_MESSAGE } from "../../model/errors.ts";
import type { ScheduledClass } from "../../model/Schedule.ts";
import { TOKEN_KEY } from "../session/SessionContexts.ts";
import SessionProvider from "../session/SessionProvider.tsx";
import Schedule from "./Schedule.tsx";

const originalFetch = globalThis.fetch;
const EMPTY_MESSAGE = "There are no classes on the next 4 Sundays.";

// jsdom has no fetch (or Response), so build responses as plain objects.
function mockFetch(status: number, body: unknown) {
  const fetchMock = jest.fn<typeof fetch>().mockResolvedValue({
    ok: status >= 200 && status < 300,
    status,
    json: () => Promise.resolve(body),
  } as Response);
  globalThis.fetch = fetchMock;
  return fetchMock;
}

// GET /api/schedule answers `before` until POST /api/classes has answered,
// then `after`. StrictMode loads the schedule twice, so the order of calls
// alone can't say which answer is due.
function mockClassApi(before: unknown[], post: [status: number, body: unknown], after: unknown[] = before) {
  let posted = false;
  const respond = (status: number, body: unknown) =>
    ({ ok: status >= 200 && status < 300, status, json: () => Promise.resolve(body) }) as Response;
  const fetchMock = jest.fn<typeof fetch>((input, init) => {
    if (input === "/api/classes" && init?.method === "POST") {
      posted = true;
      return Promise.resolve(respond(...post));
    }
    return Promise.resolve(respond(200, { schedule: posted ? after : before }));
  });
  globalThis.fetch = fetchMock;
  return fetchMock;
}

// The loading message's status comes before the add-class form's.
const loadingStatus = () => screen.getAllByRole("status")[0]!;

// A class on Dec 6 with the given slots and teachers. The view shows the
// coverage the API sends, so it doesn't matter here.
const classWith = (classId: string, numTeachers: number, teachers: unknown[]) => ({
  classId,
  name: `Class ${classId}`,
  date: "2026-12-06",
  numTeachers,
  coverage: "uncovered",
  teachers,
});

// The real presenter, service and ServerFacade, with only fetch replaced.
function renderSchedule() {
  render(
    <MemoryRouter>
      <SessionProvider>
        <Schedule />
      </SessionProvider>
    </MemoryRouter>,
  );
}

beforeEach(() => {
  localStorage.setItem(TOKEN_KEY, "token-123");
});

afterEach(() => {
  localStorage.clear();
  globalThis.fetch = originalFetch;
});

describe("Schedule", () => {
  it("shows that it's loading until the schedule arrives", () => {
    globalThis.fetch = jest.fn<typeof fetch>().mockReturnValue(new Promise(() => {}));

    renderSchedule();

    expect(loadingStatus()).toHaveTextContent("Loading the schedule…");
    expect(screen.queryByText(EMPTY_MESSAGE)).not.toBeInTheDocument();
  });

  it("shows classes by date in a grid, each cell colored by coverage with its teachers' answers", async () => {
    // In the API's order: by date, then by name. Gospel Doctrine isn't on the
    // first date, but its row still comes first.
    const schedule: ScheduledClass[] = [
      {
        classId: "c1",
        name: "Youth Sunday School",
        date: "2026-12-06",
        numTeachers: 2,
        coverage: "tentative",
        teachers: [
          { personId: "p2", personName: "Teacher B", status: "confirmed" },
          { personId: "p3", personName: "Teacher C", status: "pending" },
        ],
      },
      {
        classId: "c2",
        name: "Gospel Doctrine",
        date: "2026-12-13",
        numTeachers: 1,
        coverage: "uncovered",
        teachers: [{ personId: "p1", personName: "Teacher A", status: "substitute requested" }],
      },
      {
        classId: "c3",
        name: "Youth Sunday School",
        date: "2026-12-13",
        numTeachers: 1,
        coverage: "covered",
        teachers: [{ personId: "p2", personName: "Teacher B", status: "confirmed" }],
      },
    ];
    const fetchMock = mockFetch(200, { schedule });

    renderSchedule();

    const table = await screen.findByRole("table", { name: "Schedule" });
    const headings = within(table).getAllByRole("columnheader");
    expect(headings.map((heading) => heading.textContent)).toEqual(["Class", "Dec 6", "Dec 13"]);
    expect(within(headings[1]!).getByText("Dec 6")).toHaveAttribute("dateTime", "2026-12-06");

    const [, gospelDoctrine, youth] = within(table).getAllByRole("row");
    expect(within(gospelDoctrine!).getByRole("rowheader")).toHaveTextContent("Gospel Doctrine");
    expect(within(youth!).getByRole("rowheader")).toHaveTextContent("Youth Sunday School");
    const cellText = (row: HTMLElement) => within(row).getAllByRole("cell").map((cell) => cell.textContent);
    // Each class ends with its Edit teachers button.
    const edit = (name: string, date: string) => `Edit teachers for ${name} on ${formatLongDate(date)}`;
    expect(cellText(gospelDoctrine!)).toEqual([
      "–No class",
      `UncoveredTeacher A: Substitute requested${edit("Gospel Doctrine", "2026-12-13")}`,
    ]);
    expect(cellText(youth!)).toEqual([
      `TentativeTeacher B: ConfirmedTeacher C: Pending${edit("Youth Sunday School", "2026-12-06")}`,
      `CoveredTeacher B: Confirmed${edit("Youth Sunday School", "2026-12-13")}`,
    ]);

    // Each class's cell is colored by its coverage. The coverage's name is
    // there for screen readers only.
    const coverage = (row: HTMLElement, label: string) => within(row).getByText(label);
    expect(coverage(youth!, "Tentative")).toHaveClass("sr-only");
    expect(coverage(youth!, "Tentative").parentElement).toHaveClass("bg-amber-100");
    expect(coverage(youth!, "Covered").parentElement).toHaveClass("bg-green-100");
    expect(coverage(gospelDoctrine!, "Uncovered").parentElement).toHaveClass("bg-red-100");

    // The grid scrolls sideways on a phone. Its scroll area is positioned, so the hidden "No class"
    // text in an empty cell stays inside it instead of widening the page.
    expect(table.parentElement).toHaveClass("relative", "overflow-x-auto");
    expect(within(gospelDoctrine!).getByText("No class")).toHaveClass("sr-only");

    expect(loadingStatus()).toBeEmptyDOMElement();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/schedule",
      expect.objectContaining({
        method: "GET",
        headers: expect.objectContaining({ Authorization: "Bearer token-123" }),
      }),
    );
  });

  it("shows both classes when two with the same name share a date", async () => {
    mockFetch(200, {
      schedule: [
        { ...classWith("c1", 1, []), name: "Gospel Doctrine" },
        { ...classWith("c2", 1, []), name: "Gospel Doctrine" },
      ],
    });

    renderSchedule();

    const table = await screen.findByRole("table", { name: "Schedule" });
    expect(within(table).getAllByRole("row")).toHaveLength(2);
    expect(within(table).getAllByText("Needs 1 more teacher")).toHaveLength(2);
  });

  it.each([
    [2, 0, "Needs 2 more teachers"],
    [2, 1, "Needs 1 more teacher"],
  ])(
    "says how many more teachers a class with %i slots and %i teachers needs",
    async (numTeachers, assigned, message) => {
      const teachers = [{ personId: "p1", personName: "Teacher A", status: "pending" }].slice(0, assigned);
      mockFetch(200, { schedule: [classWith("c1", numTeachers, teachers)] });

      renderSchedule();

      expect(await screen.findByText(message)).toBeInTheDocument();
    },
  );

  it("doesn't ask for more teachers when every slot is filled, or more than filled", async () => {
    const teacher = (n: number) => ({ personId: `p${n}`, personName: `Teacher ${n}`, status: "confirmed" });
    mockFetch(200, {
      schedule: [classWith("c1", 1, [teacher(1)]), classWith("c2", 1, [teacher(2), teacher(3)])],
    });

    renderSchedule();

    expect(await screen.findByText("Teacher 3: Confirmed")).toBeInTheDocument();
    expect(screen.queryByText(/^Needs/)).not.toBeInTheDocument();
  });

  it("says so when there are no classes", async () => {
    mockFetch(200, { schedule: [] });

    renderSchedule();

    expect(await screen.findByText(EMPTY_MESSAGE)).toBeInTheDocument();
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("shows the generic error, and no empty message, when the API fails", async () => {
    mockFetch(503, { error: "DynamoDB couldn't be reached." });

    renderSchedule();

    expect(await screen.findByRole("alert")).toHaveTextContent(GENERIC_ERROR_MESSAGE);
    expect(screen.queryByText(EMPTY_MESSAGE)).not.toBeInTheDocument();
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
    expect(loadingStatus()).toBeEmptyDOMElement();
  });

  describe("adding a class", () => {
    // The form offers the Sundays from today, so the tests pick from those.
    const sundays = nextSundays(new Date(), 4);
    const second = sundays[1]!;
    const added = { classId: "c9", name: "Gospel Doctrine", date: second, numTeachers: 2 };

    async function fillInForm(name: string, date: string, numTeachers: string) {
      const user = userEvent.setup();
      const form = within(await screen.findByRole("region", { name: "Add a class" }));
      await user.type(form.getByLabelText("Name"), name);
      await user.selectOptions(form.getByLabelText("Sunday"), formatLongDate(date));
      await user.clear(form.getByLabelText("Number of teachers"));
      await user.type(form.getByLabelText("Number of teachers"), numTeachers);
      await user.click(form.getByRole("button", { name: "Add class" }));
      return form;
    }

    it("creates the class, and it appears on the schedule without a reload", async () => {
      const fetchMock = mockClassApi([], [201, { class: added }], [{ ...added, coverage: "uncovered", teachers: [] }]);
      renderSchedule();
      expect(await screen.findByText(EMPTY_MESSAGE)).toBeInTheDocument();

      const form = await fillInForm("Gospel Doctrine", second, "2");

      const table = await screen.findByRole("table", { name: "Schedule" });
      expect(within(table).getByRole("rowheader")).toHaveTextContent("Gospel Doctrine");
      expect(within(table).getByText("Needs 2 more teachers")).toBeInTheDocument();
      expect(form.getByRole("status")).toHaveTextContent(`Added Gospel Doctrine on ${formatDate(second)}.`);
      expect(screen.queryByRole("alert")).not.toBeInTheDocument();
      // Ready for the next class that Sunday.
      expect(form.getByLabelText("Name")).toHaveValue("");
      expect(form.getByLabelText("Sunday")).toHaveValue(second);
      expect(form.getByLabelText("Number of teachers")).toHaveValue(2);

      expect(fetchMock).toHaveBeenCalledWith("/api/classes", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: "Bearer token-123" },
        body: JSON.stringify({ name: "Gospel Doctrine", date: second, numTeachers: 2 }),
      });
      expect(fetchMock).toHaveBeenLastCalledWith("/api/schedule", expect.objectContaining({ method: "GET" }));
    });

    it("ignores another click while the class saves, then lets the leader add the next", async () => {
      let answerPost: (response: Response) => void = () => {};
      const fetchMock = jest.fn<typeof fetch>((input) =>
        input === "/api/classes"
          ? new Promise<Response>((resolve) => (answerPost = resolve))
          : Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve({ schedule: [] }) } as Response),
      );
      globalThis.fetch = fetchMock;
      renderSchedule();

      const form = await fillInForm("Gospel Doctrine", second, "2");

      const button = form.getByRole("button", { name: "Adding the class…" });
      expect(button).toHaveAttribute("aria-disabled", "true");
      await userEvent.setup().click(button);
      const posts = () => fetchMock.mock.calls.filter(([input]) => input === "/api/classes");
      expect(posts()).toHaveLength(1);

      answerPost({ ok: true, status: 201, json: () => Promise.resolve({ class: added }) } as Response);

      expect(await form.findByRole("button", { name: "Add class" })).toHaveAttribute("aria-disabled", "false");
    });

    it("shows the API's message next to the form, keeps what was typed and doesn't reload", async () => {
      const message = "There's already a class called Gospel Doctrine on that Sunday.";
      const fetchMock = mockClassApi([], [409, { error: message }]);
      renderSchedule();

      const form = await fillInForm("Gospel Doctrine", second, "1");

      const alert = await form.findByRole("alert");
      expect(alert).toHaveTextContent(message);
      expect(form.getByLabelText("Name")).toHaveAttribute("aria-describedby", alert.id);
      expect(form.getByLabelText("Name")).toHaveValue("Gospel Doctrine");
      expect(form.getByRole("status")).toBeEmptyDOMElement();
      expect(screen.getByText(EMPTY_MESSAGE)).toBeInTheDocument();
      expect(fetchMock).toHaveBeenLastCalledWith("/api/classes", expect.objectContaining({ method: "POST" }));
    });

    it("offers only the next 4 Sundays, written out, starting with the first", async () => {
      mockClassApi([], [500, {}]);
      renderSchedule();

      const form = within(await screen.findByRole("region", { name: "Add a class" }));
      const sunday = form.getByLabelText("Sunday");
      expect(within(sunday).getAllByRole("option").map((option) => option.textContent)).toEqual(
        sundays.map(formatLongDate),
      );
      expect(within(sunday).getAllByRole("option")[0]).toHaveTextContent(/^Sunday, /);
      expect(sunday).toHaveValue(sundays[0]);
    });

    it("suggests each class name on the schedule once, in order, and still takes a new one", async () => {
      mockClassApi(
        [
          { ...classWith("c1", 1, []), name: "Youth Sunday School" },
          { ...classWith("c2", 1, []), name: "Gospel Doctrine" },
          { ...classWith("c3", 1, []), name: "Youth Sunday School", date: "2026-12-13" },
        ],
        [500, {}],
      );
      renderSchedule();
      await screen.findByRole("table", { name: "Schedule" });

      const form = within(screen.getByRole("region", { name: "Add a class" }));
      const name = form.getByLabelText("Name");
      const suggestions = document.getElementById(name.getAttribute("list")!)!;
      expect([...suggestions.querySelectorAll("option")].map((option) => option.value)).toEqual([
        "Gospel Doctrine",
        "Youth Sunday School",
      ]);

      await userEvent.setup().type(name, "Primary");
      expect(name).toHaveValue("Primary");
    });
  });

  describe("editing a class's teachers", () => {
    const people = [
      { personId: "p1", name: "Teacher A", role: "teacher" },
      { personId: "p2", name: "Teacher B", role: "teacher" },
      { personId: "p3", name: "Leader C", role: "leader" },
    ];
    const teacherA = { personId: "p1", personName: "Teacher A", status: "confirmed" };
    const teacherB = { personId: "p2", personName: "Teacher B", status: "pending" };
    const editName = `Edit teachers for Class c1 on ${formatLongDate("2026-12-06")}`;

    // GET /api/people answers `people`. GET /api/schedule answers `before`
    // until an assign (POST) or reassign (PUT) has answered `save`, then `after`.
    function mockAssignApi(before: unknown[], save: [status: number, body: unknown], after: unknown[] = before) {
      let saved = false;
      const respond = (status: number, body: unknown) =>
        ({ ok: status >= 200 && status < 300, status, json: () => Promise.resolve(body) }) as Response;
      const fetchMock = jest.fn<typeof fetch>((input) => {
        if (input === "/api/people") {
          return Promise.resolve(respond(200, { people }));
        }
        if (typeof input === "string" && input.includes("/assignments")) {
          saved = true;
          return Promise.resolve(respond(...save));
        }
        return Promise.resolve(respond(200, { schedule: saved ? after : before }));
      });
      globalThis.fetch = fetchMock;
      return fetchMock;
    }

    const saves = (fetchMock: ReturnType<typeof mockAssignApi>) =>
      fetchMock.mock.calls.filter(([input]) => typeof input === "string" && input.includes("/assignments"));

    async function openDialog() {
      const user = userEvent.setup();
      const table = await screen.findByRole("table", { name: "Schedule" });
      await user.click(within(table).getByRole("button", { name: editName }));
      const dialog = within(await screen.findByRole("dialog", { name: "Class c1" }));
      return { user, table, dialog };
    }

    const optionNames = (select: HTMLElement) =>
      within(select)
        .getAllByRole("option")
        .map((option) => option.textContent);

    it("opens a modal for the class with its date, each teacher and its open slots", async () => {
      mockAssignApi([classWith("c1", 3, [teacherA])], [201, {}]);
      renderSchedule();

      expect(
        await screen.findByText("Click or tap a class to assign or reassign its teachers, or to record their answers."),
      ).toBeInTheDocument();

      const { dialog } = await openDialog();

      expect(dialog.getByText(formatLongDate("2026-12-06"))).toBeInTheDocument();
      expect(dialog.getByText("Teacher A · Confirmed")).toBeInTheDocument();
      expect(dialog.getByText("Needs 2 more teachers")).toBeInTheDocument();
      // People already on the class aren't offered.
      const reassign = await dialog.findByLabelText("Reassign Teacher A to");
      expect(optionNames(reassign)).toEqual(["Choose a person", "Teacher B", "Leader C"]);
      expect(optionNames(dialog.getByLabelText("Teacher to assign"))).toEqual([
        "Choose a person",
        "Teacher B",
        "Leader C",
      ]);
    });

    it("assigns a person to an open slot, and the grid and the modal show them without a reload", async () => {
      const fetchMock = mockAssignApi(
        [classWith("c1", 1, [])],
        [201, { assignment: {} }],
        [{ ...classWith("c1", 1, [teacherB]), coverage: "tentative" }],
      );
      renderSchedule();

      const { user, table, dialog } = await openDialog();
      await user.selectOptions(await dialog.findByLabelText("Teacher to assign"), "Teacher B");
      await user.click(dialog.getByRole("button", { name: "Assign" }));

      const message = `Assigned Teacher B to Class c1 on ${formatDate("2026-12-06")}.`;
      expect(await within(table).findByText("Teacher B: Pending")).toBeInTheDocument();
      expect(within(table).queryByText(/^Needs/)).not.toBeInTheDocument();
      expect(dialog.getByText("Teacher B · Pending")).toBeInTheDocument();
      expect(dialog.queryByLabelText("Teacher to assign")).not.toBeInTheDocument();
      expect(dialog.getByRole("status")).toHaveTextContent(message);
      expect(dialog.getByRole("heading", { name: "Class c1" })).toHaveFocus();
      expect(loadingStatus()).toHaveTextContent(message);
      expect(fetchMock).toHaveBeenCalledWith("/api/classes/c1/assignments", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: "Bearer token-123" },
        body: JSON.stringify({ personId: "p2" }),
      });
      expect(fetchMock).toHaveBeenLastCalledWith("/api/schedule", expect.objectContaining({ method: "GET" }));
    });

    it("reassigns a teacher to someone not already on the class", async () => {
      const fetchMock = mockAssignApi(
        [{ ...classWith("c1", 2, [teacherA, { ...teacherB, status: "confirmed" }]), coverage: "covered" }],
        [200, { assignment: {} }],
        [
          classWith("c1", 2, [
            { ...teacherB, status: "confirmed" },
            { personId: "p3", personName: "Leader C", status: "pending" },
          ]),
        ],
      );
      renderSchedule();

      const { user, table, dialog } = await openDialog();
      const select = await dialog.findByLabelText("Reassign Teacher A to");
      expect(optionNames(select)).toEqual(["Choose a person", "Leader C"]);
      await user.selectOptions(select, "Leader C");
      await user.click(dialog.getByRole("button", { name: "Reassign Teacher A" }));

      expect(await within(table).findByText("Leader C: Pending")).toBeInTheDocument();
      // The grid writes "Name: Status"; the modal, "Name · Status".
      expect(within(table).queryByText(/^Teacher A:/)).not.toBeInTheDocument();
      expect(dialog.getByRole("status")).toHaveTextContent(
        `Replaced Teacher A with Leader C in Class c1 on ${formatDate("2026-12-06")}.`,
      );
      expect(fetchMock).toHaveBeenCalledWith("/api/classes/c1/assignments/p1", {
        method: "PUT",
        headers: { "Content-Type": "application/json", Authorization: "Bearer token-123" },
        body: JSON.stringify({ personId: "p3" }),
      });
    });

    it("records a teacher's answer, and the grid and the modal show it without a reload", async () => {
      const fetchMock = mockAssignApi(
        [{ ...classWith("c1", 1, [teacherB]), coverage: "tentative" }],
        [200, { assignment: {} }],
        [{ ...classWith("c1", 1, [{ ...teacherB, status: "confirmed" }]), coverage: "covered" }],
      );
      renderSchedule();

      const { user, table, dialog } = await openDialog();
      // A pending teacher can be confirmed or need a substitute.
      expect(dialog.getByRole("button", { name: "Request a substitute for Teacher B" })).toBeInTheDocument();
      await user.click(dialog.getByRole("button", { name: "Confirm Teacher B" }));

      expect(await within(table).findByText("Teacher B: Confirmed")).toBeInTheDocument();
      expect(within(table).getByText("Covered")).toBeInTheDocument();
      expect(dialog.getByText("Teacher B · Confirmed")).toBeInTheDocument();
      // Only the answer that would change something is offered now.
      expect(dialog.queryByRole("button", { name: "Confirm Teacher B" })).not.toBeInTheDocument();
      expect(dialog.getByRole("button", { name: "Request a substitute for Teacher B" })).toBeInTheDocument();
      expect(dialog.getByRole("status")).toHaveTextContent(
        `Recorded that Teacher B confirmed for Class c1 on ${formatDate("2026-12-06")}.`,
      );
      expect(dialog.getByRole("heading", { name: "Class c1" })).toHaveFocus();
      expect(fetchMock).toHaveBeenCalledWith("/api/classes/c1/assignments/p2", {
        method: "PUT",
        headers: { "Content-Type": "application/json", Authorization: "Bearer token-123" },
        body: JSON.stringify({ status: "confirmed" }),
      });
    });

    it("shows the API's message in the modal when recording an answer fails", async () => {
      const message = "That person isn't assigned to that class.";
      mockAssignApi([classWith("c1", 1, [teacherA])], [404, { error: message }]);
      renderSchedule();

      const { user, table, dialog } = await openDialog();
      await user.click(dialog.getByRole("button", { name: "Request a substitute for Teacher A" }));

      expect(await dialog.findByRole("alert")).toHaveTextContent(message);
      expect(within(table).getByText("Teacher A: Confirmed")).toBeInTheDocument();
      expect(loadingStatus()).toBeEmptyDOMElement();
    });

    it("offers only Confirm for a teacher who asked for a substitute", async () => {
      mockAssignApi([classWith("c1", 1, [{ ...teacherB, status: "substitute requested" }])], [200, {}]);
      renderSchedule();

      const { dialog } = await openDialog();

      expect(dialog.getByRole("button", { name: "Confirm Teacher B" })).toBeInTheDocument();
      expect(dialog.queryByRole("button", { name: "Request a substitute for Teacher B" })).not.toBeInTheDocument();
    });

    it("offers answers even when everyone is already teaching the class", async () => {
      const everyone = people.map(({ personId, name }) => ({ personId, personName: name, status: "pending" }));
      mockAssignApi([classWith("c1", 3, everyone)], [200, {}]);
      renderSchedule();

      const { dialog } = await openDialog();

      expect(await dialog.findByText("Everyone is already teaching this class.")).toBeInTheDocument();
      expect(dialog.getByRole("button", { name: "Confirm Leader C" })).toBeInTheDocument();
    });

    it("shows the API's message in the modal, keeps the choice and doesn't reload", async () => {
      const message = "That class already has all the teachers it needs. Replace one of them instead.";
      const fetchMock = mockAssignApi([classWith("c1", 1, [])], [409, { error: message }]);
      renderSchedule();

      const { user, table, dialog } = await openDialog();
      const select = await dialog.findByLabelText("Teacher to assign");
      await user.selectOptions(select, "Teacher A");
      await user.click(dialog.getByRole("button", { name: "Assign" }));

      const alert = await dialog.findByRole("alert");
      expect(alert).toHaveTextContent(message);
      expect(select).toHaveAttribute("aria-describedby", alert.id);
      expect(select).toHaveValue("p1");
      // The grid's and the modal's.
      expect(within(table).getAllByText("Needs 1 more teacher")).toHaveLength(2);
      expect(loadingStatus()).toBeEmptyDOMElement();
      expect(fetchMock).toHaveBeenLastCalledWith("/api/classes/c1/assignments", expect.anything());
    });

    it("asks for a person before saving, without calling the API", async () => {
      const fetchMock = mockAssignApi([classWith("c1", 1, [])], [201, {}]);
      renderSchedule();

      const { user, dialog } = await openDialog();
      await dialog.findByLabelText("Teacher to assign");
      await user.click(dialog.getByRole("button", { name: "Assign" }));

      expect(dialog.getByRole("alert")).toHaveTextContent("Choose a person.");
      expect(saves(fetchMock)).toHaveLength(0);
    });

    it("says so when everyone is already teaching the class", async () => {
      const everyone = people.map(({ personId, name }) => ({ personId, personName: name, status: "pending" }));
      mockAssignApi([classWith("c1", 3, everyone)], [200, {}]);
      renderSchedule();

      const { dialog } = await openDialog();

      expect(await dialog.findByText("Everyone is already teaching this class.")).toBeInTheDocument();
      expect(dialog.queryByRole("combobox")).not.toBeInTheDocument();
    });

    it("closes the modal on a click outside it", async () => {
      mockAssignApi([classWith("c1", 1, [])], [201, {}]);
      renderSchedule();

      const { user, dialog } = await openDialog();
      await user.click(dialog.getByText(formatLongDate("2026-12-06")));
      expect(screen.getByRole("dialog")).toBeInTheDocument();

      // A click on the backdrop lands on the <dialog> element itself.
      await user.click(screen.getByRole("dialog"));

      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });

    it("closes the modal and puts focus back on its button", async () => {
      mockAssignApi([classWith("c1", 1, [])], [201, {}]);
      renderSchedule();

      const { user, table, dialog } = await openDialog();
      await dialog.findByLabelText("Teacher to assign");
      await user.click(dialog.getByRole("button", { name: "Close" }));

      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
      expect(within(table).getByRole("button", { name: editName })).toHaveFocus();
    });
  });
});
