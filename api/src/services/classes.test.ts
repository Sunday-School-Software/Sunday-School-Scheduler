import { beforeEach, describe, expect, it } from "@jest/globals";
import {
  ConditionalCheckFailedException,
  DynamoDBClient,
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
import {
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
