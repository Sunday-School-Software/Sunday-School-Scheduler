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

// A Person in GSI1's PEOPLE partition, with an email and an account.
const personItem = (personId: string, name: string, role: Role): Record<string, AttributeValue> => ({
  pk: { S: `PERSON#${personId}` },
  sk: { S: "PERSON" },
  gsi1pk: { S: "PEOPLE" },
  gsi1sk: { S: `${role}#${name}#${personId}` },
  person_id: { S: personId },
  name: { S: name },
  role: { S: role },
  email: { S: `${personId}@example.com` },
  user_id: { S: `user-${personId}` },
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

const getPeople = () => request(app).get("/api/people").set("Authorization", `Bearer ${token}`);

const somethingWentWrong = { error: "Something went wrong. Please try again." };

beforeEach(() => {
  mockDb.reset();
  mockDb.on(QueryCommand, { IndexName: "ByUser" }).resolves({ Items: [callerItem("leader")] });
  mockDb.on(QueryCommand, { IndexName: "GSI1" }).resolves({
    Items: [personItem("p1", "Leader One", "leader"), personItem("p2", "Ann Teacher", "teacher")],
  });
  consoleSpies.forEach((spy) => spy.mockClear());
});

afterEach(() => {
  for (const line of logged()) {
    expect(line).not.toContain(token);
  }
});

describe("GET /api/people", () => {
  it("lists everyone by name, with only their ID, name and role", async () => {
    const res = await getPeople();

    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      people: [
        { personId: "p2", name: "Ann Teacher", role: "teacher" },
        { personId: "p1", name: "Leader One", role: "leader" },
      ],
    });
  });

  it("lets an admin list people", async () => {
    mockDb.on(QueryCommand, { IndexName: "ByUser" }).resolves({ Items: [callerItem("admin")] });

    expect((await getPeople()).status).toBe(200);
  });

  it("returns 403 to a teacher without listing anyone", async () => {
    mockDb.on(QueryCommand, { IndexName: "ByUser" }).resolves({ Items: [callerItem("teacher")] });

    const res = await getPeople();

    expect(res.status).toBe(403);
    expect(res.body).toEqual({ error: "Only leaders can do that." });
    expect(mockDb.commandCalls(QueryCommand, { IndexName: "GSI1" })).toHaveLength(0);
  });

  it("returns 401 without a token", async () => {
    const res = await request(app).get("/api/people");

    expect(res.status).toBe(401);
    expect(mockDb.calls()).toHaveLength(0);
  });

  it("returns 503 and logs the reason when DynamoDB is down", async () => {
    mockDb
      .on(QueryCommand, { IndexName: "GSI1" })
      .rejects(new InternalServerError({ message: "DynamoDB is down.", $metadata: {} }));

    const res = await getPeople();

    expect(res.status).toBe(503);
    expect(res.body).toEqual(somethingWentWrong);
    expect(logged()).toEqual(["Listing people failed: DynamoDB is down."]);
  });

  it("returns a generic 500 for a DynamoDB error that retrying won't fix", async () => {
    mockDb
      .on(QueryCommand, { IndexName: "GSI1" })
      .rejects(new ResourceNotFoundException({ message: "Requested resource not found", $metadata: {} }));

    const res = await getPeople();

    expect(res.status).toBe(500);
    expect(logged()).toEqual(["Listing people failed: Requested resource not found"]);
  });
});

describe("POST /api/people", () => {
  const postPerson = (body: unknown) =>
    request(app).post("/api/people").set("Authorization", `Bearer ${token}`).send(body as object);
  const putItem = () => mockDb.commandCalls(PutItemCommand)[0]?.args[0].input.Item;

  beforeEach(() => {
    mockDb.on(QueryCommand, { IndexName: "ByEmail" }).resolves({ Items: [] });
    mockDb.on(PutItemCommand).resolves({});
  });

  it("adds a teacher with an email and returns 201 with their ID, name and role", async () => {
    const res = await postPerson({ name: "  Carl Teacher ", email: " Carl@Example.com " });

    expect(res.status).toBe(201);
    expect(res.body).toEqual({
      person: { personId: expect.any(String), name: "Carl Teacher", role: "teacher" },
    });
    expect(putItem()).toMatchObject({
      person_id: { S: (res.body as { person: { personId: string } }).person.personId },
      name: { S: "Carl Teacher" },
      role: { S: "teacher" },
      email: { S: "carl@example.com" },
    });
    expect(putItem()).not.toHaveProperty("user_id");
  });

  it.each([
    ["no email", { name: "Dana Teacher" }],
    ["a blank email", { name: "Dana Teacher", email: "  " }],
    ["a null email", { name: "Dana Teacher", email: null }],
  ])("adds a teacher without an email when given %s", async (_case, body) => {
    const res = await postPerson(body);

    expect(res.status).toBe(201);
    expect((res.body as { person: unknown }).person).toMatchObject({ name: "Dana Teacher", role: "teacher" });
    expect(putItem()).not.toHaveProperty("email");
    expect(mockDb.commandCalls(QueryCommand, { IndexName: "ByEmail" })).toHaveLength(0);
  });

  it("accepts a name of exactly 100 characters and an email of exactly 254", async () => {
    const res = await postPerson({ name: "a".repeat(100), email: `${"a".repeat(242)}@example.com` });

    expect(res.status).toBe(201);
  });

  it("lets an admin add a person", async () => {
    mockDb.on(QueryCommand, { IndexName: "ByUser" }).resolves({ Items: [callerItem("admin")] });

    expect((await postPerson({ name: "Dana Teacher" })).status).toBe(201);
  });

  it("returns 409 with a clear message and adds nobody when someone already has the email", async () => {
    mockDb
      .on(QueryCommand, { IndexName: "ByEmail" })
      .resolves({ Items: [personItem("p2", "Ann Teacher", "teacher")] });

    const res = await postPerson({ name: "Ann Again", email: "P2@example.com" });

    expect(res.status).toBe(409);
    expect(res.body).toEqual({ error: "Ann Teacher already has that email address." });
    expect(mockDb.commandCalls(QueryCommand, { IndexName: "ByEmail" })[0]?.args[0].input.ExpressionAttributeValues).toEqual(
      { ":email": { S: "p2@example.com" } },
    );
    expect(mockDb.commandCalls(PutItemCommand)).toHaveLength(0);
  });

  it.each([
    ["no body", undefined, "Give the person a name."],
    ["no name", { email: "e@example.com" }, "Give the person a name."],
    ["a blank name", { name: "   " }, "Give the person a name."],
    ["a name that isn't text", { name: 42 }, "Give the person a name."],
    ["an email that isn't text", { name: "Erin", email: 42 }, "The email address must be text."],
    ["an email without an @", { name: "Erin", email: "erin.example.com" }, "That email address doesn't look right."],
    ["an email with a space", { name: "Erin", email: "erin @example.com" }, "That email address doesn't look right."],
    ["an email without a domain", { name: "Erin", email: "erin@localhost" }, "That email address doesn't look right."],
    ["an email with a display name", { name: "Erin", email: "x<erin@example.com>" }, "That email address doesn't look right."],
    ["two emails", { name: "Erin", email: "erin@example.com,ann@example.com" }, "That email address doesn't look right."],
    ["a name over 100 characters", { name: "a".repeat(101) }, "Enter a name of 100 characters or fewer."],
    [
      "an email over 254 characters",
      { name: "Erin", email: `${"a".repeat(243)}@example.com` },
      "That email address doesn't look right.",
    ],
  ])("returns 400 and adds nobody for %s", async (_case, body, error) => {
    const res = await postPerson(body);

    expect(res.status).toBe(400);
    expect(res.body).toEqual({ error });
    expect(mockDb.commandCalls(PutItemCommand)).toHaveLength(0);
  });

  it("returns 403 to a teacher and adds nobody", async () => {
    mockDb.on(QueryCommand, { IndexName: "ByUser" }).resolves({ Items: [callerItem("teacher")] });

    const res = await postPerson({ name: "Dana Teacher", email: "dana@example.com" });

    expect(res.status).toBe(403);
    expect(res.body).toEqual({ error: "Only leaders can do that." });
    expect(mockDb.commandCalls(QueryCommand, { IndexName: "ByEmail" })).toHaveLength(0);
    expect(mockDb.commandCalls(PutItemCommand)).toHaveLength(0);
  });

  it("returns 401 without a token", async () => {
    const res = await request(app).post("/api/people").send({ name: "Dana Teacher" });

    expect(res.status).toBe(401);
    expect(mockDb.calls()).toHaveLength(0);
  });

  it("returns 503 and logs the reason when DynamoDB is down", async () => {
    mockDb.on(PutItemCommand).rejects(new InternalServerError({ message: "DynamoDB is down.", $metadata: {} }));

    const res = await postPerson({ name: "Dana Teacher" });

    expect(res.status).toBe(503);
    expect(res.body).toEqual(somethingWentWrong);
    expect(logged()).toEqual(["Adding a person failed: DynamoDB is down."]);
  });

  it("returns a generic 500 for a DynamoDB error that retrying won't fix", async () => {
    mockDb
      .on(PutItemCommand)
      .rejects(new ResourceNotFoundException({ message: "Requested resource not found", $metadata: {} }));

    const res = await postPerson({ name: "Dana Teacher" });

    expect(res.status).toBe(500);
    expect(res.body).toEqual(somethingWentWrong);
  });
});
