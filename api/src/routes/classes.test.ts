import { afterEach, beforeAll, beforeEach, describe, expect, it, jest } from "@jest/globals";
import { CognitoIdentityProviderClient } from "@aws-sdk/client-cognito-identity-provider";
import {
  DynamoDBClient,
  InternalServerError,
  PutItemCommand,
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
import { createClassService } from "../services/classes.js";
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

const mockDb = mockClient(DynamoDBClient);
const key = createSigningKey();
const env = { DYNAMODB_TABLE: "test-table" };
let app: Express;
let token: string;

beforeAll(() => {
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

const consoleSpies = (["log", "info", "warn", "error"] as const).map((method) =>
  jest.spyOn(console, method).mockImplementation(() => {}),
);
const logged = () => consoleSpies.flatMap((spy) => spy.mock.calls).map((args) => args.join(" "));

const puts = () => mockDb.commandCalls(PutItemCommand);

const postClass = (body: unknown) =>
  request(app).post("/api/classes").set("Authorization", `Bearer ${token}`).send(body as object);

// Sunday, Jan 10, 2027.
const valid = { name: "Gospel Doctrine", date: "2027-01-10", numTeachers: 2 };

const somethingWentWrong = { error: "Something went wrong. Please try again." };
const nameError = { error: "Give the class a name." };
const dateError = { error: "The date must be a Sunday, written YYYY-MM-DD." };
const numTeachersError = { error: "The number of teachers must be a whole number, 1 or more." };

beforeEach(() => {
  mockDb.reset();
  mockDb.on(QueryCommand, { IndexName: "ByUser" }).resolves({ Items: [callerItem("leader")] });
  mockDb.on(QueryCommand, { IndexName: "GSI2" }).resolves({ Items: [] });
  mockDb.on(PutItemCommand).resolves({});
  consoleSpies.forEach((spy) => spy.mockClear());
});

afterEach(() => {
  for (const line of logged()) {
    expect(line).not.toContain(token);
  }
});

describe("POST /api/classes", () => {
  it("creates the class and returns it with 201", async () => {
    const res = await postClass(valid);

    expect(res.status).toBe(201);
    const created = (res.body as { class: { classId: string } }).class;
    expect(res.body).toEqual({ class: { classId: expect.any(String), ...valid } });
    expect(puts()).toHaveLength(1);
    expect(puts()[0]?.args[0].input.Item).toMatchObject({
      pk: { S: `CLASS#${created.classId}` },
      name: { S: "Gospel Doctrine" },
      date: { S: "2027-01-10" },
      num_teachers: { N: "2" },
    });
  });

  it("saves the name without the spaces around it", async () => {
    const res = await postClass({ ...valid, name: "  Gospel Doctrine \n" });

    expect(res.status).toBe(201);
    expect((res.body as { class: { name: string } }).class.name).toBe("Gospel Doctrine");
    expect(puts()[0]?.args[0].input.Item?.name).toEqual({ S: "Gospel Doctrine" });
  });

  it("lets an admin create a class", async () => {
    mockDb.on(QueryCommand, { IndexName: "ByUser" }).resolves({ Items: [callerItem("admin")] });

    const res = await postClass(valid);

    expect(res.status).toBe(201);
    expect(puts()).toHaveLength(1);
  });

  it("returns 403 to a teacher without writing anything", async () => {
    mockDb.on(QueryCommand, { IndexName: "ByUser" }).resolves({ Items: [callerItem("teacher")] });

    const res = await postClass(valid);

    expect(res.status).toBe(403);
    expect(res.body).toEqual({ error: "Only leaders can do that." });
    expect(puts()).toHaveLength(0);
  });

  it("returns 403 to a teacher even when the class isn't valid", async () => {
    mockDb.on(QueryCommand, { IndexName: "ByUser" }).resolves({ Items: [callerItem("teacher")] });

    const res = await postClass({});

    expect(res.status).toBe(403);
  });

  it("returns 401 without a token, before reading anything", async () => {
    const res = await request(app).post("/api/classes").send(valid);

    expect(res.status).toBe(401);
    expect(mockDb.calls()).toHaveLength(0);
  });

  it.each<[string, unknown, { error: string }]>([
    ["no body", undefined, nameError],
    ["a missing name", { date: valid.date, numTeachers: 1 }, nameError],
    ["an empty name", { ...valid, name: "" }, nameError],
    ["a name of only spaces", { ...valid, name: "   " }, nameError],
    ["a name that isn't a string", { ...valid, name: 42 }, nameError],
    ["a missing date", { name: valid.name, numTeachers: 1 }, dateError],
    ["a Saturday", { ...valid, date: "2027-01-09" }, dateError],
    ["a Monday", { ...valid, date: "2027-01-11" }, dateError],
    ["a date in another format", { ...valid, date: "01/10/2027" }, dateError],
    ["a date that doesn't exist", { ...valid, date: "2022-04-31" }, dateError],
    ["a missing number of teachers", { name: valid.name, date: valid.date }, numTeachersError],
    ["0 teachers", { ...valid, numTeachers: 0 }, numTeachersError],
    ["a negative number of teachers", { ...valid, numTeachers: -1 }, numTeachersError],
    ["a fraction of a teacher", { ...valid, numTeachers: 1.5 }, numTeachersError],
    ["more teachers than DynamoDB can store", { ...valid, numTeachers: 1e200 }, numTeachersError],
    ["a number of teachers as a string", { ...valid, numTeachers: "2" }, numTeachersError],
  ])("returns 400 for %s, without writing anything", async (_name, body, error) => {
    const res = await postClass(body);

    expect(res.status).toBe(400);
    expect(res.body).toEqual(error);
    expect(puts()).toHaveLength(0);
  });

  it("returns 409, without writing, when a class with the same name is on that Sunday", async () => {
    mockDb.on(QueryCommand, { IndexName: "GSI2" }).resolves({
      Items: [
        {
          pk: { S: "CLASS#c1" },
          sk: { S: "CLASS" },
          class_id: { S: "c1" },
          name: { S: "Gospel Doctrine" },
          date: { S: "2027-01-10" },
          num_teachers: { N: "1" },
        },
      ],
    });

    const res = await postClass({ ...valid, name: "gospel doctrine" });

    expect(res.status).toBe(409);
    expect(res.body).toEqual({ error: "There's already a class called Gospel Doctrine on that Sunday." });
    expect(puts()).toHaveLength(0);
    expect(logged()).toEqual([]);
  });

  it("returns 400 for a body that isn't JSON", async () => {
    const res = await request(app)
      .post("/api/classes")
      .set("Authorization", `Bearer ${token}`)
      .set("Content-Type", "application/json")
      .send("{not json");

    expect(res.status).toBe(400);
    expect(puts()).toHaveLength(0);
  });

  it("returns 503 and logs the reason when DynamoDB is down", async () => {
    mockDb.on(PutItemCommand).rejects(new InternalServerError({ message: "DynamoDB is down.", $metadata: {} }));

    const res = await postClass(valid);

    expect(res.status).toBe(503);
    expect(res.body).toEqual(somethingWentWrong);
    expect(logged()).toEqual(["Creating a class failed: DynamoDB is down."]);
  });

  it("returns a generic 500 for a DynamoDB error that retrying won't fix", async () => {
    mockDb
      .on(PutItemCommand)
      .rejects(new ResourceNotFoundException({ message: "Requested resource not found", $metadata: {} }));

    const res = await postClass(valid);

    expect(res.status).toBe(500);
    expect(res.body).toEqual(somethingWentWrong);
    expect(logged()).toEqual(["Creating a class failed: Requested resource not found"]);
  });
});
