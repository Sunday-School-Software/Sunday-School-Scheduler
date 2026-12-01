import { afterEach, beforeAll, beforeEach, describe, expect, it, jest } from "@jest/globals";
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
