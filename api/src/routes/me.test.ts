import { beforeEach, describe, expect, it } from "@jest/globals";
import { CognitoIdentityProviderClient } from "@aws-sdk/client-cognito-identity-provider";
import { DynamoDBClient, QueryCommand, type AttributeValue } from "@aws-sdk/client-dynamodb";
import { SESv2Client } from "@aws-sdk/client-sesv2";
import { mockClient } from "aws-sdk-client-mock";
import request from "supertest";
import { createApp } from "../app.js";
import { createAuthService } from "../services/auth.js";
import { createClassService } from "../services/classes.js";
import { createEmailService } from "../services/email.js";
import { createUserService, ROLES, type Role } from "../services/users.js";
import {
  accessClaims,
  cognitoEnv,
  createSigningKey,
  jwksFetcher,
  signToken,
  USER_ID,
} from "../testing/tokens.js";

const key = createSigningKey();
const TOKEN = signToken(key, accessClaims());
const env = { DYNAMODB_TABLE: "test-table" };

const mockDb = mockClient(DynamoDBClient);

const app = createApp({
  auth: createAuthService(new CognitoIdentityProviderClient({ region: "local" }), cognitoEnv, jwksFetcher([key])),
  users: createUserService(new DynamoDBClient({ region: "local" }), env),
  classes: createClassService(new DynamoDBClient({ region: "local" }), env),
  email: createEmailService(new SESv2Client({ region: "local" }), env),
});

// The caller's Person, as the User Service stores it, with the given role.
const callerItem = (role: Role): Record<string, AttributeValue> => ({
  pk: { S: "PERSON#caller" },
  sk: { S: "PERSON" },
  gsi1pk: { S: "PEOPLE" },
  gsi1sk: { S: `${role}#Sister Lee#caller` },
  person_id: { S: "caller" },
  name: { S: "Sister Lee" },
  role: { S: role },
  email: { S: "lee@example.com" },
  user_id: { S: USER_ID },
});

beforeEach(() => {
  mockDb.reset();
});

describe("GET /api/me", () => {
  it.each(ROLES)("returns a %s's name and role, and nothing else", async (role) => {
    mockDb.on(QueryCommand, { IndexName: "ByUser" }).resolves({ Items: [callerItem(role)] });

    const res = await request(app).get("/api/me").set("Authorization", `Bearer ${TOKEN}`);

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ name: "Sister Lee", role });
  });

  it("returns 401 without a token", async () => {
    const res = await request(app).get("/api/me");

    expect(res.status).toBe(401);
    expect(res.body).toEqual({ error: "You're not signed in." });
  });
});
