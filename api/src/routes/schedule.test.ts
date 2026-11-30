import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, jest } from "@jest/globals";
import { CognitoIdentityProviderClient } from "@aws-sdk/client-cognito-identity-provider";
import {
  DynamoDBClient,
  InternalServerError,
  QueryCommand,
  ResourceNotFoundException,
  type AttributeValue,
} from "@aws-sdk/client-dynamodb";
import { SESv2Client } from "@aws-sdk/client-sesv2";
import { mockClient } from "aws-sdk-client-mock";
import type { Express } from "express";
import request from "supertest";
import { createApp } from "../app.js";
import { createAuthService } from "../services/auth.js";
import { createClassService, type Status } from "../services/classes.js";
import { createEmailService } from "../services/email.js";
import { createUserService, type Role } from "../services/users.js";
import {
  accessClaims,
  cognitoEnv,
  createSigningKey,
  jwksFetcher,
  signToken,
  USER_ID,
} from "../testing/tokens.js";

// Wednesday, Jan 6, 2027, in the morning, on the machine's clock. Not the real
// date, so the tests show that the route reads the frozen clock.
const TODAY = new Date(2027, 0, 6, 9, 0);

// The caller's Person, as the User Service stores it, with the given role.
const callerItem = (role: Role): Record<string, AttributeValue> => ({
  pk: { S: "PERSON#caller" },
  sk: { S: "PERSON" },
  gsi1pk: { S: "PEOPLE" },
  gsi1sk: { S: `${role}#Leader One#caller` },
  person_id: { S: "caller" },
  name: { S: "Leader One" },
  role: { S: role },
  user_id: { S: USER_ID },
});

// Classes and assignments as docs/data-model.md stores them in GSI2, without
// the copied class_name, which the schedule doesn't read.
const classItem = (classId: string, name: string, date: string, numTeachers: number): Record<string, AttributeValue> => ({
  pk: { S: `CLASS#${classId}` },
  sk: { S: "CLASS" },
  gsi2pk: { S: "SCHEDULE" },
  gsi2sk: { S: `${date}#${classId}` },
  class_id: { S: classId },
  name: { S: name },
  date: { S: date },
  num_teachers: { N: String(numTeachers) },
});
const assignItem = (
  classId: string,
  date: string,
  personId: string,
  personName: string,
  status: Status,
): Record<string, AttributeValue> => ({
  pk: { S: `CLASS#${classId}` },
  sk: { S: `ASSIGN#${personId}` },
  gsi1pk: { S: `PERSON#${personId}` },
  gsi1sk: { S: `${date}#${classId}` },
  gsi2pk: { S: "SCHEDULE" },
  gsi2sk: { S: `${date}#${classId}#${personId}` },
  class_id: { S: classId },
  person_id: { S: personId },
  person_name: { S: personName },
  status: { S: status },
  date: { S: date },
});

// One class of each coverage, in GSI2's order (by date, then class ID).
const scheduleItems = [
  classItem("gd-1", "Gospel Doctrine", "2027-01-10", 1),
  assignItem("gd-1", "2027-01-10", "p-a", "Teacher A", "confirmed"),
  classItem("ys-1", "Youth Sunday School", "2027-01-10", 2),
  assignItem("ys-1", "2027-01-10", "p-b", "Teacher B", "confirmed"),
  assignItem("ys-1", "2027-01-10", "p-c", "Teacher C", "pending"),
  classItem("gd-2", "Gospel Doctrine", "2027-01-17", 1),
  assignItem("gd-2", "2027-01-17", "p-a", "Teacher A", "substitute requested"),
  classItem("ys-2", "Youth Sunday School", "2027-01-17", 2),
  assignItem("ys-2", "2027-01-17", "p-b", "Teacher B", "confirmed"),
];

const mockDb = mockClient(DynamoDBClient);
const key = createSigningKey();
const env = { DYNAMODB_TABLE: "test-table" };
let app: Express;
let token: string;

// Only Date is frozen, as in assignments.test.ts.
beforeAll(() => {
  jest.useFakeTimers({
    now: TODAY,
    doNotFake: [
      "hrtime",
      "nextTick",
      "performance",
      "queueMicrotask",
      "requestAnimationFrame",
      "cancelAnimationFrame",
      "requestIdleCallback",
      "cancelIdleCallback",
      "setImmediate",
      "clearImmediate",
      "setInterval",
      "clearInterval",
      "setTimeout",
      "clearTimeout",
    ],
  });
  // Signed after freezing, so the token's expiry is an hour after TODAY.
  token = signToken(key, accessClaims());
  app = createApp(
    {
      auth: createAuthService(new CognitoIdentityProviderClient({ region: "local" }), cognitoEnv, jwksFetcher([key])),
      users: createUserService(new DynamoDBClient({ region: "local" }), env),
      classes: createClassService(new DynamoDBClient({ region: "local" }), env),
      email: createEmailService(new SESv2Client({ region: "local" }), env),
    },
    env,
  );
});

afterAll(() => {
  jest.useRealTimers();
});

const consoleSpies = (["log", "info", "warn", "error"] as const).map((method) =>
  jest.spyOn(console, method).mockImplementation(() => {}),
);
const logged = () => consoleSpies.flatMap((spy) => spy.mock.calls).map((args) => args.join(" "));

const scheduleQueries = () =>
  mockDb.commandCalls(QueryCommand).filter((call) => call.args[0].input.IndexName === "GSI2");

const getSchedule = () => request(app).get("/api/schedule").set("Authorization", `Bearer ${token}`);

const somethingWentWrong = { error: "Something went wrong. Please try again." };

beforeEach(() => {
  mockDb.reset();
  mockDb.on(QueryCommand, { IndexName: "ByUser" }).resolves({ Items: [callerItem("leader")] });
  mockDb.on(QueryCommand, { IndexName: "GSI2" }).resolves({ Items: scheduleItems });
  consoleSpies.forEach((spy) => spy.mockClear());
});

afterEach(() => {
  for (const line of logged()) {
    expect(line).not.toContain(token);
  }
});

describe("GET /api/schedule", () => {
  it("returns every class with its teachers, marked covered, tentative or uncovered", async () => {
    const res = await getSchedule();

    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      schedule: [
        {
          classId: "gd-1",
          name: "Gospel Doctrine",
          date: "2027-01-10",
          numTeachers: 1,
          coverage: "covered",
          teachers: [{ personId: "p-a", personName: "Teacher A", status: "confirmed" }],
        },
        {
          classId: "ys-1",
          name: "Youth Sunday School",
          date: "2027-01-10",
          numTeachers: 2,
          coverage: "tentative",
          teachers: [
            { personId: "p-b", personName: "Teacher B", status: "confirmed" },
            { personId: "p-c", personName: "Teacher C", status: "pending" },
          ],
        },
        {
          classId: "gd-2",
          name: "Gospel Doctrine",
          date: "2027-01-17",
          numTeachers: 1,
          coverage: "uncovered",
          teachers: [{ personId: "p-a", personName: "Teacher A", status: "substitute requested" }],
        },
        {
          classId: "ys-2",
          name: "Youth Sunday School",
          date: "2027-01-17",
          numTeachers: 2,
          coverage: "uncovered",
          teachers: [{ personId: "p-b", personName: "Teacher B", status: "confirmed" }],
        },
      ],
    });
  });

  it("returns an empty schedule when there are no classes", async () => {
    mockDb.on(QueryCommand, { IndexName: "GSI2" }).resolves({ Items: [] });

    const res = await getSchedule();

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ schedule: [] });
  });

  it("asks only for classes from today through 28 days from today", async () => {
    await getSchedule();

    const values = scheduleQueries()[0]?.args[0].input.ExpressionAttributeValues;
    expect(values?.[":pk"]).toEqual({ S: "SCHEDULE" });
    expect(values?.[":from"]).toEqual({ S: "2027-01-06" });
    expect(values?.[":to"]).toEqual({ S: "2027-02-03~" });
  });

  it("lets an admin see the schedule", async () => {
    mockDb.on(QueryCommand, { IndexName: "ByUser" }).resolves({ Items: [callerItem("admin")] });

    const res = await getSchedule();

    expect(res.status).toBe(200);
    expect((res.body as { schedule: unknown[] }).schedule).toHaveLength(4);
  });

  it("returns 403 to a teacher without reading the schedule", async () => {
    mockDb.on(QueryCommand, { IndexName: "ByUser" }).resolves({ Items: [callerItem("teacher")] });

    const res = await getSchedule();

    expect(res.status).toBe(403);
    expect(res.body).toEqual({ error: "Only leaders can do that." });
    expect(scheduleQueries()).toHaveLength(0);
  });

  it("returns 401 without a token, before reading anything", async () => {
    const res = await request(app).get("/api/schedule");

    expect(res.status).toBe(401);
    expect(mockDb.calls()).toHaveLength(0);
  });

  it("returns 503 and logs the reason when DynamoDB is down for the schedule Query", async () => {
    mockDb
      .on(QueryCommand, { IndexName: "GSI2" })
      .rejects(new InternalServerError({ message: "DynamoDB is down.", $metadata: {} }));

    const res = await getSchedule();

    expect(res.status).toBe(503);
    expect(res.body).toEqual(somethingWentWrong);
    expect(logged()).toEqual(["Listing the schedule failed: DynamoDB is down."]);
  });

  it("returns a generic 500 for a DynamoDB error that retrying won't fix", async () => {
    mockDb
      .on(QueryCommand, { IndexName: "GSI2" })
      .rejects(new ResourceNotFoundException({ message: "Requested resource not found", $metadata: {} }));

    const res = await getSchedule();

    expect(res.status).toBe(500);
    expect(res.body).toEqual(somethingWentWrong);
    expect(logged()).toEqual(["Listing the schedule failed: Requested resource not found"]);
  });
});
