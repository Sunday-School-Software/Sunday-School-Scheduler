import { afterEach, describe, expect, it, jest } from "@jest/globals";
import type { Assignment } from "../model/Assignment.ts";
import { ApiError, GENERIC_ERROR_MESSAGE, UnauthorizedError } from "../model/errors.ts";
import type { Class, ScheduledClass } from "../model/Schedule.ts";
import { ServerFacade } from "./ServerFacade.ts";

const originalFetch = globalThis.fetch;

// jsdom has no fetch (or Response), so build responses as plain objects.
function mockFetch(status: number, body?: unknown) {
  const fetchMock = jest.fn<typeof fetch>().mockResolvedValue({
    ok: status >= 200 && status < 300,
    status,
    json: () => (body === undefined ? Promise.reject(new SyntaxError()) : Promise.resolve(body)),
  } as Response);
  globalThis.fetch = fetchMock;
  return fetchMock;
}

afterEach(() => {
  globalThis.fetch = originalFetch;
});

describe("ServerFacade", () => {
  const facade = new ServerFacade();

  describe("login", () => {
    it("posts the email and password and returns the access token", async () => {
      const fetchMock = mockFetch(200, { accessToken: "token-123" });

      await expect(facade.login("teacher@example.com", "Secret-1")).resolves.toBe("token-123");

      expect(fetchMock).toHaveBeenCalledWith("/api/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: "teacher@example.com", password: "Secret-1" }),
      });
    });

    it("throws the API's message for a wrong password, not UnauthorizedError", async () => {
      mockFetch(401, { error: "Wrong email or password." });

      const error = await facade.login("teacher@example.com", "wrong").catch((e: unknown) => e);

      expect(error).toBeInstanceOf(ApiError);
      expect(error).not.toBeInstanceOf(UnauthorizedError);
      expect(error).toHaveProperty("message", "Wrong email or password.");
    });

    it("throws the API's message for other client errors", async () => {
      mockFetch(400, { error: "Enter your email and password." });

      await expect(facade.login("teacher@example.com", "")).rejects.toThrow(
        new ApiError("Enter your email and password."),
      );
    });

    it("throws the generic message for a server error, even when the API sends one", async () => {
      mockFetch(500, { error: "Couldn't sign in. Please try again." });

      await expect(facade.login("teacher@example.com", "Secret-1")).rejects.toThrow(
        new ApiError(GENERIC_ERROR_MESSAGE),
      );
    });

    it("throws the generic message when the response has no error message", async () => {
      mockFetch(502);

      await expect(facade.login("teacher@example.com", "Secret-1")).rejects.toThrow(
        new ApiError(GENERIC_ERROR_MESSAGE),
      );
    });

    it("throws the generic message when the API can't be reached", async () => {
      globalThis.fetch = jest.fn<typeof fetch>().mockRejectedValue(new TypeError("Failed to fetch"));

      await expect(facade.login("teacher@example.com", "Secret-1")).rejects.toThrow(
        new ApiError(GENERIC_ERROR_MESSAGE),
      );
    });

    it("throws when a successful response has no access token", async () => {
      mockFetch(200, {});

      await expect(facade.login("teacher@example.com", "Secret-1")).rejects.toThrow(ApiError);
    });
  });

  describe("register", () => {
    it("posts the name, email and password", async () => {
      const fetchMock = mockFetch(201, {});

      await facade.register("Teacher C", "teacher.c@example.com", "Secret-1");

      expect(fetchMock).toHaveBeenCalledWith("/api/register", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: "Teacher C", email: "teacher.c@example.com", password: "Secret-1" }),
      });
    });

    it("throws the API's message and problem for an email that's taken", async () => {
      mockFetch(409, { error: "There's already an account with this email. Sign in instead.", problem: "exists" });

      const error = await facade.register("Teacher C", "teacher.c@example.com", "Secret-1").catch((e: unknown) => e);

      expect(error).toBeInstanceOf(ApiError);
      expect(error).toMatchObject({
        message: "There's already an account with this email. Sign in instead.",
        problem: "exists",
      });
    });

    it("leaves out the problem for a server error", async () => {
      mockFetch(500, { error: "Couldn't create your account.", problem: "exists" });

      const error = await facade.register("Teacher C", "teacher.c@example.com", "Secret-1").catch((e: unknown) => e);

      expect(error).toMatchObject({ message: GENERIC_ERROR_MESSAGE, problem: undefined });
    });
  });

  describe("verifyEmail", () => {
    it("posts the email and code", async () => {
      const fetchMock = mockFetch(200, {});

      await facade.verifyEmail("teacher.c@example.com", "123456");

      expect(fetchMock).toHaveBeenCalledWith("/api/register/verify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: "teacher.c@example.com", code: "123456" }),
      });
    });

    it("throws the API's message for a wrong code", async () => {
      mockFetch(400, { error: "That code isn't right.", problem: "wrong-code" });

      await expect(facade.verifyEmail("teacher.c@example.com", "000000")).rejects.toThrow(
        "That code isn't right.",
      );
    });
  });

  describe("resendCode", () => {
    it("posts the email", async () => {
      const fetchMock = mockFetch(200, {});

      await facade.resendCode("teacher.c@example.com");

      expect(fetchMock).toHaveBeenCalledWith("/api/register/resend", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: "teacher.c@example.com" }),
      });
    });
  });

  describe("logout", () => {
    it("sends the token as a Bearer token", async () => {
      const fetchMock = mockFetch(200, {});

      await facade.logout("token-123");

      expect(fetchMock).toHaveBeenCalledWith("/api/logout", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: "Bearer token-123" },
        body: "{}",
      });
    });

    it("throws UnauthorizedError when the API rejects the token", async () => {
      mockFetch(401, { error: "You're not signed in." });

      await expect(facade.logout("token-123")).rejects.toThrow(UnauthorizedError);
    });

    it("throws ApiError with the generic message for a server error", async () => {
      mockFetch(500, { error: "Couldn't sign out. Please try again." });

      const error = await facade.logout("token-123").catch((e: unknown) => e);

      expect(error).toBeInstanceOf(ApiError);
      expect(error).not.toBeInstanceOf(UnauthorizedError);
      expect(error).toHaveProperty("message", GENERIC_ERROR_MESSAGE);
    });
  });

  describe("getCaller", () => {
    it("gets the caller's name and role with the token", async () => {
      const fetchMock = mockFetch(200, { name: "Sister Lee", role: "leader" });

      await expect(facade.getCaller("token-123")).resolves.toEqual({ name: "Sister Lee", role: "leader" });

      expect(fetchMock).toHaveBeenCalledWith("/api/me", {
        method: "GET",
        headers: { Authorization: "Bearer token-123" },
      });
    });

    it("keeps only the name and role", async () => {
      mockFetch(200, { name: "Sister Lee", role: "admin", email: "lee@example.com" });

      await expect(facade.getCaller("token-123")).resolves.toEqual({ name: "Sister Lee", role: "admin" });
    });

    it.each([
      ["has no body", undefined],
      ["has a role the UI doesn't know", { name: "Sister Lee", role: "bishop" }],
      ["has no name", { role: "teacher" }],
    ])("throws the generic message when the response %s", async (_, body) => {
      mockFetch(200, body);

      await expect(facade.getCaller("token-123")).rejects.toThrow(new ApiError(GENERIC_ERROR_MESSAGE));
    });

    it("throws UnauthorizedError when the API rejects the token", async () => {
      mockFetch(401, { error: "You're not signed in." });

      await expect(facade.getCaller("token-123")).rejects.toThrow(UnauthorizedError);
    });
  });

  describe("listSchedule", () => {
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
        coverage: "uncovered",
        teachers: [],
      },
    ];
    const teacher = schedule[0]!.teachers[0]!;

    it("gets the schedule with the token as a Bearer token and no body", async () => {
      const fetchMock = mockFetch(200, { schedule });

      await expect(facade.listSchedule("token-123")).resolves.toEqual(schedule);

      expect(fetchMock).toHaveBeenCalledWith("/api/schedule", {
        method: "GET",
        headers: { Authorization: "Bearer token-123" },
      });
    });

    it("returns an empty list", async () => {
      mockFetch(200, { schedule: [] });

      await expect(facade.listSchedule("token-123")).resolves.toEqual([]);
    });

    it.each([
      ["has no schedule field", {}],
      ["has a schedule that isn't a list", { schedule: "none" }],
      ["has a coverage the UI doesn't know", { schedule: [{ ...schedule[0], coverage: "maybe" }] }],
      ["has a class without a name", { schedule: [{ ...schedule[0], name: "" }] }],
      ["has a day the month doesn't have", { schedule: [{ ...schedule[0], date: "2026-02-30" }] }],
      ["has a class with no teacher slots", { schedule: [{ ...schedule[0], numTeachers: 0 }] }],
      ["has a teacher count that isn't a whole number", { schedule: [{ ...schedule[0], numTeachers: 1.5 }] }],
      ["has teachers that aren't a list", { schedule: [{ ...schedule[0], teachers: null }] }],
      [
        "has a teacher with a status the UI doesn't know",
        { schedule: [{ ...schedule[0], teachers: [{ ...teacher, status: "maybe" }] }] },
      ],
      [
        "has a teacher without a name",
        { schedule: [{ ...schedule[0], teachers: [{ ...teacher, personName: "" }] }] },
      ],
      ["has one bad class among good ones", { schedule: [...schedule, null] }],
    ])("throws the generic message when the response %s", async (_, body) => {
      mockFetch(200, body);

      await expect(facade.listSchedule("token-123")).rejects.toThrow(new ApiError(GENERIC_ERROR_MESSAGE));
    });

    it("throws UnauthorizedError when the API rejects the token", async () => {
      mockFetch(401, { error: "You're not signed in." });

      await expect(facade.listSchedule("token-123")).rejects.toThrow(UnauthorizedError);
    });

    it("throws the API's message when the caller isn't a leader", async () => {
      mockFetch(403, { error: "Only leaders can do that." });

      const error = await facade.listSchedule("token-123").catch((e: unknown) => e);

      expect(error).toBeInstanceOf(ApiError);
      expect(error).not.toBeInstanceOf(UnauthorizedError);
      expect(error).toHaveProperty("message", "Only leaders can do that.");
    });

    it("throws the generic message, not the API's, when the database is down", async () => {
      mockFetch(503, { error: "DynamoDB couldn't be reached." });

      await expect(facade.listSchedule("token-123")).rejects.toThrow(new ApiError(GENERIC_ERROR_MESSAGE));
    });
  });

  describe("createClass", () => {
    const created: Class = { classId: "c1", name: "Gospel Doctrine", date: "2026-12-06", numTeachers: 2 };

    it("posts the class with the token and returns the class the API saved", async () => {
      const fetchMock = mockFetch(201, { class: created });

      await expect(facade.createClass("token-123", "Gospel Doctrine", "2026-12-06", 2)).resolves.toEqual(created);

      expect(fetchMock).toHaveBeenCalledWith("/api/classes", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: "Bearer token-123" },
        body: JSON.stringify({ name: "Gospel Doctrine", date: "2026-12-06", numTeachers: 2 }),
      });
    });

    it("keeps only the class's fields", async () => {
      mockFetch(201, { class: { ...created, pk: "class#c1" } });

      await expect(facade.createClass("token-123", "Gospel Doctrine", "2026-12-06", 2)).resolves.toEqual(created);
    });

    it("throws the API's message when it rejects the details", async () => {
      mockFetch(400, { error: "The date must be a Sunday, written YYYY-MM-DD." });

      const error = await facade.createClass("token-123", "Gospel Doctrine", "2026-12-07", 1).catch((e: unknown) => e);

      expect(error).toBeInstanceOf(ApiError);
      expect(error).not.toBeInstanceOf(UnauthorizedError);
      expect(error).toHaveProperty("message", "The date must be a Sunday, written YYYY-MM-DD.");
    });

    it.each([
      ["has no class field", {}],
      ["has a class without an ID", { class: { ...created, classId: "" } }],
      ["has a class with a date that isn't YYYY-MM-DD", { class: { ...created, date: "Dec 6" } }],
      ["has a class with no teacher slots", { class: { ...created, numTeachers: 0 } }],
    ])("throws the generic message when the response %s", async (_, body) => {
      mockFetch(201, body);

      await expect(facade.createClass("token-123", "Gospel Doctrine", "2026-12-06", 1)).rejects.toThrow(
        new ApiError(GENERIC_ERROR_MESSAGE),
      );
    });

    it("throws UnauthorizedError when the API rejects the token", async () => {
      mockFetch(401, { error: "You're not signed in." });

      await expect(facade.createClass("token-123", "Gospel Doctrine", "2026-12-06", 1)).rejects.toThrow(
        UnauthorizedError,
      );
    });
  });

  describe("listPeople", () => {
    const people = [
      { personId: "p1", name: "Leader A", role: "leader" },
      { personId: "p2", name: "Teacher B", role: "teacher" },
    ];

    it("gets everyone with the token, keeping only their ID, name and role", async () => {
      const fetchMock = mockFetch(200, { people: [{ ...people[0], email: "a@example.com" }, people[1]] });

      await expect(facade.listPeople("token-123")).resolves.toEqual(people);

      expect(fetchMock).toHaveBeenCalledWith("/api/people", {
        method: "GET",
        headers: { Authorization: "Bearer token-123" },
      });
    });

    it.each([
      ["has no people field", {}],
      ["has someone without a name", { people: [{ ...people[0], name: "" }] }],
      ["has someone with an unknown role", { people: [{ ...people[0], role: "bishop" }] }],
    ])("throws the generic message when the response %s", async (_, body) => {
      mockFetch(200, body);

      await expect(facade.listPeople("token-123")).rejects.toThrow(new ApiError(GENERIC_ERROR_MESSAGE));
    });

    it("throws UnauthorizedError when the API rejects the token", async () => {
      mockFetch(401, { error: "You're not signed in." });

      await expect(facade.listPeople("token-123")).rejects.toThrow(UnauthorizedError);
    });
  });

  describe("createPerson", () => {
    const created = { personId: "p9", name: "Teacher Z", role: "teacher" };

    it("posts the name and email with the token and returns the person the API saved", async () => {
      const fetchMock = mockFetch(201, { person: { ...created, email: "z@example.com" } });

      await expect(facade.createPerson("token-123", "Teacher Z", "z@example.com")).resolves.toEqual(created);

      expect(fetchMock).toHaveBeenCalledWith("/api/people", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: "Bearer token-123" },
        body: JSON.stringify({ name: "Teacher Z", email: "z@example.com" }),
      });
    });

    it("sends no email for someone without one", async () => {
      const fetchMock = mockFetch(201, { person: created });

      await facade.createPerson("token-123", "Teacher Z");

      expect(fetchMock).toHaveBeenCalledWith(
        "/api/people",
        expect.objectContaining({ body: JSON.stringify({ name: "Teacher Z" }) }),
      );
    });

    it("throws the API's message when someone already has the email", async () => {
      mockFetch(409, { error: "Teacher B already has that email address." });

      const error = await facade.createPerson("token-123", "Teacher Z", "b@example.com").catch((e: unknown) => e);

      expect(error).toBeInstanceOf(ApiError);
      expect(error).not.toBeInstanceOf(UnauthorizedError);
      expect(error).toHaveProperty("message", "Teacher B already has that email address.");
    });

    it.each([
      ["has no person field", {}],
      ["has a person without an ID", { person: { ...created, personId: "" } }],
      ["has a person with an unknown role", { person: { ...created, role: "bishop" } }],
    ])("throws the generic message when the response %s", async (_, body) => {
      mockFetch(201, body);

      await expect(facade.createPerson("token-123", "Teacher Z")).rejects.toThrow(new ApiError(GENERIC_ERROR_MESSAGE));
    });

    it("throws UnauthorizedError when the API rejects the token", async () => {
      mockFetch(401, { error: "You're not signed in." });

      await expect(facade.createPerson("token-123", "Teacher Z")).rejects.toThrow(UnauthorizedError);
    });
  });

  describe("assignTeacher", () => {
    it("posts the person to the class's assignments with the token", async () => {
      const fetchMock = mockFetch(201, { assignment: {} });

      await facade.assignTeacher("token-123", "c1", "p2");

      expect(fetchMock).toHaveBeenCalledWith("/api/classes/c1/assignments", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: "Bearer token-123" },
        body: JSON.stringify({ personId: "p2" }),
      });
    });

    it("encodes the class ID so it stays one path segment", async () => {
      const fetchMock = mockFetch(201, { assignment: {} });

      await facade.assignTeacher("token-123", "c1/../x", "p2");

      expect(fetchMock).toHaveBeenCalledWith("/api/classes/c1%2F..%2Fx/assignments", expect.anything());
    });

    it("throws the API's message when the class is full", async () => {
      const message = "That class already has all the teachers it needs. Replace one of them instead.";
      mockFetch(409, { error: message });

      await expect(facade.assignTeacher("token-123", "c1", "p2")).rejects.toThrow(new ApiError(message));
    });
  });

  describe("reassignTeacher", () => {
    it("puts the new person on the replaced teacher's assignment with the token", async () => {
      const fetchMock = mockFetch(200, { assignment: {} });

      await facade.reassignTeacher("token-123", "c1", "p1", "p2");

      expect(fetchMock).toHaveBeenCalledWith("/api/classes/c1/assignments/p1", {
        method: "PUT",
        headers: { "Content-Type": "application/json", Authorization: "Bearer token-123" },
        body: JSON.stringify({ personId: "p2" }),
      });
    });

    it("encodes both IDs so each stays one path segment", async () => {
      const fetchMock = mockFetch(200, { assignment: {} });

      await facade.reassignTeacher("token-123", "c/1", "p?1", "p2");

      expect(fetchMock).toHaveBeenCalledWith("/api/classes/c%2F1/assignments/p%3F1", expect.anything());
    });

    it("throws the API's message when the teacher isn't assigned", async () => {
      mockFetch(404, { error: "That person isn't assigned to that class." });

      await expect(facade.reassignTeacher("token-123", "c1", "p1", "p2")).rejects.toThrow(
        new ApiError("That person isn't assigned to that class."),
      );
    });
  });

  describe("recordResponse", () => {
    it("puts the status on the teacher's assignment with the token", async () => {
      const fetchMock = mockFetch(200, { assignment: {} });

      await facade.recordResponse("token-123", "c1", "p1", "substitute requested");

      expect(fetchMock).toHaveBeenCalledWith("/api/classes/c1/assignments/p1", {
        method: "PUT",
        headers: { "Content-Type": "application/json", Authorization: "Bearer token-123" },
        body: JSON.stringify({ status: "substitute requested" }),
      });
    });

    it("encodes both IDs so each stays one path segment", async () => {
      const fetchMock = mockFetch(200, { assignment: {} });

      await facade.recordResponse("token-123", "c/1", "p?1", "confirmed");

      expect(fetchMock).toHaveBeenCalledWith("/api/classes/c%2F1/assignments/p%3F1", expect.anything());
    });

    it("throws the API's message when the teacher isn't assigned", async () => {
      mockFetch(404, { error: "That person isn't assigned to that class." });

      await expect(facade.recordResponse("token-123", "c1", "p1", "confirmed")).rejects.toThrow(
        new ApiError("That person isn't assigned to that class."),
      );
    });
  });

  describe("listAssignments", () => {
    const assignments: Assignment[] = [
      { classId: "c1", className: "Gospel Doctrine", date: "2026-11-22", status: "pending" },
      { classId: "c2", className: "Youth Sunday School", date: "2026-11-29", status: "confirmed" },
      {
        classId: "c3",
        className: "Gospel Doctrine",
        date: "2026-12-06",
        status: "substitute requested",
      },
    ];

    it("gets the assignments with the token as a Bearer token and no body", async () => {
      const fetchMock = mockFetch(200, { assignments });

      await expect(facade.listAssignments("token-123")).resolves.toEqual(assignments);

      expect(fetchMock).toHaveBeenCalledWith("/api/assignments", {
        method: "GET",
        headers: { Authorization: "Bearer token-123" },
      });
    });

    it("accepts the last day of a year and a leap day", async () => {
      const dates = [
        { ...assignments[0]!, date: "2026-12-31" },
        { ...assignments[0]!, classId: "c4", date: "2028-02-29" },
      ];
      mockFetch(200, { assignments: dates });

      await expect(facade.listAssignments("token-123")).resolves.toEqual(dates);
    });

    it("returns an empty list", async () => {
      mockFetch(200, { assignments: [] });

      await expect(facade.listAssignments("token-123")).resolves.toEqual([]);
    });

    it.each([
      ["has no assignments field", {}],
      ["has assignments that aren't a list", { assignments: "none" }],
      ["has a status the UI doesn't know", { assignments: [{ ...assignments[0], status: "maybe" }] }],
      ["has an assignment without a class name", { assignments: [{ ...assignments[0], className: "" }] }],
      ["has a date that isn't YYYY-MM-DD", { assignments: [{ ...assignments[0], date: "Nov 22" }] }],
      ["has a month that doesn't exist", { assignments: [{ ...assignments[0], date: "2026-13-01" }] }],
      ["has a day the month doesn't have", { assignments: [{ ...assignments[0], date: "2026-02-30" }] }],
      ["has a day past the 31st", { assignments: [{ ...assignments[0], date: "2026-11-32" }] }],
      ["has one bad assignment among good ones", { assignments: [...assignments, null] }],
    ])("throws the generic message when the response %s", async (_, body) => {
      mockFetch(200, body);

      await expect(facade.listAssignments("token-123")).rejects.toThrow(
        new ApiError(GENERIC_ERROR_MESSAGE),
      );
    });

    it("throws UnauthorizedError when the API rejects the token", async () => {
      mockFetch(401, { error: "You're not signed in." });

      await expect(facade.listAssignments("token-123")).rejects.toThrow(UnauthorizedError);
    });

    it("throws the API's message for a 4xx response", async () => {
      const message = "A message from the API.";
      mockFetch(403, { error: message });

      const error = await facade.listAssignments("token-123").catch((e: unknown) => e);

      expect(error).toBeInstanceOf(ApiError);
      expect(error).not.toBeInstanceOf(UnauthorizedError);
      expect(error).toHaveProperty("message", message);
    });

    it("throws the generic message, not the API's, when the database is down", async () => {
      mockFetch(503, { error: "DynamoDB couldn't be reached." });

      await expect(facade.listAssignments("token-123")).rejects.toThrow(
        new ApiError(GENERIC_ERROR_MESSAGE),
      );
    });
  });

  describe("updateAssignment", () => {
    const saved: Assignment = {
      classId: "c1",
      className: "Gospel Doctrine",
      date: "2026-11-22",
      status: "confirmed",
    };

    it("puts the status with the token and returns the saved assignment", async () => {
      const fetchMock = mockFetch(200, { assignment: saved, notified: true });

      await expect(facade.updateAssignment("token-123", "c1", "confirmed")).resolves.toEqual({
        assignment: saved,
        notified: true,
      });

      expect(fetchMock).toHaveBeenCalledWith("/api/assignments/c1", {
        method: "PUT",
        headers: { "Content-Type": "application/json", Authorization: "Bearer token-123" },
        body: JSON.stringify({ status: "confirmed" }),
      });
    });

    it.each([
      ["false", false],
      ["missing", undefined],
      ["not a boolean", "true"],
    ])("says the leaders weren't emailed when notified is %s", async (_, notified) => {
      mockFetch(200, { assignment: saved, notified });

      await expect(facade.updateAssignment("token-123", "c1", "confirmed")).resolves.toEqual({
        assignment: saved,
        notified: false,
      });
    });

    it("sends a substitute request", async () => {
      const fetchMock = mockFetch(200, { assignment: { ...saved, status: "substitute requested" } });

      await facade.updateAssignment("token-123", "c1", "substitute requested");

      expect(fetchMock).toHaveBeenCalledWith(
        "/api/assignments/c1",
        expect.objectContaining({ body: JSON.stringify({ status: "substitute requested" }) }),
      );
    });

    it("encodes the class ID so it stays one path segment", async () => {
      const fetchMock = mockFetch(200, { assignment: saved });

      await facade.updateAssignment("token-123", "../logout?x=1", "confirmed");

      expect(fetchMock).toHaveBeenCalledWith("/api/assignments/..%2Flogout%3Fx%3D1", expect.anything());
    });

    it.each([
      ["has no assignment field", {}],
      ["has an assignment with a status the UI doesn't know", { assignment: { ...saved, status: "maybe" } }],
      ["has an assignment without a class ID", { assignment: { ...saved, classId: "" } }],
    ])("throws the generic message when the response %s", async (_, body) => {
      mockFetch(200, body);

      await expect(facade.updateAssignment("token-123", "c1", "confirmed")).rejects.toThrow(
        new ApiError(GENERIC_ERROR_MESSAGE),
      );
    });

    it("throws the API's message when the class isn't the caller's", async () => {
      mockFetch(403, { error: "You're not assigned to that class." });

      const error = await facade.updateAssignment("token-123", "c1", "confirmed").catch((e: unknown) => e);

      expect(error).toBeInstanceOf(ApiError);
      expect(error).not.toBeInstanceOf(UnauthorizedError);
      expect(error).toHaveProperty("message", "You're not assigned to that class.");
    });

    it("throws UnauthorizedError when the API rejects the token", async () => {
      mockFetch(401, { error: "You're not signed in." });

      await expect(facade.updateAssignment("token-123", "c1", "confirmed")).rejects.toThrow(
        UnauthorizedError,
      );
    });

    it("throws the generic message when the database is down", async () => {
      mockFetch(503, { error: "Something went wrong. Please try again." });

      await expect(facade.updateAssignment("token-123", "c1", "confirmed")).rejects.toThrow(
        new ApiError(GENERIC_ERROR_MESSAGE),
      );
    });
  });
});
