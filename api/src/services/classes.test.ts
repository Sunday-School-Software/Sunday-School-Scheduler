import { beforeEach, describe, expect, it } from "@jest/globals";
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
} from "@aws-sdk/client-dynamodb";
import { mockClient } from "aws-sdk-client-mock";
import { DatabaseUnavailableError } from "../db/client.js";
import { SEED_TEACHERS, seedItems } from "../db/seed.js";
import {
  AssignmentError,
  coverageOf,
  createClassService,
  DuplicateClassError,
  isResponseStatus,
  sameClassName,
  type Status,
} from "./classes.js";

const mockDb = mockClient(DynamoDBClient);
const client = new DynamoDBClient({ region: "local" });
const classes = createClassService(client, { DYNAMODB_TABLE: "test-table" });

const teacher = SEED_TEACHERS[0]!;
const sundays = ["2026-11-22", "2026-11-29"];
const window = { from: "2026-11-16", to: "2026-12-14" };

// The assignment items the seed script writes, so these tests read what it stores.
const assignmentItems = (): Record<string, AttributeValue>[] =>
  seedItems([teacher], new Map([[teacher.personId, "sub-1"]]), sundays, new Date()).filter(
    (item) => item.sk?.S?.startsWith("ASSIGN#"),
  );

const expected = sundays.map((date, i) => ({
  classId: teacher.classIds[i],
  className: teacher.className,
  date,
  status: "pending",
}));

beforeEach(() => {
  mockDb.reset();
  mockDb.on(QueryCommand).resolves({ Items: assignmentItems() });
});

describe("listAssignments", () => {
  it("returns the person's assignments, found through GSI1 within the window", async () => {
    await expect(classes.listAssignments(teacher.personId, window)).resolves.toEqual(expected);

    const calls = mockDb.commandCalls(QueryCommand);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.args[0].input).toEqual({
      TableName: "test-table",
      IndexName: "GSI1",
      KeyConditionExpression: "gsi1pk = :pk AND gsi1sk BETWEEN :from AND :to",
      ExpressionAttributeValues: {
        ":pk": { S: `PERSON#${teacher.personId}` },
        ":from": { S: "2026-11-16" },
        ":to": { S: "2026-12-14~" },
      },
      ScanIndexForward: true,
    });
  });

  it("returns an empty list when the person has no assignments", async () => {
    mockDb.on(QueryCommand).resolves({ Items: [] });

    await expect(classes.listAssignments(teacher.personId, window)).resolves.toEqual([]);
  });

  it("reads every page of results", async () => {
    const [first, second] = assignmentItems() as [Record<string, AttributeValue>, Record<string, AttributeValue>];
    mockDb
      .on(QueryCommand)
      .resolvesOnce({ Items: [first], LastEvaluatedKey: { pk: first.pk!, sk: first.sk! } })
      .resolves({ Items: [second] });

    await expect(classes.listAssignments(teacher.personId, window)).resolves.toEqual(expected);

    const calls = mockDb.commandCalls(QueryCommand);
    expect(calls).toHaveLength(2);
    expect(calls[1]?.args[0].input.ExclusiveStartKey).toEqual({ pk: first.pk, sk: first.sk });
  });

  it.each([
    ["an unknown status", { status: { S: "maybe" } }],
    ["no class_name", { class_name: undefined }],
    ["no date", { date: undefined }],
  ])("throws for an assignment item with %s", async (_name, change) => {
    const item = Object.fromEntries(
      Object.entries({ ...assignmentItems()[0], ...change }).filter(([, value]) => value !== undefined),
    ) as Record<string, AttributeValue>;
    mockDb.on(QueryCommand).resolves({ Items: [item] });

    await expect(classes.listAssignments(teacher.personId, window)).rejects.toThrow(
      `The assignment item CLASS#${teacher.classIds[0]} ASSIGN#${teacher.personId} needs a class_id`,
    );
  });

  it("throws DatabaseUnavailableError when DynamoDB fails", async () => {
    mockDb
      .on(QueryCommand)
      .rejects(new InternalServerError({ message: "DynamoDB is down.", $metadata: {} }));

    const err = await classes.listAssignments(teacher.personId, window).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(DatabaseUnavailableError);
    expect(err).toHaveProperty("message", "DynamoDB is down.");
  });

  it("throws DatabaseUnavailableError when DynamoDB Local isn't running", async () => {
    const local = createClassService(client, {
      DYNAMODB_TABLE: "test-table",
      DYNAMODB_ENDPOINT: "http://localhost:8000",
    });
    mockDb.on(QueryCommand).rejects(Object.assign(new AggregateError([], ""), { code: "ECONNREFUSED" }));

    const err = await local.listAssignments(teacher.personId, window).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(DatabaseUnavailableError);
    expect(err).toHaveProperty(
      "message",
      "Couldn't connect to DynamoDB at http://localhost:8000. Is DynamoDB Local running? See docs/setup.md.",
    );
  });

  it("throws a plain Error when the table doesn't exist, since retrying won't help", async () => {
    mockDb
      .on(QueryCommand)
      .rejects(new ResourceNotFoundException({ message: "Requested resource not found", $metadata: {} }));

    const err = await classes.listAssignments(teacher.personId, window).catch((e: unknown) => e);
    expect(err).not.toBeInstanceOf(DatabaseUnavailableError);
    expect(err).toHaveProperty("message", "Requested resource not found");
  });

  it("throws without querying when DYNAMODB_TABLE isn't set", async () => {
    await expect(createClassService(client, {}).listAssignments(teacher.personId, window)).rejects.toThrow(
      "Set DYNAMODB_TABLE",
    );
    expect(mockDb.commandCalls(QueryCommand)).toHaveLength(0);
  });
});

// Class and assignment items as docs/data-model.md stores them in GSI2.
const classItem = (classId: string, name: string, date: string, numTeachers = 1): Record<string, AttributeValue> => ({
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
  gsi2pk: { S: "SCHEDULE" },
  gsi2sk: { S: `${date}#${classId}#${personId}` },
  class_id: { S: classId },
  person_id: { S: personId },
  person_name: { S: personName },
  status: { S: status },
  class_name: { S: "(copied)" },
  date: { S: date },
});

describe("coverageOf", () => {
  it.each<[string, number, Status[], string]>([
    ["every slot filled and confirmed", 2, ["confirmed", "confirmed"], "covered"],
    ["more teachers than slots, all confirmed", 1, ["confirmed", "confirmed"], "covered"],
    ["every slot filled, one pending", 2, ["confirmed", "pending"], "tentative"],
    ["every slot filled, all pending", 1, ["pending"], "tentative"],
    ["no one assigned", 1, [], "uncovered"],
    ["an empty slot, even with the rest confirmed", 2, ["confirmed"], "uncovered"],
    ["a substitute requested", 1, ["substitute requested"], "uncovered"],
    ["a substitute requested alongside a pending teacher", 2, ["pending", "substitute requested"], "uncovered"],
    ["a substitute requested in an extra slot", 1, ["confirmed", "substitute requested"], "uncovered"],
  ])("is %s -> %s", (_name, numTeachers, statuses, coverage) => {
    expect(coverageOf(numTeachers, statuses)).toBe(coverage);
  });
});

describe("listSchedule", () => {
  it("asks GSI2 for every class and assignment within the window", async () => {
    mockDb.on(QueryCommand).resolves({ Items: [] });

    await expect(classes.listSchedule(window)).resolves.toEqual([]);

    const calls = mockDb.commandCalls(QueryCommand);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.args[0].input).toEqual({
      TableName: "test-table",
      IndexName: "GSI2",
      KeyConditionExpression: "gsi2pk = :pk AND gsi2sk BETWEEN :from AND :to",
      ExpressionAttributeValues: {
        ":pk": { S: "SCHEDULE" },
        ":from": { S: "2026-11-16" },
        ":to": { S: "2026-12-14~" },
      },
    });
  });

  it("puts each class with its teachers and their coverage, by date and then name", async () => {
    // In GSI2's order: by date, then class ID.
    mockDb.on(QueryCommand).resolves({
      Items: [
        classItem("c2", "Youth Sunday School", "2026-11-22", 2),
        assignItem("c2", "2026-11-22", "p3", "Teacher C", "pending"),
        assignItem("c2", "2026-11-22", "p1", "Teacher A", "confirmed"),
        classItem("c9", "Gospel Doctrine", "2026-11-22"),
        assignItem("c9", "2026-11-22", "p2", "Teacher B", "confirmed"),
        classItem("c1", "Gospel Doctrine", "2026-11-29"),
      ],
    });

    await expect(classes.listSchedule(window)).resolves.toEqual([
      {
        classId: "c9",
        name: "Gospel Doctrine",
        date: "2026-11-22",
        numTeachers: 1,
        coverage: "covered",
        teachers: [{ personId: "p2", personName: "Teacher B", status: "confirmed" }],
      },
      {
        classId: "c2",
        name: "Youth Sunday School",
        date: "2026-11-22",
        numTeachers: 2,
        coverage: "tentative",
        teachers: [
          { personId: "p1", personName: "Teacher A", status: "confirmed" },
          { personId: "p3", personName: "Teacher C", status: "pending" },
        ],
      },
      {
        classId: "c1",
        name: "Gospel Doctrine",
        date: "2026-11-29",
        numTeachers: 1,
        coverage: "uncovered",
        teachers: [],
      },
    ]);
  });

  it("reads every page of results, even when a class and its teachers are split across pages", async () => {
    mockDb
      .on(QueryCommand)
      .resolvesOnce({
        Items: [classItem("c1", "Gospel Doctrine", "2026-11-22")],
        LastEvaluatedKey: { pk: { S: "CLASS#c1" }, sk: { S: "CLASS" } },
      })
      .resolves({ Items: [assignItem("c1", "2026-11-22", "p1", "Teacher A", "substitute requested")] });

    const schedule = await classes.listSchedule(window);

    expect(mockDb.commandCalls(QueryCommand)).toHaveLength(2);
    expect(schedule).toEqual([
      expect.objectContaining({
        classId: "c1",
        coverage: "uncovered",
        teachers: [{ personId: "p1", personName: "Teacher A", status: "substitute requested" }],
      }),
    ]);
  });

  it("leaves out an assignment whose class isn't in the results", async () => {
    // GSI2 is eventually consistent, so a new class can lag behind its assignment.
    mockDb.on(QueryCommand).resolves({
      Items: [
        classItem("c1", "Gospel Doctrine", "2026-11-22"),
        assignItem("c1", "2026-11-22", "p1", "Teacher A", "confirmed"),
        assignItem("c2", "2026-11-22", "p2", "Teacher B", "confirmed"),
      ],
    });

    const schedule = await classes.listSchedule(window);

    expect(schedule.map((scheduled) => scheduled.classId)).toEqual(["c1"]);
    expect(schedule[0]?.teachers.map((teacher) => teacher.personId)).toEqual(["p1"]);
  });

  it.each([
    ["no name", { name: undefined }],
    ["no num_teachers", { num_teachers: undefined }],
    ["a num_teachers of 0", { num_teachers: { N: "0" } }],
    ["a num_teachers that isn't a whole number", { num_teachers: { N: "1.5" } }],
  ])("throws for a class item with %s", async (_name, change) => {
    const item = Object.fromEntries(
      Object.entries({ ...classItem("c1", "Gospel Doctrine", "2026-11-22"), ...change }).filter(
        ([, value]) => value !== undefined,
      ),
    ) as Record<string, AttributeValue>;
    mockDb.on(QueryCommand).resolves({ Items: [item] });

    await expect(classes.listSchedule(window)).rejects.toThrow("The class item CLASS#c1 needs a class_id");
  });

  it.each([
    ["an unknown status", { status: { S: "maybe" } }],
    ["no person_name", { person_name: undefined }],
  ])("throws for an assignment item with %s", async (_name, change) => {
    const item = Object.fromEntries(
      Object.entries({ ...assignItem("c1", "2026-11-22", "p1", "Teacher A", "pending"), ...change }).filter(
        ([, value]) => value !== undefined,
      ),
    ) as Record<string, AttributeValue>;
    mockDb.on(QueryCommand).resolves({ Items: [classItem("c1", "Gospel Doctrine", "2026-11-22"), item] });

    await expect(classes.listSchedule(window)).rejects.toThrow(
      "The assignment item CLASS#c1 ASSIGN#p1 needs a class_id, a person_id, a person_name",
    );
  });

  it("throws DatabaseUnavailableError when DynamoDB fails", async () => {
    mockDb
      .on(QueryCommand)
      .rejects(new InternalServerError({ message: "DynamoDB is down.", $metadata: {} }));

    const err = await classes.listSchedule(window).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(DatabaseUnavailableError);
    expect(err).toHaveProperty("message", "DynamoDB is down.");
  });

  it("throws a plain Error when the table doesn't exist, since retrying won't help", async () => {
    mockDb
      .on(QueryCommand)
      .rejects(new ResourceNotFoundException({ message: "Requested resource not found", $metadata: {} }));

    const err = await classes.listSchedule(window).catch((e: unknown) => e);
    expect(err).not.toBeInstanceOf(DatabaseUnavailableError);
    expect(err).toHaveProperty("message", "Requested resource not found");
  });

  it("throws without querying when DYNAMODB_TABLE isn't set", async () => {
    await expect(createClassService(client, {}).listSchedule(window)).rejects.toThrow("Set DYNAMODB_TABLE");
    expect(mockDb.commandCalls(QueryCommand)).toHaveLength(0);
  });
});

describe("isResponseStatus", () => {
  it.each(["confirmed", "substitute requested"])("accepts %s", (status) => {
    expect(isResponseStatus(status)).toBe(true);
  });

  it.each(["pending", "Confirmed", "maybe", "", undefined, 1])("rejects %p", (status) => {
    expect(isResponseStatus(status)).toBe(false);
  });
});

describe("update", () => {
  const classId = teacher.classIds[0]!;
  const confirmedItem = (): Record<string, AttributeValue> => ({
    ...assignmentItems()[0],
    status: { S: "confirmed" },
  });

  beforeEach(() => {
    mockDb.on(UpdateItemCommand).resolves({ Attributes: confirmedItem() });
  });

  it("writes only the person's own assignment, on the condition that it exists", async () => {
    const before = new Date().toISOString();
    await classes.update(classId, teacher.personId, "confirmed");
    const after = new Date().toISOString();

    const calls = mockDb.commandCalls(UpdateItemCommand);
    expect(calls).toHaveLength(1);
    const input = calls[0]!.args[0].input;
    expect(input).toEqual({
      TableName: "test-table",
      Key: { pk: { S: `CLASS#${classId}` }, sk: { S: `ASSIGN#${teacher.personId}` } },
      UpdateExpression: "SET #status = :status, updated_at = :now",
      ConditionExpression: "attribute_exists(pk)",
      ExpressionAttributeNames: { "#status": "status" },
      ExpressionAttributeValues: { ":status": { S: "confirmed" }, ":now": { S: expect.any(String) } },
      ReturnValues: "ALL_NEW",
    });
    const now = input.ExpressionAttributeValues![":now"]!.S!;
    expect(now >= before && now <= after).toBe(true);
  });

  it("returns the saved assignment", async () => {
    await expect(classes.update(classId, teacher.personId, "confirmed")).resolves.toEqual({
      ...expected[0],
      status: "confirmed",
    });
  });

  it("returns undefined when the person isn't assigned to the class", async () => {
    mockDb
      .on(UpdateItemCommand)
      .rejects(new ConditionalCheckFailedException({ message: "The conditional request failed", $metadata: {} }));

    await expect(classes.update(classId, "someone-else", "substitute requested")).resolves.toBeUndefined();
  });

  it("throws DatabaseUnavailableError when DynamoDB fails", async () => {
    mockDb
      .on(UpdateItemCommand)
      .rejects(new InternalServerError({ message: "DynamoDB is down.", $metadata: {} }));

    const err = await classes.update(classId, teacher.personId, "confirmed").catch((e: unknown) => e);
    expect(err).toBeInstanceOf(DatabaseUnavailableError);
    expect(err).toHaveProperty("message", "DynamoDB is down.");
  });

  it("throws a plain Error when the table doesn't exist, since retrying won't help", async () => {
    mockDb
      .on(UpdateItemCommand)
      .rejects(new ResourceNotFoundException({ message: "Requested resource not found", $metadata: {} }));

    const err = await classes.update(classId, teacher.personId, "confirmed").catch((e: unknown) => e);
    expect(err).not.toBeInstanceOf(DatabaseUnavailableError);
    expect(err).toHaveProperty("message", "Requested resource not found");
  });

  it("throws for a saved item that isn't a valid assignment", async () => {
    mockDb.on(UpdateItemCommand).resolves({ Attributes: { ...confirmedItem(), status: { S: "maybe" } } });

    await expect(classes.update(classId, teacher.personId, "confirmed")).rejects.toThrow(
      `The assignment item CLASS#${classId} ASSIGN#${teacher.personId} needs a class_id`,
    );
  });

  it("throws when DynamoDB returns no attributes", async () => {
    mockDb.on(UpdateItemCommand).resolves({});

    await expect(classes.update(classId, teacher.personId, "confirmed")).rejects.toThrow(
      "UpdateItem returned no attributes",
    );
  });

  it("throws without writing when DYNAMODB_TABLE isn't set", async () => {
    await expect(createClassService(client, {}).update(classId, teacher.personId, "confirmed")).rejects.toThrow(
      "Set DYNAMODB_TABLE",
    );
    expect(mockDb.commandCalls(UpdateItemCommand)).toHaveLength(0);
  });
});

describe("createClass", () => {
  const details = { name: "Gospel Doctrine", date: "2026-11-22", numTeachers: 2 };

  beforeEach(() => {
    mockDb.on(PutItemCommand).resolves({});
  });

  it("puts the class in the schedule under a new ID, on the condition that the ID is unused", async () => {
    const created = await classes.createClass(details);

    expect(created).toEqual({ classId: expect.stringMatching(/^[0-9a-f-]{36}$/), ...details });
    const calls = mockDb.commandCalls(PutItemCommand);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.args[0].input).toEqual({
      TableName: "test-table",
      Item: {
        pk: { S: `CLASS#${created.classId}` },
        sk: { S: "CLASS" },
        gsi2pk: { S: "SCHEDULE" },
        gsi2sk: { S: `2026-11-22#${created.classId}` },
        class_id: { S: created.classId },
        name: { S: "Gospel Doctrine" },
        date: { S: "2026-11-22" },
        num_teachers: { N: "2" },
      },
      ConditionExpression: "attribute_not_exists(pk)",
    });
  });

  it("gives each class its own ID", async () => {
    const first = await classes.createClass(details);
    const second = await classes.createClass(details);

    expect(first.classId).not.toBe(second.classId);
  });

  it("writes an item that listSchedule() reads back as the same class", async () => {
    const created = await classes.createClass(details);
    const item = mockDb.commandCalls(PutItemCommand)[0]!.args[0].input.Item!;
    mockDb.on(QueryCommand).resolves({ Items: [item] });

    await expect(classes.listSchedule(window)).resolves.toEqual([
      { ...created, coverage: "uncovered", teachers: [] },
    ]);
  });

  it("throws DatabaseUnavailableError when DynamoDB fails", async () => {
    mockDb
      .on(PutItemCommand)
      .rejects(new InternalServerError({ message: "DynamoDB is down.", $metadata: {} }));

    const err = await classes.createClass(details).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(DatabaseUnavailableError);
    expect(err).toHaveProperty("message", "DynamoDB is down.");
  });

  it("throws a plain Error, without overwriting anything, when the ID is already taken", async () => {
    mockDb
      .on(PutItemCommand)
      .rejects(new ConditionalCheckFailedException({ message: "The conditional request failed", $metadata: {} }));

    const err = await classes.createClass(details).catch((e: unknown) => e);
    expect(err).not.toBeInstanceOf(DatabaseUnavailableError);
    expect(err).toHaveProperty("message", "The conditional request failed");
  });

  it("throws without writing when DYNAMODB_TABLE isn't set", async () => {
    await expect(createClassService(client, {}).createClass(details)).rejects.toThrow("Set DYNAMODB_TABLE");
    expect(mockDb.commandCalls(PutItemCommand)).toHaveLength(0);
  });
  it("looks for other classes on the same date in GSI2 before writing", async () => {
    await classes.createClass(details);

    const calls = mockDb.commandCalls(QueryCommand);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.args[0].input).toEqual({
      TableName: "test-table",
      IndexName: "GSI2",
      KeyConditionExpression: "gsi2pk = :pk AND begins_with(gsi2sk, :date)",
      ExpressionAttributeValues: { ":pk": { S: "SCHEDULE" }, ":date": { S: "2026-11-22#" } },
    });
  });

  it("adds the class when the other classes that day have other names", async () => {
    mockDb.on(QueryCommand).resolves({ Items: [classItem("c1", "Youth Sunday School", "2026-11-22")] });

    await expect(classes.createClass(details)).resolves.toMatchObject(details);
    expect(mockDb.commandCalls(PutItemCommand)).toHaveLength(1);
  });

  it.each(["Gospel Doctrine", "gospel doctrine", "  Gospel   Doctrine "])(
    "throws DuplicateClassError, without writing, when %j is already on that date",
    async (existingName) => {
      mockDb.on(QueryCommand).resolves({ Items: [classItem("c1", existingName, "2026-11-22")] });

      const err = await classes.createClass(details).catch((e: unknown) => e);

      expect(err).toBeInstanceOf(DuplicateClassError);
      expect(err).toHaveProperty("message", `There's already a class called ${existingName} on that Sunday.`);
      expect(mockDb.commandCalls(PutItemCommand)).toHaveLength(0);
    },
  );

  it("checks every page of the day's classes", async () => {
    mockDb
      .on(QueryCommand)
      .resolvesOnce({ Items: [classItem("c1", "Youth Sunday School", "2026-11-22")], LastEvaluatedKey: { pk: { S: "x" } } })
      .resolvesOnce({ Items: [classItem("c2", "Gospel Doctrine", "2026-11-22")] });

    await expect(classes.createClass(details)).rejects.toThrow(DuplicateClassError);
    expect(mockDb.commandCalls(PutItemCommand)).toHaveLength(0);
  });

  it("throws DatabaseUnavailableError, without writing, when the check fails", async () => {
    mockDb.on(QueryCommand).rejects(new InternalServerError({ message: "DynamoDB is down.", $metadata: {} }));

    await expect(classes.createClass(details)).rejects.toThrow(DatabaseUnavailableError);
    expect(mockDb.commandCalls(PutItemCommand)).toHaveLength(0);
  });
});

describe("sameClassName", () => {
  it.each([
    ["Gospel Doctrine", "Gospel Doctrine", true],
    ["Gospel Doctrine", "GOSPEL doctrine", true],
    ["Gospel Doctrine", " Gospel\tDoctrine  ", true],
    ["Gospel Doctrine", "Gospel Doctrine 2", false],
    ["Gospel Doctrine", "GospelDoctrine", false],
  ])("compares %j and %j as %s", (a, b, same) => {
    expect(sameClassName(a, b)).toBe(same);
  });
});

// A transaction that DynamoDB cancelled, with one reason code per item.
const cancelled = (...codes: string[]) =>
  new TransactionCanceledException({
    message: "Transaction cancelled",
    $metadata: {},
    CancellationReasons: codes.map((Code) => ({ Code })),
  });

// The AssignmentError a promise rejected with, or fails the test.
async function assignmentErrorOf(promise: Promise<unknown>): Promise<AssignmentError> {
  const err = await promise.catch((e: unknown) => e);
  expect(err).toBeInstanceOf(AssignmentError);
  return err as AssignmentError;
}

const personItemFor = (personId: string, name: string): Record<string, AttributeValue> => ({
  pk: { S: `PERSON#${personId}` },
  sk: { S: "PERSON" },
  person_id: { S: personId },
  name: { S: name },
  role: { S: "teacher" },
});

// The new assignment item assign() and reassign() put for Teacher C.
const newAssignmentItem = (classId: string, date: string, className: string) => ({
  pk: { S: `CLASS#${classId}` },
  sk: { S: "ASSIGN#p3" },
  gsi1pk: { S: "PERSON#p3" },
  gsi1sk: { S: `${date}#${classId}` },
  gsi2pk: { S: "SCHEDULE" },
  gsi2sk: { S: `${date}#${classId}#p3` },
  class_id: { S: classId },
  person_id: { S: "p3" },
  status: { S: "pending" },
  updated_at: { S: expect.any(String) },
  class_name: { S: className },
  date: { S: date },
  person_name: { S: "Teacher C" },
});

const transactions = () => mockDb.commandCalls(TransactWriteItemsCommand);

describe("assign", () => {
  beforeEach(() => {
    // Youth Sunday School needs 2 teachers and has Teacher A.
    mockDb.on(QueryCommand).resolves({
      Items: [
        classItem("c1", "Youth Sunday School", "2026-11-22", 2),
        assignItem("c1", "2026-11-22", "p1", "Teacher A", "confirmed"),
      ],
    });
    mockDb.on(GetItemCommand).resolves({ Item: personItemFor("p3", "Teacher C") });
    mockDb.on(TransactWriteItemsCommand).resolves({});
  });

  it("reads the class and the person consistently, then writes the assignment in one transaction", async () => {
    await expect(classes.assign("c1", "p3")).resolves.toEqual({
      classId: "c1",
      className: "Youth Sunday School",
      date: "2026-11-22",
      personId: "p3",
      personName: "Teacher C",
      status: "pending",
    });

    expect(mockDb.commandCalls(QueryCommand)[0]?.args[0].input).toEqual({
      TableName: "test-table",
      KeyConditionExpression: "pk = :pk",
      ExpressionAttributeValues: { ":pk": { S: "CLASS#c1" } },
      ConsistentRead: true,
    });
    expect(mockDb.commandCalls(GetItemCommand)[0]?.args[0].input).toEqual({
      TableName: "test-table",
      Key: { pk: { S: "PERSON#p3" }, sk: { S: "PERSON" } },
      ConsistentRead: true,
    });
    expect(transactions()).toHaveLength(1);
    expect(transactions()[0]?.args[0].input).toEqual({
      TransactItems: [
        {
          ConditionCheck: {
            TableName: "test-table",
            Key: { pk: { S: "CLASS#c1" }, sk: { S: "CLASS" } },
            ConditionExpression: "attribute_exists(pk)",
          },
        },
        {
          ConditionCheck: {
            TableName: "test-table",
            Key: { pk: { S: "PERSON#p3" }, sk: { S: "PERSON" } },
            ConditionExpression: "attribute_exists(pk)",
          },
        },
        {
          Put: {
            TableName: "test-table",
            Item: newAssignmentItem("c1", "2026-11-22", "Youth Sunday School"),
            ConditionExpression: "attribute_not_exists(pk)",
          },
        },
      ],
    });
  });

  it("writes an assignment that listAssignments() and listSchedule() can read", async () => {
    await classes.assign("c1", "p3");
    const item = transactions()[0]?.args[0].input.TransactItems?.[2]?.Put?.Item as Record<string, AttributeValue>;

    mockDb.on(QueryCommand).resolves({ Items: [item] });
    await expect(classes.listAssignments("p3", window)).resolves.toEqual([
      { classId: "c1", className: "Youth Sunday School", date: "2026-11-22", status: "pending" },
    ]);
    mockDb.on(QueryCommand).resolves({ Items: [classItem("c1", "Youth Sunday School", "2026-11-22", 2), item] });
    await expect(classes.listSchedule(window)).resolves.toEqual([
      expect.objectContaining({ teachers: [{ personId: "p3", personName: "Teacher C", status: "pending" }] }),
    ]);
  });

  it("reads every page of the class's assignments", async () => {
    mockDb
      .on(QueryCommand)
      .resolvesOnce({
        Items: [classItem("c1", "Youth Sunday School", "2026-11-22", 2)],
        LastEvaluatedKey: { pk: { S: "CLASS#c1" }, sk: { S: "CLASS" } },
      })
      .resolves({
        Items: [
          assignItem("c1", "2026-11-22", "p1", "Teacher A", "confirmed"),
          assignItem("c1", "2026-11-22", "p2", "Teacher B", "pending"),
        ],
      });

    expect((await assignmentErrorOf(classes.assign("c1", "p3"))).problem).toBe("full");
    expect(mockDb.commandCalls(QueryCommand)).toHaveLength(2);
  });

  it("throws 'no class', without writing, when the class doesn't exist", async () => {
    mockDb.on(QueryCommand).resolves({ Items: [] });

    const err = await assignmentErrorOf(classes.assign("c1", "p3"));

    expect(err.problem).toBe("no class");
    expect(err.message).toBe("That class doesn't exist.");
    expect(transactions()).toHaveLength(0);
  });

  it("throws 'no person', without writing, when the person doesn't exist", async () => {
    mockDb.on(GetItemCommand).resolves({});

    const err = await assignmentErrorOf(classes.assign("c1", "p3"));

    expect(err.problem).toBe("no person");
    expect(err.message).toBe("That person doesn't exist.");
    expect(transactions()).toHaveLength(0);
  });

  it("throws 'already assigned', without writing, when the person is already assigned to the class", async () => {
    mockDb.on(GetItemCommand).resolves({ Item: personItemFor("p1", "Teacher A") });

    const err = await assignmentErrorOf(classes.assign("c1", "p1"));

    expect(err.problem).toBe("already assigned");
    expect(err.message).toBe("Teacher A is already assigned to that class.");
    expect(transactions()).toHaveLength(0);
  });

  it("says 'already assigned' rather than 'full' when both are true", async () => {
    mockDb.on(QueryCommand).resolves({
      Items: [
        classItem("c1", "Gospel Doctrine", "2026-11-22", 1),
        assignItem("c1", "2026-11-22", "p1", "Teacher A", "pending"),
      ],
    });
    mockDb.on(GetItemCommand).resolves({ Item: personItemFor("p1", "Teacher A") });

    expect((await assignmentErrorOf(classes.assign("c1", "p1"))).problem).toBe("already assigned");
  });

  it.each<[string, Status]>([
    ["confirmed", "confirmed"],
    ["who asked for a substitute", "substitute requested"],
  ])("throws 'full', without writing, when every slot has a teacher, even one %s", async (_name, status) => {
    mockDb.on(QueryCommand).resolves({
      Items: [
        classItem("c1", "Gospel Doctrine", "2026-11-22", 1),
        assignItem("c1", "2026-11-22", "p1", "Teacher A", status),
      ],
    });

    const err = await assignmentErrorOf(classes.assign("c1", "p3"));

    expect(err.problem).toBe("full");
    expect(err.message).toBe("That class already has all the teachers it needs. Replace one of them instead.");
    expect(transactions()).toHaveLength(0);
  });

  it.each([
    ["no class", ["ConditionalCheckFailed", "None", "None"]],
    ["no person", ["None", "ConditionalCheckFailed", "None"]],
    ["already assigned", ["None", "None", "ConditionalCheckFailed"]],
  ])("throws '%s' when that changed between the reads and the write", async (problem, codes) => {
    mockDb.on(TransactWriteItemsCommand).rejects(cancelled(...codes));

    expect((await assignmentErrorOf(classes.assign("c1", "p3"))).problem).toBe(problem);
  });

  it("throws DatabaseUnavailableError when another transaction was writing the same item", async () => {
    mockDb.on(TransactWriteItemsCommand).rejects(cancelled("None", "None", "TransactionConflict"));

    await expect(classes.assign("c1", "p3")).rejects.toBeInstanceOf(DatabaseUnavailableError);
  });

  it("throws DatabaseUnavailableError when DynamoDB fails", async () => {
    mockDb.on(TransactWriteItemsCommand).rejects(new InternalServerError({ message: "DynamoDB is down.", $metadata: {} }));

    const err = await classes.assign("c1", "p3").catch((e: unknown) => e);
    expect(err).toBeInstanceOf(DatabaseUnavailableError);
    expect(err).toHaveProperty("message", "DynamoDB is down.");
  });

  it("throws DatabaseUnavailableError, without writing, when the read fails", async () => {
    mockDb.on(QueryCommand).rejects(new InternalServerError({ message: "DynamoDB is down.", $metadata: {} }));

    await expect(classes.assign("c1", "p3")).rejects.toBeInstanceOf(DatabaseUnavailableError);
    expect(transactions()).toHaveLength(0);
  });

  it("throws a plain Error for a Person item without a name", async () => {
    mockDb.on(GetItemCommand).resolves({ Item: { pk: { S: "PERSON#p3" }, sk: { S: "PERSON" } } });

    const err = await classes.assign("c1", "p3").catch((e: unknown) => e);
    expect(err).not.toBeInstanceOf(AssignmentError);
    expect(err).toHaveProperty("message", "The Person item PERSON#p3 needs a name.");
    expect(transactions()).toHaveLength(0);
  });
});

describe("reassign", () => {
  beforeEach(() => {
    // Gospel Doctrine needs 1 teacher and has Teacher A, who asked for a substitute.
    mockDb.on(QueryCommand).resolves({
      Items: [
        classItem("c1", "Gospel Doctrine", "2026-11-29", 1),
        assignItem("c1", "2026-11-29", "p1", "Teacher A", "substitute requested"),
      ],
    });
    mockDb.on(GetItemCommand).resolves({ Item: personItemFor("p3", "Teacher C") });
    mockDb.on(TransactWriteItemsCommand).resolves({});
  });

  it("deletes the old assignment and puts the new one in one transaction, even on a full class", async () => {
    await expect(classes.reassign("c1", "p1", "p3")).resolves.toEqual({
      classId: "c1",
      className: "Gospel Doctrine",
      date: "2026-11-29",
      personId: "p3",
      personName: "Teacher C",
      status: "pending",
    });

    expect(mockDb.commandCalls(QueryCommand)[0]?.args[0].input).toMatchObject({
      KeyConditionExpression: "pk = :pk",
      ExpressionAttributeValues: { ":pk": { S: "CLASS#c1" } },
      ConsistentRead: true,
    });
    expect(transactions()).toHaveLength(1);
    expect(transactions()[0]?.args[0].input).toEqual({
      TransactItems: [
        {
          Delete: {
            TableName: "test-table",
            Key: { pk: { S: "CLASS#c1" }, sk: { S: "ASSIGN#p1" } },
            ConditionExpression: "attribute_exists(pk)",
          },
        },
        {
          ConditionCheck: {
            TableName: "test-table",
            Key: { pk: { S: "PERSON#p3" }, sk: { S: "PERSON" } },
            ConditionExpression: "attribute_exists(pk)",
          },
        },
        {
          Put: {
            TableName: "test-table",
            Item: newAssignmentItem("c1", "2026-11-29", "Gospel Doctrine"),
            ConditionExpression: "attribute_not_exists(pk)",
          },
        },
      ],
    });
  });

  it("throws 'no class', without writing, when the class doesn't exist", async () => {
    mockDb.on(QueryCommand).resolves({ Items: [] });

    expect((await assignmentErrorOf(classes.reassign("c1", "p1", "p3"))).problem).toBe("no class");
    expect(transactions()).toHaveLength(0);
  });

  it("throws 'not assigned', without writing, when the old teacher isn't assigned to the class", async () => {
    const err = await assignmentErrorOf(classes.reassign("c1", "p2", "p3"));

    expect(err.problem).toBe("not assigned");
    expect(err.message).toBe("That person isn't assigned to that class.");
    expect(transactions()).toHaveLength(0);
  });

  it("throws 'already assigned', without writing, when the new teacher is already assigned", async () => {
    mockDb.on(QueryCommand).resolves({
      Items: [
        classItem("c1", "Gospel Doctrine", "2026-11-29", 2),
        assignItem("c1", "2026-11-29", "p1", "Teacher A", "pending"),
        assignItem("c1", "2026-11-29", "p2", "Teacher B", "pending"),
      ],
    });

    const err = await assignmentErrorOf(classes.reassign("c1", "p1", "p2"));

    expect(err.problem).toBe("already assigned");
    expect(err.message).toBe("Teacher B is already assigned to that class.");
    expect(transactions()).toHaveLength(0);
  });

  it("throws 'already assigned', without writing, when replacing a teacher with themselves", async () => {
    const err = await assignmentErrorOf(classes.reassign("c1", "p1", "p1"));

    expect(err.problem).toBe("already assigned");
    expect(err.message).toBe("Teacher A is already assigned to that class.");
    expect(transactions()).toHaveLength(0);
  });

  it("throws 'no person', without writing, when the new teacher doesn't exist", async () => {
    mockDb.on(GetItemCommand).resolves({});

    expect((await assignmentErrorOf(classes.reassign("c1", "p1", "p3"))).problem).toBe("no person");
    expect(transactions()).toHaveLength(0);
  });

  it.each([
    ["not assigned", ["ConditionalCheckFailed", "None", "None"]],
    ["no person", ["None", "ConditionalCheckFailed", "None"]],
    ["already assigned", ["None", "None", "ConditionalCheckFailed"]],
  ])("throws '%s' when that changed between the reads and the write", async (problem, codes) => {
    mockDb.on(TransactWriteItemsCommand).rejects(cancelled(...codes));

    expect((await assignmentErrorOf(classes.reassign("c1", "p1", "p3"))).problem).toBe(problem);
  });

  it("throws DatabaseUnavailableError when DynamoDB fails", async () => {
    mockDb.on(TransactWriteItemsCommand).rejects(new InternalServerError({ message: "DynamoDB is down.", $metadata: {} }));

    await expect(classes.reassign("c1", "p1", "p3")).rejects.toBeInstanceOf(DatabaseUnavailableError);
  });

  it("throws a plain Error when the table doesn't exist, since retrying won't help", async () => {
    mockDb
      .on(TransactWriteItemsCommand)
      .rejects(new ResourceNotFoundException({ message: "Requested resource not found", $metadata: {} }));

    const err = await classes.reassign("c1", "p1", "p3").catch((e: unknown) => e);
    expect(err).not.toBeInstanceOf(DatabaseUnavailableError);
    expect(err).not.toBeInstanceOf(AssignmentError);
    expect(err).toHaveProperty("message", "Requested resource not found");
  });
});
