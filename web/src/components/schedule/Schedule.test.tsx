import { afterEach, beforeEach, describe, expect, it, jest } from "@jest/globals";
import { render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router";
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
  sessionStorage.setItem(TOKEN_KEY, "token-123");
});

afterEach(() => {
  sessionStorage.clear();
  globalThis.fetch = originalFetch;
});

describe("Schedule", () => {
  it("shows that it's loading until the schedule arrives", () => {
    globalThis.fetch = jest.fn<typeof fetch>().mockReturnValue(new Promise(() => {}));

    renderSchedule();

    expect(screen.getByRole("status")).toHaveTextContent("Loading the schedule…");
    expect(screen.queryByText(EMPTY_MESSAGE)).not.toBeInTheDocument();
  });

  it("groups the classes by Sunday, with each class's coverage and its teachers' answers", async () => {
    const schedule: ScheduledClass[] = [
      {
        classId: "c1",
        name: "Gospel Doctrine",
        date: "2026-12-06",
        numTeachers: 1,
        coverage: "covered",
        teachers: [{ personId: "p1", personName: "Teacher A", status: "confirmed" }],
      },
      {
        classId: "c2",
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
        classId: "c3",
        name: "Gospel Doctrine",
        date: "2026-12-13",
        numTeachers: 1,
        coverage: "uncovered",
        teachers: [{ personId: "p1", personName: "Teacher A", status: "substitute requested" }],
      },
    ];
    const fetchMock = mockFetch(200, { schedule });

    renderSchedule();

    const first = await screen.findByRole("region", { name: "December 6, 2026" });
    expect(within(first).getByText("December 6, 2026")).toHaveAttribute("dateTime", "2026-12-06");
    // Each class is a card with its name as a heading.
    const firstClasses = within(first)
      .getAllByRole("heading", { level: 3 })
      .map((heading) => heading.closest("li"));
    expect(firstClasses).toHaveLength(2);
    expect(firstClasses[0]).toHaveTextContent("Gospel DoctrineCoveredTeacher AConfirmed");
    expect(firstClasses[1]).toHaveTextContent(
      "Youth Sunday SchoolTentativeTeacher BConfirmedTeacher CPending",
    );
    expect(within(firstClasses[1]!).getByRole("list", { name: "Youth Sunday School" })).toBeInTheDocument();

    const second = screen.getByRole("region", { name: "December 13, 2026" });
    expect(second).toHaveTextContent("Gospel DoctrineUncoveredTeacher ASubstitute requested");

    expect(screen.getByRole("status")).toBeEmptyDOMElement();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/schedule",
      expect.objectContaining({
        method: "GET",
        headers: expect.objectContaining({ Authorization: "Bearer token-123" }),
      }),
    );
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

    expect(await screen.findByText("Teacher 3")).toBeInTheDocument();
    expect(screen.queryByText(/^Needs/)).not.toBeInTheDocument();
  });

  it("says so when there are no classes", async () => {
    mockFetch(200, { schedule: [] });

    renderSchedule();

    expect(await screen.findByText(EMPTY_MESSAGE)).toBeInTheDocument();
    expect(screen.queryByRole("region")).not.toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("shows the generic error, and no empty message, when the API fails", async () => {
    mockFetch(503, { error: "DynamoDB couldn't be reached." });

    renderSchedule();

    expect(await screen.findByRole("alert")).toHaveTextContent(GENERIC_ERROR_MESSAGE);
    expect(screen.queryByText(EMPTY_MESSAGE)).not.toBeInTheDocument();
    expect(screen.queryByRole("region")).not.toBeInTheDocument();
    expect(screen.getByRole("status")).toBeEmptyDOMElement();
  });
});
