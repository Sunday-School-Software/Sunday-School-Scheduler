import { beforeEach, describe, expect, it } from "@jest/globals";
import {
  ConditionalCheckFailedException,
  DynamoDBClient,
  GetItemCommand,
  InternalServerError,
  PutItemCommand,
  QueryCommand,
  ResourceNotFoundException,
  UpdateItemCommand,
  type AttributeValue,
} from "@aws-sdk/client-dynamodb";
import { mockClient } from "aws-sdk-client-mock";
import { DatabaseUnavailableError } from "../db/client.js";
import { SEED_TEACHERS, seedItems } from "../db/seed.js";
import { createUserService, DuplicateEmailError } from "./users.js";

const mockDb = mockClient(DynamoDBClient);
const client = new DynamoDBClient({ region: "local" });
const users = createUserService(client, { DYNAMODB_TABLE: "test-table" });

const USER_ID = "8f0c3a52-1b7e-4c3d-9a6f-2e4d5c6b7a80";
const teacher = SEED_TEACHERS[0]!;

// The Person item the seed script writes, so these tests read what it stores.
const personItem = (): Record<string, AttributeValue> =>
  seedItems([teacher], new Map([[teacher.personId, USER_ID]]), ["2026-11-22"], new Date())[0]!;

beforeEach(() => {
  mockDb.reset();
  mockDb.on(QueryCommand).resolves({ Items: [personItem()] });
});

describe("create", () => {
  const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

  beforeEach(() => {
    mockDb.on(QueryCommand, { IndexName: "ByEmail" }).resolves({ Items: [] });
    mockDb.on(PutItemCommand).resolves({});
  });

  it("adds a teacher with a new ID and no account, keyed as in docs/data-model.md", async () => {
    const person = await users.create({ name: "Teacher C", email: "Teacher.C@Example.com" });

    expect(person).toEqual({
      personId: expect.stringMatching(UUID),
      name: "Teacher C",
      role: "teacher",
      email: "teacher.c@example.com",
    });
    const calls = mockDb.commandCalls(PutItemCommand);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.args[0].input).toEqual({
      TableName: "test-table",
      Item: {
        pk: { S: `PERSON#${person.personId}` },
        sk: { S: "PERSON" },
        gsi1pk: { S: "PEOPLE" },
        gsi1sk: { S: `teacher#Teacher C#${person.personId}` },
        person_id: { S: person.personId },
        name: { S: "Teacher C" },
        role: { S: "teacher" },
        email: { S: "teacher.c@example.com" },
      },
      ConditionExpression: "attribute_not_exists(pk)",
    });
  });

  it("looks the email up in ByEmail, in lowercase, before adding the Person", async () => {
    await users.create({ name: "Teacher C", email: "Teacher.C@Example.com" });

    const queries = mockDb.commandCalls(QueryCommand);
    expect(queries).toHaveLength(1);
    expect(queries[0]?.args[0].input).toEqual({
      TableName: "test-table",
      IndexName: "ByEmail",
      KeyConditionExpression: "email = :email",
      ExpressionAttributeValues: { ":email": { S: "teacher.c@example.com" } },
      Limit: 1,
    });
  });

  it("adds a teacher without an email, without looking one up", async () => {
    const person = await users.create({ name: "Teacher D" });

    expect(person).not.toHaveProperty("email");
    expect(mockDb.commandCalls(QueryCommand)).toHaveLength(0);
    expect(mockDb.commandCalls(PutItemCommand)[0]?.args[0].input.Item).not.toHaveProperty("email");
  });

  it("gives each Person a different ID", async () => {
    const first = await users.create({ name: "Teacher D" });
    const second = await users.create({ name: "Teacher D" });

    expect(first.personId).not.toBe(second.personId);
  });

  it("throws DuplicateEmailError, naming who has the email, and adds nobody", async () => {
    mockDb.on(QueryCommand, { IndexName: "ByEmail" }).resolves({ Items: [personItem()] });

    const err = await users.create({ name: "Teacher C", email: teacher.email }).catch((e: unknown) => e);

    expect(err).toBeInstanceOf(DuplicateEmailError);
    expect((err as Error).message).toBe(`${teacher.name} already has that email address.`);
    expect(mockDb.commandCalls(PutItemCommand)).toHaveLength(0);
  });

  it("throws DatabaseUnavailableError and adds nobody when the email lookup fails", async () => {
    mockDb
      .on(QueryCommand, { IndexName: "ByEmail" })
      .rejects(new InternalServerError({ message: "DynamoDB is down.", $metadata: {} }));

    await expect(users.create({ name: "Teacher C", email: "c@example.com" })).rejects.toBeInstanceOf(
      DatabaseUnavailableError,
    );
    expect(mockDb.commandCalls(PutItemCommand)).toHaveLength(0);
  });

  it("throws DatabaseUnavailableError when the Put fails", async () => {
    mockDb.on(PutItemCommand).rejects(new InternalServerError({ message: "DynamoDB is down.", $metadata: {} }));

    await expect(users.create({ name: "Teacher D" })).rejects.toBeInstanceOf(DatabaseUnavailableError);
  });
});

describe("findById", () => {
  it("returns the Person with the ID, read from its key", async () => {
    mockDb.on(GetItemCommand).resolves({ Item: personItem() });

    await expect(users.findById(teacher.personId)).resolves.toEqual({
      personId: teacher.personId,
      name: teacher.name,
      role: "teacher",
      email: teacher.email,
      userId: USER_ID,
    });

    const calls = mockDb.commandCalls(GetItemCommand);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.args[0].input).toEqual({
      TableName: "test-table",
      Key: { pk: { S: `PERSON#${teacher.personId}` }, sk: { S: "PERSON" } },
    });
  });

  it("returns the Person without an email when they have none", async () => {
    const item = personItem();
    delete item.email;
    mockDb.on(GetItemCommand).resolves({ Item: item });

    await expect(users.findById(teacher.personId)).resolves.not.toHaveProperty("email");
  });

  it("returns undefined when there's no such Person", async () => {
    mockDb.on(GetItemCommand).resolves({});

    await expect(users.findById("nobody")).resolves.toBeUndefined();
  });

  it("throws DatabaseUnavailableError when DynamoDB fails", async () => {
    mockDb
      .on(GetItemCommand)
      .rejects(new InternalServerError({ message: "DynamoDB is down.", $metadata: {} }));

    await expect(users.findById(teacher.personId)).rejects.toBeInstanceOf(DatabaseUnavailableError);
  });
});

describe("findByUserId", () => {
  it("returns the Person linked to the user, found through the ByUser index", async () => {
    await expect(users.findByUserId(USER_ID)).resolves.toEqual({
      personId: teacher.personId,
      name: teacher.name,
      role: "teacher",
      email: teacher.email,
      userId: USER_ID,
    });

    const calls = mockDb.commandCalls(QueryCommand);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.args[0].input).toEqual({
      TableName: "test-table",
      IndexName: "ByUser",
      KeyConditionExpression: "user_id = :user_id",
      ExpressionAttributeValues: { ":user_id": { S: USER_ID } },
    });
  });

  it("returns the Person without an email when they have none", async () => {
    const item = personItem();
    delete item.email;
    mockDb.on(QueryCommand).resolves({ Items: [item] });

    await expect(users.findByUserId(USER_ID)).resolves.not.toHaveProperty("email");
  });

  it("returns undefined when no Person is linked to the user", async () => {
    mockDb.on(QueryCommand).resolves({ Items: [] });

    await expect(users.findByUserId(USER_ID)).resolves.toBeUndefined();
  });

  it("throws rather than pick one when two Persons are linked to the user", async () => {
    mockDb.on(QueryCommand).resolves({ Items: [personItem(), personItem()] });

    await expect(users.findByUserId(USER_ID)).rejects.toThrow(`2 Persons have user_id ${USER_ID}.`);
  });

  it.each([
    ["an unknown role", { role: { S: "superuser" } }],
    ["no role", { role: undefined }],
    ["no name", { name: undefined }],
  ])("throws for a Person item with %s", async (_name, change) => {
    const item = Object.fromEntries(
      Object.entries({ ...personItem(), ...change }).filter(([, value]) => value !== undefined),
    ) as Record<string, AttributeValue>;
    mockDb.on(QueryCommand).resolves({ Items: [item] });

    await expect(users.findByUserId(USER_ID)).rejects.toThrow(
      `The Person item PERSON#${teacher.personId} needs a person_id, a name and a role`,
    );
  });

  it("throws DatabaseUnavailableError, with the message, when DynamoDB fails", async () => {
    mockDb
      .on(QueryCommand)
      .rejects(new InternalServerError({ message: "DynamoDB is down.", $metadata: {} }));

    const err = await users.findByUserId(USER_ID).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(DatabaseUnavailableError);
    expect(err).toHaveProperty("message", "DynamoDB is down.");
  });

  it("throws a plain Error when the table doesn't exist, since retrying won't help", async () => {
    mockDb
      .on(QueryCommand)
      .rejects(new ResourceNotFoundException({ message: "Requested resource not found", $metadata: {} }));

    const err = await users.findByUserId(USER_ID).catch((e: unknown) => e);
    expect(err).not.toBeInstanceOf(DatabaseUnavailableError);
    expect(err).toHaveProperty("message", "Requested resource not found");
  });

  it("says DynamoDB Local isn't running when the connection is refused", async () => {
    const local = createUserService(client, {
      DYNAMODB_TABLE: "test-table",
      DYNAMODB_ENDPOINT: "http://localhost:8000",
    });
    mockDb.on(QueryCommand).rejects(Object.assign(new AggregateError([], ""), { code: "ECONNREFUSED" }));

    await expect(local.findByUserId(USER_ID)).rejects.toThrow(
      "Couldn't connect to DynamoDB at http://localhost:8000. Is DynamoDB Local running?",
    );
  });

  it("throws without querying when DYNAMODB_TABLE isn't set", async () => {
    await expect(createUserService(client, {}).findByUserId(USER_ID)).rejects.toThrow(
      "Set DYNAMODB_TABLE",
    );
    expect(mockDb.commandCalls(QueryCommand)).toHaveLength(0);
  });
});

describe("linkAccount", () => {
  const NEW_USER_ID = "2b1d4e6f-0a3c-4b5d-8e7f-9a0b1c2d3e4f";
  const account = { email: "Teacher.C@Example.com", name: "Teacher C" };
  const newPerson = {
    personId: NEW_USER_ID,
    name: "Teacher C",
    role: "teacher",
    email: "teacher.c@example.com",
    userId: NEW_USER_ID,
  };

  beforeEach(() => {
    mockDb.on(QueryCommand, { IndexName: "ByEmail" }).resolves({ Items: [] });
    mockDb.on(PutItemCommand).resolves({});
  });

  it("adds a new teacher whose ID is the user ID, keyed as in docs/data-model.md", async () => {
    await expect(users.linkAccount(NEW_USER_ID, account)).resolves.toEqual(newPerson);

    const calls = mockDb.commandCalls(PutItemCommand);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.args[0].input).toEqual({
      TableName: "test-table",
      Item: {
        pk: { S: `PERSON#${NEW_USER_ID}` },
        sk: { S: "PERSON" },
        gsi1pk: { S: "PEOPLE" },
        gsi1sk: { S: `teacher#Teacher C#${NEW_USER_ID}` },
        person_id: { S: NEW_USER_ID },
        name: { S: "Teacher C" },
        role: { S: "teacher" },
        email: { S: "teacher.c@example.com" },
        user_id: { S: NEW_USER_ID },
      },
      ConditionExpression: "attribute_not_exists(pk)",
    });
  });

  it("returns the Person another request just made, read consistently, instead of a second one", async () => {
    const existing = { ...newPerson, name: "Teacher C (first)" };
    mockDb
      .on(PutItemCommand)
      .rejects(new ConditionalCheckFailedException({ message: "The conditional request failed", $metadata: {} }));
    mockDb.on(GetItemCommand).resolves({
      Item: {
        pk: { S: `PERSON#${NEW_USER_ID}` },
        sk: { S: "PERSON" },
        person_id: { S: NEW_USER_ID },
        name: { S: existing.name },
        role: { S: "teacher" },
        email: { S: existing.email },
        user_id: { S: NEW_USER_ID },
      },
    });

    await expect(users.linkAccount(NEW_USER_ID, account)).resolves.toEqual(existing);
    expect(mockDb.commandCalls(GetItemCommand)[0]?.args[0].input).toEqual({
      TableName: "test-table",
      Key: { pk: { S: `PERSON#${NEW_USER_ID}` }, sk: { S: "PERSON" } },
      ConsistentRead: true,
    });
  });

  it.each([
    ["is missing", {}],
    ["belongs to another account", { Item: { ...personItem(), user_id: { S: "someone-else" } } }],
  ])("throws when the Person in the way %s", async (_name, getResult) => {
    mockDb
      .on(PutItemCommand)
      .rejects(new ConditionalCheckFailedException({ message: "The conditional request failed", $metadata: {} }));
    mockDb.on(GetItemCommand).resolves(getResult);

    await expect(users.linkAccount(NEW_USER_ID, account)).rejects.toThrow(
      `PERSON#${NEW_USER_ID} exists but isn't linked to user_id ${NEW_USER_ID}.`,
    );
  });

  describe("when a leader already added the email", () => {
    const added = (userId?: string): Record<string, AttributeValue> => ({
      pk: { S: "PERSON#added" },
      sk: { S: "PERSON" },
      person_id: { S: "added" },
      name: { S: "Teacher C (added)" },
      role: { S: "teacher" },
      email: { S: "teacher.c@example.com" },
      ...(userId && { user_id: { S: userId } }),
    });
    const conditionFailed = new ConditionalCheckFailedException({
      message: "The conditional request failed",
      $metadata: {},
    });

    it("links the account to that Person instead of making a new one", async () => {
      mockDb.on(QueryCommand, { IndexName: "ByEmail" }).resolves({ Items: [added()] });
      mockDb.on(UpdateItemCommand).resolves({ Attributes: added(NEW_USER_ID) });

      await expect(users.linkAccount(NEW_USER_ID, account)).resolves.toEqual({
        personId: "added",
        name: "Teacher C (added)",
        role: "teacher",
        email: "teacher.c@example.com",
        userId: NEW_USER_ID,
      });
      expect(mockDb.commandCalls(QueryCommand)[0]?.args[0].input).toMatchObject({
        IndexName: "ByEmail",
        ExpressionAttributeValues: { ":email": { S: "teacher.c@example.com" } },
      });
      expect(mockDb.commandCalls(UpdateItemCommand)[0]?.args[0].input).toEqual({
        TableName: "test-table",
        Key: { pk: { S: "PERSON#added" }, sk: { S: "PERSON" } },
        UpdateExpression: "SET user_id = :user_id",
        ConditionExpression: "attribute_exists(pk) AND attribute_not_exists(user_id)",
        ExpressionAttributeValues: { ":user_id": { S: NEW_USER_ID } },
        ReturnValues: "ALL_NEW",
      });
      expect(mockDb.commandCalls(PutItemCommand)).toHaveLength(0);
    });

    it("never relinks a Person that already has another account", async () => {
      mockDb.on(QueryCommand, { IndexName: "ByEmail" }).resolves({ Items: [added("someone-else")] });

      await expect(users.linkAccount(NEW_USER_ID, account)).resolves.toEqual(newPerson);
      expect(mockDb.commandCalls(UpdateItemCommand)).toHaveLength(0);
      expect(mockDb.commandCalls(PutItemCommand)).toHaveLength(1);
    });

    it("returns this account's own Person when ByEmail already shows it", async () => {
      mockDb.on(QueryCommand, { IndexName: "ByEmail" }).resolves({ Items: [added(NEW_USER_ID)] });

      await expect(users.linkAccount(NEW_USER_ID, account)).resolves.toMatchObject({
        personId: "added",
        userId: NEW_USER_ID,
      });
      expect(mockDb.commandCalls(UpdateItemCommand)).toHaveLength(0);
      expect(mockDb.commandCalls(PutItemCommand)).toHaveLength(0);
    });

    it("returns the linked Person when a request for the same account links it first", async () => {
      mockDb.on(QueryCommand, { IndexName: "ByEmail" }).resolves({ Items: [added()] });
      mockDb.on(UpdateItemCommand).rejects(conditionFailed);
      mockDb.on(GetItemCommand).resolves({ Item: added(NEW_USER_ID) });

      await expect(users.linkAccount(NEW_USER_ID, account)).resolves.toMatchObject({
        personId: "added",
        userId: NEW_USER_ID,
      });
      expect(mockDb.commandCalls(GetItemCommand)[0]?.args[0].input).toEqual({
        TableName: "test-table",
        Key: { pk: { S: "PERSON#added" }, sk: { S: "PERSON" } },
        ConsistentRead: true,
      });
      expect(mockDb.commandCalls(PutItemCommand)).toHaveLength(0);
    });

    it("makes a new teacher when another account links the Person first", async () => {
      mockDb.on(QueryCommand, { IndexName: "ByEmail" }).resolves({ Items: [added()] });
      mockDb.on(UpdateItemCommand).rejects(conditionFailed);
      mockDb.on(GetItemCommand).resolves({ Item: added("someone-else") });

      await expect(users.linkAccount(NEW_USER_ID, account)).resolves.toEqual(newPerson);
    });

    it("links the unlinked Person when ByEmail also has one with another account", async () => {
      const other = { ...added("someone-else"), pk: { S: "PERSON#other" }, person_id: { S: "other" } };
      mockDb.on(QueryCommand, { IndexName: "ByEmail" }).resolves({ Items: [other, added()] });
      mockDb.on(UpdateItemCommand).resolves({ Attributes: added(NEW_USER_ID) });

      await expect(users.linkAccount(NEW_USER_ID, account)).resolves.toMatchObject({ personId: "added" });
      expect(mockDb.commandCalls(UpdateItemCommand)[0]?.args[0].input.Key).toEqual({
        pk: { S: "PERSON#added" },
        sk: { S: "PERSON" },
      });
    });

    it("throws DatabaseUnavailableError when the ByEmail query fails", async () => {
      mockDb
        .on(QueryCommand, { IndexName: "ByEmail" })
        .rejects(new InternalServerError({ message: "DynamoDB is down.", $metadata: {} }));

      await expect(users.linkAccount(NEW_USER_ID, account)).rejects.toBeInstanceOf(DatabaseUnavailableError);
      expect(mockDb.commandCalls(PutItemCommand)).toHaveLength(0);
    });

    it("throws DatabaseUnavailableError when reading the Person after a failed link fails", async () => {
      mockDb.on(QueryCommand, { IndexName: "ByEmail" }).resolves({ Items: [added()] });
      mockDb.on(UpdateItemCommand).rejects(conditionFailed);
      mockDb.on(GetItemCommand).rejects(new InternalServerError({ message: "DynamoDB is down.", $metadata: {} }));

      await expect(users.linkAccount(NEW_USER_ID, account)).rejects.toBeInstanceOf(DatabaseUnavailableError);
      expect(mockDb.commandCalls(PutItemCommand)).toHaveLength(0);
    });

    it("throws DatabaseUnavailableError when the update fails", async () => {
      mockDb.on(QueryCommand, { IndexName: "ByEmail" }).resolves({ Items: [added()] });
      mockDb
        .on(UpdateItemCommand)
        .rejects(new InternalServerError({ message: "DynamoDB is down.", $metadata: {} }));

      await expect(users.linkAccount(NEW_USER_ID, account)).rejects.toBeInstanceOf(DatabaseUnavailableError);
      expect(mockDb.commandCalls(PutItemCommand)).toHaveLength(0);
    });
  });

  it("throws DatabaseUnavailableError when DynamoDB fails", async () => {
    mockDb
      .on(PutItemCommand)
      .rejects(new InternalServerError({ message: "DynamoDB is down.", $metadata: {} }));

    const err = await users.linkAccount(NEW_USER_ID, account).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(DatabaseUnavailableError);
    expect(mockDb.commandCalls(GetItemCommand)).toHaveLength(0);
  });
});

describe("listLeaders", () => {
  const leaderItem = (personId: string, name: string, email?: string): Record<string, AttributeValue> => ({
    pk: { S: `PERSON#${personId}` },
    sk: { S: "PERSON" },
    gsi1pk: { S: "PEOPLE" },
    gsi1sk: { S: `leader#${name}#${personId}` },
    person_id: { S: personId },
    name: { S: name },
    role: { S: "leader" },
    ...(email && { email: { S: email } }),
  });

  it("returns every leader, from GSI1's leader# sort keys", async () => {
    mockDb.on(QueryCommand).resolves({
      Items: [leaderItem("p1", "Leader One", "one@example.com"), leaderItem("p2", "Leader Two")],
    });

    await expect(users.listLeaders()).resolves.toEqual([
      { personId: "p1", name: "Leader One", role: "leader", email: "one@example.com" },
      { personId: "p2", name: "Leader Two", role: "leader" },
    ]);
    expect(mockDb.commandCalls(QueryCommand)[0]?.args[0].input).toEqual({
      TableName: "test-table",
      IndexName: "GSI1",
      KeyConditionExpression: "gsi1pk = :pk AND begins_with(gsi1sk, :role)",
      ExpressionAttributeValues: { ":pk": { S: "PEOPLE" }, ":role": { S: "leader#" } },
    });
  });

  it("reads every page", async () => {
    mockDb
      .on(QueryCommand)
      .resolvesOnce({
        Items: [leaderItem("p1", "Leader One", "one@example.com")],
        LastEvaluatedKey: { pk: { S: "PERSON#p1" } },
      })
      .resolvesOnce({ Items: [leaderItem("p2", "Leader Two", "two@example.com")] });

    const leaders = await users.listLeaders();

    expect(leaders.map((leader) => leader.personId)).toEqual(["p1", "p2"]);
    expect(mockDb.commandCalls(QueryCommand)[1]?.args[0].input.ExclusiveStartKey).toEqual({
      pk: { S: "PERSON#p1" },
    });
  });

  it("returns an empty list when the ward has no leaders", async () => {
    mockDb.on(QueryCommand).resolves({ Items: [] });

    await expect(users.listLeaders()).resolves.toEqual([]);
  });

  it("throws DatabaseUnavailableError when DynamoDB fails", async () => {
    mockDb
      .on(QueryCommand)
      .rejects(new InternalServerError({ message: "DynamoDB is down.", $metadata: {} }));

    await expect(users.listLeaders()).rejects.toBeInstanceOf(DatabaseUnavailableError);
  });
});

describe("listPeople", () => {
  const item = (personId: string, name: string, role: string): Record<string, AttributeValue> => ({
    pk: { S: `PERSON#${personId}` },
    sk: { S: "PERSON" },
    gsi1pk: { S: "PEOPLE" },
    gsi1sk: { S: `${role}#${name}#${personId}` },
    person_id: { S: personId },
    name: { S: name },
    role: { S: role },
  });

  it("returns everyone in GSI1's PEOPLE partition, sorted by name rather than role", async () => {
    // In GSI1's order: by role, then name.
    mockDb.on(QueryCommand).resolves({
      Items: [item("p1", "Zed Leader", "leader"), item("p2", "Teacher 10", "teacher"), item("p3", "teacher 9", "teacher")],
    });

    const people = await users.listPeople();

    expect(people.map((person) => person.name)).toEqual(["teacher 9", "Teacher 10", "Zed Leader"]);
    expect(people[2]).toEqual({ personId: "p1", name: "Zed Leader", role: "leader" });
    expect(mockDb.commandCalls(QueryCommand)[0]?.args[0].input).toEqual({
      TableName: "test-table",
      IndexName: "GSI1",
      KeyConditionExpression: "gsi1pk = :pk",
      ExpressionAttributeValues: { ":pk": { S: "PEOPLE" } },
    });
  });

  it("reads every page", async () => {
    mockDb
      .on(QueryCommand)
      .resolvesOnce({ Items: [item("p1", "Leader One", "leader")], LastEvaluatedKey: { pk: { S: "PERSON#p1" } } })
      .resolvesOnce({ Items: [item("p2", "Admin One", "admin")] });

    const people = await users.listPeople();

    expect(people.map((person) => person.personId)).toEqual(["p2", "p1"]);
    expect(mockDb.commandCalls(QueryCommand)).toHaveLength(2);
  });

  it("returns an empty list when there's nobody", async () => {
    mockDb.on(QueryCommand).resolves({ Items: [] });

    await expect(users.listPeople()).resolves.toEqual([]);
  });

  it("throws DatabaseUnavailableError when DynamoDB fails", async () => {
    mockDb
      .on(QueryCommand)
      .rejects(new InternalServerError({ message: "DynamoDB is down.", $metadata: {} }));

    await expect(users.listPeople()).rejects.toBeInstanceOf(DatabaseUnavailableError);
  });
});
