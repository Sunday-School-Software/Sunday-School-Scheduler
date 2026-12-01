import { afterEach, beforeAll, beforeEach, describe, expect, it, jest } from "@jest/globals";
import { CognitoIdentityProviderClient } from "@aws-sdk/client-cognito-identity-provider";
import {
  ConditionalCheckFailedException,
  DynamoDBClient,
  GetItemCommand,
  InternalServerError,
  PutItemCommand,
  QueryCommand,
  ResourceNotFoundException,
  TransactionCanceledException,
  TransactWriteItemsCommand,
  UpdateItemCommand,
  type AttributeValue,
  type GetItemCommandInput,
  type UpdateItemCommandInput,
} from "@aws-sdk/client-dynamodb";
import { MessageRejected, SendEmailCommand, SESv2Client, type SendEmailCommandInput } from "@aws-sdk/client-sesv2";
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
const mockSes = mockClient(SESv2Client);
const key = createSigningKey();
const env = {
  DYNAMODB_TABLE: "test-table",
  EMAIL_FROM: "no-reply@scheduler.example.org",
  APP_URL: "https://scheduler.example.org",
};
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
  mockSes.reset();
  mockSes.on(SendEmailCommand).resolves({ MessageId: "message-1" });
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

// Gospel Doctrine on Jan 10, 2027, as the table stores it, needing
// `numTeachers` and with Teacher A assigned.
const classWithTeacherA = (numTeachers: number): Record<string, AttributeValue>[] => [
  {
    pk: { S: "CLASS#c1" },
    sk: { S: "CLASS" },
    class_id: { S: "c1" },
    name: { S: "Gospel Doctrine" },
    date: { S: "2027-01-10" },
    num_teachers: { N: String(numTeachers) },
  },
  {
    pk: { S: "CLASS#c1" },
    sk: { S: "ASSIGN#p1" },
    class_id: { S: "c1" },
    person_id: { S: "p1" },
    person_name: { S: "Teacher A" },
    status: { S: "confirmed" },
  },
];

// A teacher's Person, as the User Service stores it.
const personItem = (personId: string, name: string, email?: string): Record<string, AttributeValue> => ({
  pk: { S: `PERSON#${personId}` },
  sk: { S: "PERSON" },
  person_id: { S: personId },
  name: { S: name },
  role: { S: "teacher" },
  ...(email && { email: { S: email } }),
});
const personA = personItem("p1", "Teacher A", "teacher.a@example.com");
const personB = personItem("p2", "Teacher B", "teacher.b@example.com");

// The Persons in the table for the current test, keyed by pk.
let people = new Map<string, Record<string, AttributeValue>>();
const setPeople = (...items: Record<string, AttributeValue>[]) => {
  people = new Map(items.map((item) => [item.pk!.S!, item]));
};
// Like DynamoDB, answer a GetItem with the Person it asks for, if there is one.
const getPeople = () =>
  mockDb.on(GetItemCommand).callsFake((input: GetItemCommandInput) => {
    const item = people.get(input.Key?.pk?.S ?? "");
    return item ? { Item: item } : {};
  });

const transactions = () => mockDb.commandCalls(TransactWriteItemsCommand);
const emails = () => mockSes.commandCalls(SendEmailCommand).map((call): SendEmailCommandInput => call.args[0].input);

const classQuery = { KeyConditionExpression: "pk = :pk" };

describe("POST /api/classes/:classId/assignments", () => {
  const assign = (body: unknown, classId = "c1") =>
    request(app)
      .post(`/api/classes/${classId}/assignments`)
      .set("Authorization", `Bearer ${token}`)
      .send(body as object);

  beforeEach(() => {
    mockDb.on(QueryCommand, classQuery).resolves({ Items: classWithTeacherA(2) });
    setPeople(personA, personB);
    getPeople();
    mockDb.on(TransactWriteItemsCommand).resolves({});
  });

  it("assigns the person as pending and returns the assignment with 201", async () => {
    const res = await assign({ personId: "p2" });

    expect(res.status).toBe(201);
    expect(res.body).toEqual({
      assignment: {
        classId: "c1",
        className: "Gospel Doctrine",
        date: "2027-01-10",
        personId: "p2",
        personName: "Teacher B",
        status: "pending",
      },
    });
    expect(transactions()).toHaveLength(1);
  });

  it("lets an admin assign a teacher", async () => {
    mockDb.on(QueryCommand, { IndexName: "ByUser" }).resolves({ Items: [callerItem("admin")] });

    expect((await assign({ personId: "p2" })).status).toBe(201);
  });

  it("returns 403 to a teacher without reading or writing the class", async () => {
    mockDb.on(QueryCommand, { IndexName: "ByUser" }).resolves({ Items: [callerItem("teacher")] });

    const res = await assign({ personId: "p2" });

    expect(res.status).toBe(403);
    expect(res.body).toEqual({ error: "Only leaders can do that." });
    expect(mockDb.commandCalls(QueryCommand, classQuery)).toHaveLength(0);
    expect(transactions()).toHaveLength(0);
  });

  it.each([
    ["no body", undefined],
    ["no personId", {}],
    ["an empty personId", { personId: "" }],
    ["a personId that isn't a string", { personId: 2 }],
  ])("returns 400 for %s, without writing", async (_name, body) => {
    const res = await assign(body);

    expect(res.status).toBe(400);
    expect(res.body).toEqual({ error: "Choose a person to assign." });
    expect(transactions()).toHaveLength(0);
  });

  it("returns 404 when the class doesn't exist", async () => {
    mockDb.on(QueryCommand, classQuery).resolves({ Items: [] });

    const res = await assign({ personId: "p2" });

    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: "That class doesn't exist." });
    expect(transactions()).toHaveLength(0);
  });

  it("returns 404 when the person doesn't exist", async () => {
    mockDb.on(GetItemCommand).resolves({});

    const res = await assign({ personId: "p2" });

    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: "That person doesn't exist." });
    expect(transactions()).toHaveLength(0);
  });

  it("returns 409 when the class already has all its teachers", async () => {
    mockDb.on(QueryCommand, classQuery).resolves({ Items: classWithTeacherA(1) });

    const res = await assign({ personId: "p2" });

    expect(res.status).toBe(409);
    expect(res.body).toEqual({
      error: "That class already has all the teachers it needs. Replace one of them instead.",
    });
    expect(transactions()).toHaveLength(0);
  });

  it("returns 409 when the person is already assigned to the class", async () => {
    mockDb.on(GetItemCommand).resolves({ Item: { ...personB, name: { S: "Teacher A" } } });

    const res = await assign({ personId: "p1" });

    expect(res.status).toBe(409);
    expect(res.body).toEqual({ error: "Teacher A is already assigned to that class." });
    expect(transactions()).toHaveLength(0);
    expect(logged()).toEqual([]);
  });

  it("returns 409 when someone assigned the person between the read and the write", async () => {
    mockDb.on(TransactWriteItemsCommand).rejects(
      new TransactionCanceledException({
        message: "Transaction cancelled",
        $metadata: {},
        CancellationReasons: [{ Code: "None" }, { Code: "None" }, { Code: "ConditionalCheckFailed" }],
      }),
    );

    const res = await assign({ personId: "p2" });

    expect(res.status).toBe(409);
    expect(res.body).toEqual({ error: "Teacher B is already assigned to that class." });
  });

  it("returns 503 and logs the reason when DynamoDB is down", async () => {
    mockDb
      .on(TransactWriteItemsCommand)
      .rejects(new InternalServerError({ message: "DynamoDB is down.", $metadata: {} }));

    const res = await assign({ personId: "p2" });

    expect(res.status).toBe(503);
    expect(res.body).toEqual(somethingWentWrong);
    expect(logged()).toEqual(["Assigning a teacher failed: DynamoDB is down."]);
  });

  it("returns a generic 500 for a DynamoDB error that retrying won't fix", async () => {
    mockDb
      .on(QueryCommand, classQuery)
      .rejects(new ResourceNotFoundException({ message: "Requested resource not found", $metadata: {} }));

    const res = await assign({ personId: "p2" });

    expect(res.status).toBe(500);
    expect(res.body).toEqual(somethingWentWrong);
    expect(logged()).toEqual(["Assigning a teacher failed: Requested resource not found"]);
  });

  describe("emailing the new teacher", () => {
    it("emails the teacher once the assignment is saved, with a link to the app", async () => {
      const res = await assign({ personId: "p2" });

      expect(res.status).toBe(201);
      expect(emails()).toEqual([
        {
          FromEmailAddress: "Sunday School Scheduler <no-reply@scheduler.example.org>",
          Destination: { ToAddresses: ["teacher.b@example.com"] },
          Content: {
            Simple: {
              Subject: { Data: "You've been asked to teach Gospel Doctrine on Jan 10", Charset: "UTF-8" },
              Body: {
                Text: {
                  Data:
                    "Hi Teacher B,\n\nYou've been asked to teach Gospel Doctrine on Jan 10. " +
                    "Sign in to confirm or ask for a substitute.\n\n" +
                    "Open Sunday School Scheduler: https://scheduler.example.org\n",
                  Charset: "UTF-8",
                },
              },
            },
          },
        },
      ]);
      expect(logged()).toEqual([]);
    });

    it("skips a teacher without an email, without logging a failure", async () => {
      setPeople(personA, personItem("p2", "Teacher B"));

      const res = await assign({ personId: "p2" });

      expect(res.status).toBe(201);
      expect(transactions()).toHaveLength(1);
      expect(emails()).toHaveLength(0);
      expect(logged()).toEqual([]);
    });

    it("still saves and returns 201 when SES fails, and logs it without the address", async () => {
      mockSes.on(SendEmailCommand).rejects(
        new MessageRejected({ message: "Email address is not verified: teacher.b@example.com", $metadata: {} }),
      );

      const res = await assign({ personId: "p2" });

      expect(res.status).toBe(201);
      expect((res.body as { assignment: { personId: string } }).assignment.personId).toBe("p2");
      expect(transactions()).toHaveLength(1);
      expect(logged()).toEqual(["Emailing the new teacher failed: SES couldn't send the email (MessageRejected)."]);
    });

    it("still returns 201 when the teacher can't be read after the save", async () => {
      // The Class Service's read of the Person works, and the User Service's,
      // after the transaction, fails.
      mockDb
        .on(GetItemCommand)
        .resolvesOnce({ Item: personB })
        .rejects(new InternalServerError({ message: "DynamoDB is down.", $metadata: {} }));

      const res = await assign({ personId: "p2" });

      expect(res.status).toBe(201);
      expect(transactions()).toHaveLength(1);
      expect(emails()).toHaveLength(0);
      expect(logged()).toEqual(["Emailing the new teacher failed: DynamoDB is down."]);
    });

    it("emails nobody when the assignment is refused", async () => {
      mockDb.on(QueryCommand, classQuery).resolves({ Items: classWithTeacherA(1) });

      expect((await assign({ personId: "p2" })).status).toBe(409);
      expect(emails()).toHaveLength(0);
    });

    it("emails nobody when a teacher tries to assign", async () => {
      mockDb.on(QueryCommand, { IndexName: "ByUser" }).resolves({ Items: [callerItem("teacher")] });

      expect((await assign({ personId: "p2" })).status).toBe(403);
      expect(emails()).toHaveLength(0);
    });

    it("keeps the class's name on one line in the subject", async () => {
      const [classItem, teacherA] = classWithTeacherA(2);
      mockDb.on(QueryCommand, classQuery).resolves({
        Items: [{ ...classItem, name: { S: "Gospel\r\nBcc: someone  Doctrine" } }, teacherA!],
      });

      await assign({ personId: "p2" });

      expect(emails()[0]?.Content?.Simple?.Subject?.Data).toBe(
        "You've been asked to teach Gospel Bcc: someone Doctrine on Jan 10",
      );
    });
  });
});

describe("PUT /api/classes/:classId/assignments/:personId", () => {
  const reassign = (body: unknown, from = "p1") =>
    request(app)
      .put(`/api/classes/c1/assignments/${from}`)
      .set("Authorization", `Bearer ${token}`)
      .send(body as object);

  beforeEach(() => {
    mockDb.on(QueryCommand, classQuery).resolves({ Items: classWithTeacherA(1) });
    setPeople(personA, personB);
    getPeople();
    mockDb.on(TransactWriteItemsCommand).resolves({});
  });

  it("replaces the teacher, even on a full class, and returns the new pending assignment", async () => {
    const res = await reassign({ personId: "p2" });

    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      assignment: {
        classId: "c1",
        className: "Gospel Doctrine",
        date: "2027-01-10",
        personId: "p2",
        personName: "Teacher B",
        status: "pending",
      },
    });
    const writes = transactions()[0]?.args[0].input.TransactItems;
    expect(writes?.[0]?.Delete?.Key).toEqual({ pk: { S: "CLASS#c1" }, sk: { S: "ASSIGN#p1" } });
    expect(writes?.[2]?.Put?.Item?.sk).toEqual({ S: "ASSIGN#p2" });
  });

  it("returns 403 to a teacher without writing anything", async () => {
    mockDb.on(QueryCommand, { IndexName: "ByUser" }).resolves({ Items: [callerItem("teacher")] });

    const res = await reassign({ personId: "p2" });

    expect(res.status).toBe(403);
    expect(res.body).toEqual({ error: "Only leaders can do that." });
    expect(transactions()).toHaveLength(0);
  });

  it("returns 400 when the body names nobody", async () => {
    const res = await reassign({});

    expect(res.status).toBe(400);
    expect(res.body).toEqual({ error: "Choose a person to assign." });
    expect(transactions()).toHaveLength(0);
  });

  it("returns 404 when the teacher being replaced isn't assigned to the class", async () => {
    const res = await reassign({ personId: "p2" }, "p9");

    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: "That person isn't assigned to that class." });
    expect(transactions()).toHaveLength(0);
  });

  it("returns 404 when the class doesn't exist", async () => {
    mockDb.on(QueryCommand, classQuery).resolves({ Items: [] });

    const res = await reassign({ personId: "p2" });

    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: "That class doesn't exist." });
  });

  it("returns 404 when the new teacher doesn't exist", async () => {
    mockDb.on(GetItemCommand).resolves({});

    const res = await reassign({ personId: "p2" });

    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: "That person doesn't exist." });
    expect(transactions()).toHaveLength(0);
  });

  it("returns 409 when the new teacher is already assigned to the class", async () => {
    const res = await reassign({ personId: "p1" });

    expect(res.status).toBe(409);
    expect(res.body).toEqual({ error: "Teacher A is already assigned to that class." });
    expect(transactions()).toHaveLength(0);
  });

  it("returns 503 and logs the reason when DynamoDB is down", async () => {
    mockDb
      .on(TransactWriteItemsCommand)
      .rejects(new InternalServerError({ message: "DynamoDB is down.", $metadata: {} }));

    const res = await reassign({ personId: "p2" });

    expect(res.status).toBe(503);
    expect(res.body).toEqual(somethingWentWrong);
    expect(logged()).toEqual(["Reassigning a teacher failed: DynamoDB is down."]);
  });

  describe("emailing the teachers", () => {
    const sentTo = (address: string) => emails().find((sent) => sent.Destination?.ToAddresses?.[0] === address);

    it("emails the new teacher and the replaced one once the change is saved", async () => {
      const res = await reassign({ personId: "p2" });

      expect(res.status).toBe(200);
      expect(emails()).toHaveLength(2);
      expect(sentTo("teacher.b@example.com")?.Content?.Simple?.Subject?.Data).toBe(
        "You've been asked to teach Gospel Doctrine on Jan 10",
      );
      expect(sentTo("teacher.a@example.com")?.Content?.Simple).toEqual({
        Subject: { Data: "You're no longer teaching Gospel Doctrine on Jan 10", Charset: "UTF-8" },
        Body: {
          Text: {
            Data:
              "Hi Teacher A,\n\nYou've been taken off Gospel Doctrine on Jan 10, so you don't need to teach it.\n\n" +
              "Open Sunday School Scheduler: https://scheduler.example.org\n",
            Charset: "UTF-8",
          },
        },
      });
      expect(logged()).toEqual([]);
    });

    it("skips whichever teacher has no email and still emails the other", async () => {
      setPeople(personItem("p1", "Teacher A"), personB);

      const res = await reassign({ personId: "p2" });

      expect(res.status).toBe(200);
      expect(emails().map((sent) => sent.Destination?.ToAddresses)).toEqual([["teacher.b@example.com"]]);
      expect(logged()).toEqual([]);
    });

    it("still saves, returns 200 and emails the new teacher when SES fails for the replaced one", async () => {
      mockSes
        .on(SendEmailCommand, { Destination: { ToAddresses: ["teacher.a@example.com"] } })
        .rejects(new MessageRejected({ message: "Email address is not verified", $metadata: {} }));

      const res = await reassign({ personId: "p2" });

      expect(res.status).toBe(200);
      expect(transactions()).toHaveLength(1);
      expect(emails()).toHaveLength(2);
      expect(logged()).toEqual([
        "Emailing the replaced teacher failed: SES couldn't send the email (MessageRejected).",
      ]);
    });

    it("still returns 200 when SES fails for both", async () => {
      mockSes.on(SendEmailCommand).rejects(new MessageRejected({ message: "Rejected", $metadata: {} }));

      const res = await reassign({ personId: "p2" });

      expect(res.status).toBe(200);
      expect(logged().sort()).toEqual([
        "Emailing the new teacher failed: SES couldn't send the email (MessageRejected).",
        "Emailing the replaced teacher failed: SES couldn't send the email (MessageRejected).",
      ]);
    });

    it("emails nobody when the change is refused", async () => {
      expect((await reassign({ personId: "p1" })).status).toBe(409);
      expect(emails()).toHaveLength(0);
    });

    it("emails nobody when the write fails", async () => {
      mockDb
        .on(TransactWriteItemsCommand)
        .rejects(new InternalServerError({ message: "DynamoDB is down.", $metadata: {} }));

      expect((await reassign({ personId: "p2" })).status).toBe(503);
      expect(emails()).toHaveLength(0);
    });
  });
});

describe("PUT /api/classes/:classId/assignments/:personId with a status", () => {
  const record = (body: unknown, personId = "p1") =>
    request(app)
      .put(`/api/classes/c1/assignments/${personId}`)
      .set("Authorization", `Bearer ${token}`)
      .send(body as object);
  const updates = () => mockDb.commandCalls(UpdateItemCommand);

  // The assignment as the table saves it with the new status.
  const savedWith = (status: string): Record<string, AttributeValue> => ({
    pk: { S: "CLASS#c1" },
    sk: { S: "ASSIGN#p1" },
    class_id: { S: "c1" },
    class_name: { S: "Gospel Doctrine" },
    date: { S: "2027-01-10" },
    person_id: { S: "p1" },
    person_name: { S: "Teacher A" },
    status: { S: status },
  });

  beforeEach(() => {
    mockDb.on(UpdateItemCommand).callsFake((input: UpdateItemCommandInput) => ({
      Attributes: savedWith(input.ExpressionAttributeValues?.[":status"]?.S ?? ""),
    }));
  });

  it.each(["confirmed", "substitute requested"])("records %s for the teacher in the path", async (status) => {
    const res = await record({ status });

    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      assignment: { classId: "c1", className: "Gospel Doctrine", date: "2027-01-10", status },
    });
    expect(updates()).toHaveLength(1);
    expect(updates()[0]?.args[0].input.Key).toEqual({ pk: { S: "CLASS#c1" }, sk: { S: "ASSIGN#p1" } });
    expect(updates()[0]?.args[0].input.ConditionExpression).toBe("attribute_exists(pk)");
  });

  it("takes the person from the path, not from the caller", async () => {
    await record({ status: "confirmed" }, "p9");

    expect(updates()[0]?.args[0].input.Key?.sk).toEqual({ S: "ASSIGN#p9" });
  });

  it("ignores letter case and spaces around the status", async () => {
    const res = await record({ status: "  Substitute Requested " });

    expect(res.status).toBe(200);
    expect(updates()[0]?.args[0].input.ExpressionAttributeValues?.[":status"]).toEqual({
      S: "substitute requested",
    });
  });

  it("lets an admin record a response", async () => {
    mockDb.on(QueryCommand, { IndexName: "ByUser" }).resolves({ Items: [callerItem("admin")] });

    expect((await record({ status: "confirmed" })).status).toBe(200);
  });

  it("returns 403 to a teacher without writing anything", async () => {
    mockDb.on(QueryCommand, { IndexName: "ByUser" }).resolves({ Items: [callerItem("teacher")] });

    const res = await record({ status: "confirmed" });

    expect(res.status).toBe(403);
    expect(res.body).toEqual({ error: "Only leaders can do that." });
    expect(updates()).toHaveLength(0);
  });

  it.each([
    ["pending", { status: "pending" }],
    ["something else", { status: "maybe" }],
    ["a blank status", { status: "" }],
    ["a status that isn't text", { status: 1 }],
    ["a null status", { status: null }],
  ])("returns 400 for %s, without writing", async (_name, body) => {
    const res = await record(body);

    expect(res.status).toBe(400);
    expect(res.body).toEqual({ error: 'Status must be "confirmed" or "substitute requested".' });
    expect(updates()).toHaveLength(0);
  });

  it("returns 400 when the body has both a status and a person, without writing", async () => {
    const res = await record({ status: "confirmed", personId: "p2" });

    expect(res.status).toBe(400);
    expect(res.body).toEqual({ error: "Send a status or a person to assign, not both." });
    expect(updates()).toHaveLength(0);
    expect(transactions()).toHaveLength(0);
  });

  it("returns 404, without creating one, when the person isn't assigned to the class", async () => {
    mockDb
      .on(UpdateItemCommand)
      .rejects(new ConditionalCheckFailedException({ message: "The conditional request failed", $metadata: {} }));

    const res = await record({ status: "confirmed" }, "p9");

    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: "That person isn't assigned to that class." });
    expect(logged()).toEqual([]);
  });

  it("emails nobody", async () => {
    expect((await record({ status: "confirmed" })).status).toBe(200);
    expect(emails()).toHaveLength(0);
  });

  it("returns 503 and logs the reason when DynamoDB is down", async () => {
    mockDb.on(UpdateItemCommand).rejects(new InternalServerError({ message: "DynamoDB is down.", $metadata: {} }));

    const res = await record({ status: "confirmed" });

    expect(res.status).toBe(503);
    expect(res.body).toEqual(somethingWentWrong);
    expect(logged()).toEqual(["Recording a response failed: DynamoDB is down."]);
  });

  it("returns a generic 500 for a DynamoDB error that retrying won't fix", async () => {
    mockDb.on(UpdateItemCommand).rejects(new ResourceNotFoundException({ message: "No table", $metadata: {} }));

    const res = await record({ status: "confirmed" });

    expect(res.status).toBe(500);
    expect(res.body).toEqual(somethingWentWrong);
  });
});
