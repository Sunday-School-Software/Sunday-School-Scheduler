import {
  STATUSES,
  type Assignment,
  type ResponseStatus,
  type SavedResponse,
  type Status,
} from "../model/Assignment.ts";
import { ROLES, type Caller, type Role } from "../model/Caller.ts";
import { ApiError, UnauthorizedError } from "../model/errors.ts";
import type { Person } from "../model/Person.ts";
import {
  COVERAGES,
  type Class,
  type Coverage,
  type ScheduledClass,
  type ScheduledTeacher,
} from "../model/Schedule.ts";

// The `error` field the API puts in every failed response, if there is one.
function errorMessageFrom(body: unknown): string | undefined {
  if (typeof body === "object" && body !== null && "error" in body) {
    if (typeof body.error === "string" && body.error) {
      return body.error;
    }
  }
  return undefined;
}

// The `problem` field the API adds to account errors, such as "not-verified".
function problemFrom(body: unknown): string | undefined {
  if (typeof body === "object" && body !== null && "problem" in body) {
    if (typeof body.problem === "string" && body.problem) {
      return body.problem;
    }
  }
  return undefined;
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value !== "";
}

// A real YYYY-MM-DD day, so formatDate() can show it. Date.parse rejects
// "2026-13-01" but rolls "2026-02-30" over to March 2, so the date must also
// come back unchanged.
function isCalendarDate(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return false;
  }
  const time = Date.parse(`${value}T00:00:00Z`);
  return !Number.isNaN(time) && new Date(time).toISOString().startsWith(value);
}

function isAssignment(value: unknown): value is Assignment {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  const item = value as Record<string, unknown>;
  return (
    isNonEmptyString(item.classId) &&
    isNonEmptyString(item.className) &&
    isCalendarDate(item.date) &&
    STATUSES.includes(item.status as Status)
  );
}

function isCaller(value: unknown): value is Caller {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  const item = value as Record<string, unknown>;
  return isNonEmptyString(item.name) && ROLES.includes(item.role as Role);
}

function isPerson(value: unknown): value is Person {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  const item = value as Record<string, unknown>;
  return isNonEmptyString(item.personId) && isNonEmptyString(item.name) && ROLES.includes(item.role as Role);
}

function isScheduledTeacher(value: unknown): value is ScheduledTeacher {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  const item = value as Record<string, unknown>;
  return (
    isNonEmptyString(item.personId) &&
    isNonEmptyString(item.personName) &&
    STATUSES.includes(item.status as Status)
  );
}

function isClass(value: unknown): value is Class {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  const item = value as Record<string, unknown>;
  return (
    isNonEmptyString(item.classId) &&
    isNonEmptyString(item.name) &&
    isCalendarDate(item.date) &&
    Number.isInteger(item.numTeachers) &&
    (item.numTeachers as number) >= 1
  );
}

function isScheduledClass(value: unknown): value is ScheduledClass {
  if (!isClass(value)) {
    return false;
  }
  const { coverage, teachers } = value as Class & { coverage?: unknown; teachers?: unknown };
  return (
    COVERAGES.includes(coverage as Coverage) &&
    Array.isArray(teachers) &&
    teachers.every(isScheduledTeacher)
  );
}

// The only place the UI calls the API.
export class ServerFacade {
  public async getCaller(token: string): Promise<Caller> {
    const body = await this.request("GET", "/api/me", { token });
    if (!isCaller(body)) {
      throw new ApiError();
    }
    return { name: body.name, role: body.role };
  }

  public async register(name: string, email: string, password: string): Promise<void> {
    await this.request("POST", "/api/register", { body: { name, email, password } });
  }

  public async verifyEmail(email: string, code: string): Promise<void> {
    await this.request("POST", "/api/register/verify", { body: { email, code } });
  }

  public async resendCode(email: string): Promise<void> {
    await this.request("POST", "/api/register/resend", { body: { email } });
  }

  public async login(email: string, password: string): Promise<string> {
    const body = await this.request("POST", "/api/login", { body: { email, password } });
    const accessToken = (body as { accessToken?: unknown } | undefined)?.accessToken;
    if (typeof accessToken !== "string" || !accessToken) {
      throw new ApiError();
    }
    return accessToken;
  }

  public async logout(token: string): Promise<void> {
    await this.request("POST", "/api/logout", { body: {}, token });
  }

  // Throws ApiError if any assignment is malformed, rather than leaving it
  // out, so a teacher never misses a class without being told something's wrong.
  public async listAssignments(token: string): Promise<Assignment[]> {
    const body = await this.request("GET", "/api/assignments", { token });
    const assignments = (body as { assignments?: unknown } | undefined)?.assignments;
    if (!Array.isArray(assignments) || !assignments.every(isAssignment)) {
      throw new ApiError();
    }
    return assignments;
  }

  // Throws ApiError if any class is malformed, as listAssignments() does, so a
  // leader never misses a class without being told something's wrong.
  public async listSchedule(token: string): Promise<ScheduledClass[]> {
    const body = await this.request("GET", "/api/schedule", { token });
    const schedule = (body as { schedule?: unknown } | undefined)?.schedule;
    if (!Array.isArray(schedule) || !schedule.every(isScheduledClass)) {
      throw new ApiError();
    }
    return schedule;
  }

  // Returns the class as the API saved it, with its new ID. A 400 throws
  // ApiError with the API's message, which says what to fix.
  public async createClass(
    token: string,
    name: string,
    date: string,
    numTeachers: number,
  ): Promise<Class> {
    const body = await this.request("POST", "/api/classes", {
      body: { name, date, numTeachers },
      token,
    });
    const created = (body as { class?: unknown } | undefined)?.class;
    if (!isClass(created)) {
      throw new ApiError();
    }
    return {
      classId: created.classId,
      name: created.name,
      date: created.date,
      numTeachers: created.numTeachers,
    };
  }

  // Everyone, sorted by name, for the leader's picker. Throws ApiError if
  // anyone is malformed, as listSchedule() does.
  public async listPeople(token: string): Promise<Person[]> {
    const body = await this.request("GET", "/api/people", { token });
    const people = (body as { people?: unknown } | undefined)?.people;
    if (!Array.isArray(people) || !people.every(isPerson)) {
      throw new ApiError();
    }
    return people.map(({ personId, name, role }) => ({ personId, name, role }));
  }

  // Adds a teacher who has no account, with an email or without one, and
  // returns them as the picker lists them. The API's 400 and 409 messages
  // say what to fix, such as an email someone already has.
  public async createPerson(token: string, name: string, email?: string): Promise<Person> {
    const body = await this.request("POST", "/api/people", {
      body: email ? { name, email } : { name },
      token,
    });
    const created = (body as { person?: unknown } | undefined)?.person;
    if (!isPerson(created)) {
      throw new ApiError();
    }
    return { personId: created.personId, name: created.name, role: created.role };
  }

  // Assigns the person to an open slot in the class, as pending. A missing
  // class or person (404), a full class or someone already assigned (409)
  // throws ApiError with the API's message.
  public async assignTeacher(token: string, classId: string, personId: string): Promise<void> {
    await this.request("POST", `/api/classes/${encodeURIComponent(classId)}/assignments`, {
      body: { personId },
      token,
    });
  }

  // Replaces one of the class's teachers with another person, as pending.
  // Errors as assignTeacher(), plus 404 when the replaced teacher isn't
  // assigned to the class.
  public async reassignTeacher(
    token: string,
    classId: string,
    fromPersonId: string,
    toPersonId: string,
  ): Promise<void> {
    const path = `/api/classes/${encodeURIComponent(classId)}/assignments/${encodeURIComponent(fromPersonId)}`;
    await this.request("PUT", path, { body: { personId: toPersonId }, token });
  }

  // Records a teacher's answer for them, as a leader. Nobody is emailed.
  // A teacher who isn't assigned to the class (404) throws ApiError with the
  // API's message.
  public async recordResponse(
    token: string,
    classId: string,
    personId: string,
    status: ResponseStatus,
  ): Promise<void> {
    const path = `/api/classes/${encodeURIComponent(classId)}/assignments/${encodeURIComponent(personId)}`;
    await this.request("PUT", path, { body: { status }, token });
  }

  // Returns the assignment as the API saved it, and whether the leaders were
  // emailed. Anything but notified: true counts as not emailed, so the teacher
  // is never told the leaders know when they might not.
  public async updateAssignment(
    token: string,
    classId: string,
    status: ResponseStatus,
  ): Promise<SavedResponse> {
    const body = await this.request("PUT", `/api/assignments/${encodeURIComponent(classId)}`, {
      body: { status },
      token,
    });
    const { assignment, notified } = (body ?? {}) as { assignment?: unknown; notified?: unknown };
    if (!isAssignment(assignment)) {
      throw new ApiError();
    }
    return { assignment, notified: notified === true };
  }

  // Throws ApiError with the API's message for a 4xx, which says what the user
  // can fix. A 5xx, a 4xx without a message, or no response gets the generic
  // message, so server problems aren't described to the user. A 401 for a
  // request that sent a token throws UnauthorizedError. Login's 401 means a
  // wrong password, not an expired session, so it stays an ApiError.
  private async request(
    method: "GET" | "POST" | "PUT",
    path: string,
    { body, token }: { body?: unknown; token?: string },
  ): Promise<unknown> {
    const headers: Record<string, string> = {};
    if (body !== undefined) {
      headers["Content-Type"] = "application/json";
    }
    if (token) {
      headers.Authorization = `Bearer ${token}`;
    }

    let response: Response;
    try {
      response = await fetch(path, {
        method,
        headers,
        ...(body !== undefined && { body: JSON.stringify(body) }),
      });
    } catch {
      throw new ApiError();
    }

    const responseBody: unknown = await response.json().catch(() => undefined);
    if (response.ok) {
      return responseBody;
    }

    if (response.status >= 500) {
      throw new ApiError();
    }
    const message = errorMessageFrom(responseBody);
    if (response.status === 401 && token) {
      throw new UnauthorizedError(message);
    }
    throw new ApiError(message, problemFrom(responseBody));
  }
}
