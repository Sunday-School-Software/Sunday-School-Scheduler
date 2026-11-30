import { randomUUID } from "node:crypto";
import {
  ConditionalCheckFailedException,
  paginateQuery,
  PutItemCommand,
  UpdateItemCommand,
  type AttributeValue,
  type DynamoDBClient,
} from "@aws-sdk/client-dynamodb";
import type { DateWindow } from "../dates.js";
import { databaseError, tableNameFrom } from "../db/client.js";

type Env = Record<string, string | undefined>;

export const STATUSES = ["pending", "confirmed", "substitute requested"] as const;
export type Status = (typeof STATUSES)[number];

// The statuses a teacher can answer with. Nobody can set an assignment back to pending.
export const RESPONSE_STATUSES = ["confirmed", "substitute requested"] as const satisfies readonly Status[];
export type ResponseStatus = (typeof RESPONSE_STATUSES)[number];

export function isResponseStatus(value: unknown): value is ResponseStatus {
  return RESPONSE_STATUSES.includes(value as ResponseStatus);
}

// One person's assignment to teach one class (design §5).
export interface Assignment {
  classId: string;
  className: string;
  // YYYY-MM-DD
  date: string;
  status: Status;
}

// One teacher's place in a class on the schedule.
export interface ScheduledTeacher {
  personId: string;
  personName: string;
  status: Status;
}

// Whether a class has its teachers (see coverageOf()).
export type Coverage = "covered" | "tentative" | "uncovered";

// One meeting of a class on one Sunday (design §5).
export interface Class {
  classId: string;
  name: string;
  // YYYY-MM-DD
  date: string;
  numTeachers: number;
}

// One class on the leaders' schedule, with everyone assigned to it.
export interface ScheduledClass extends Class {
  coverage: Coverage;
  // Sorted by name.
  teachers: ScheduledTeacher[];
}

// A class with the same name is already on that date (see sameClassName()).
export class DuplicateClassError extends Error {
  constructor(public readonly existing: Class) {
    super(`There's already a class called ${existing.name} on that Sunday.`);
    this.name = "DuplicateClassError";
  }
}

// Whether two class names mean the same class: letter case and spaces don't
// count, so "gospel  doctrine " is "Gospel Doctrine".
export function sameClassName(a: string, b: string): boolean {
  const key = (name: string) => name.trim().replace(/\s+/g, " ").toLocaleLowerCase("en-US");
  return key(a) === key(b);
}

export interface ClassService {
  // Adds a class with a new ID and returns it. The caller checks the details.
  // Throws DuplicateClassError if a class with the same name is on that date.
  createClass(details: Omit<Class, "classId">): Promise<Class>;
  // The person's assignments dated within `dates`, soonest first.
  listAssignments(personId: string, dates: DateWindow): Promise<Assignment[]>;
  // Every class dated within `dates` and who's assigned to it, sorted by date
  // and then by name.
  listSchedule(dates: DateWindow): Promise<ScheduledClass[]>;
  // Sets the status of the person's assignment to the class and returns the
  // saved assignment, or undefined if the person isn't assigned to it.
  update(classId: string, personId: string, status: ResponseStatus): Promise<Assignment | undefined>;
}

function isStatus(value: unknown): value is Status {
  return STATUSES.includes(value as Status);
}

function assignmentFrom(item: Record<string, AttributeValue>): Assignment {
  const classId = item.class_id?.S;
  const className = item.class_name?.S;
  const date = item.date?.S;
  const status = item.status?.S;
  if (!classId || !className || !date || !isStatus(status)) {
    throw new Error(
      `The assignment item ${item.pk?.S ?? "(no pk)"} ${item.sk?.S ?? "(no sk)"} needs a class_id, ` +
        `a class_name, a date and a status of ${STATUSES.join(", ")}.`,
    );
  }
  return { classId, className, date, status };
}

// Design §5: covered when every slot is filled and confirmed, tentative when
// every slot is filled and someone hasn't answered, and uncovered when a slot
// is empty or anyone asked for a substitute. Extra teachers fill no extra slot.
export function coverageOf(numTeachers: number, statuses: readonly Status[]): Coverage {
  if (statuses.length < numTeachers || statuses.includes("substitute requested")) {
    return "uncovered";
  }
  return statuses.includes("pending") ? "tentative" : "covered";
}

function classFrom(item: Record<string, AttributeValue>): Class {
  const classId = item.class_id?.S;
  const name = item.name?.S;
  const date = item.date?.S;
  const numTeachers = Number(item.num_teachers?.N);
  if (!classId || !name || !date || !Number.isInteger(numTeachers) || numTeachers < 1) {
    throw new Error(
      `The class item ${item.pk?.S ?? "(no pk)"} needs a class_id, a name, a date and a num_teachers of 1 or more.`,
    );
  }
  return { classId, name, date, numTeachers };
}

function teacherFrom(item: Record<string, AttributeValue>): ScheduledTeacher & { classId: string } {
  const classId = item.class_id?.S;
  const personId = item.person_id?.S;
  const personName = item.person_name?.S;
  const status = item.status?.S;
  if (!classId || !personId || !personName || !isStatus(status)) {
    throw new Error(
      `The assignment item ${item.pk?.S ?? "(no pk)"} ${item.sk?.S ?? "(no sk)"} needs a class_id, ` +
        `a person_id, a person_name and a status of ${STATUSES.join(", ")}.`,
    );
  }
  return { classId, personId, personName, status };
}

// Sorts strings the way people read them, so "class 10" comes after "class 9".
const byName = new Intl.Collator("en-US", { numeric: true, sensitivity: "base" }).compare;

// The Class Service from design §4. Routes call this instead of DynamoDB.
export function createClassService(client: DynamoDBClient, env: Env = process.env): ClassService {
  // Every class on one date, from GSI2. Its sort keys start with <date>#, and
  // the date's assignments are there too, so this keeps only the classes.
  async function classesOn(date: string): Promise<Class[]> {
    const items: Record<string, AttributeValue>[] = [];
    try {
      const pages = paginateQuery(
        { client },
        {
          TableName: tableNameFrom(env),
          IndexName: "GSI2",
          KeyConditionExpression: "gsi2pk = :pk AND begins_with(gsi2sk, :date)",
          ExpressionAttributeValues: { ":pk": { S: "SCHEDULE" }, ":date": { S: `${date}#` } },
        },
      );
      for await (const page of pages) {
        items.push(...(page.Items ?? []));
      }
    } catch (err) {
      throw databaseError(err, env);
    }
    return items.filter((item) => item.sk?.S === "CLASS").map(classFrom);
  }

  return {
    // Access pattern 11 in docs/data-model.md. Two leaders adding the same
    // class at the same moment could both pass the check; the pilot has one
    // leader, and safe concurrent edits are on the roadmap.
    async createClass({ name, date, numTeachers }) {
      const existing = (await classesOn(date)).find((other) => sameClassName(other.name, name));
      if (existing) {
        throw new DuplicateClassError(existing);
      }

      const classId = randomUUID();
      try {
        await client.send(
          new PutItemCommand({
            TableName: tableNameFrom(env),
            Item: {
              pk: { S: `CLASS#${classId}` },
              sk: { S: "CLASS" },
              gsi2pk: { S: "SCHEDULE" },
              gsi2sk: { S: `${date}#${classId}` },
              class_id: { S: classId },
              name: { S: name },
              date: { S: date },
              num_teachers: { N: String(numTeachers) },
            },
            // A Put replaces any item with the same key, so this makes sure it
            // never overwrites a class, even if the UUIDs ever collide.
            ConditionExpression: "attribute_not_exists(pk)",
          }),
        );
      } catch (err) {
        throw databaseError(err, env);
      }
      return { classId, name, date, numTeachers };
    },

    // Access pattern 2 in docs/data-model.md.
    async listAssignments(personId, dates) {
      const items: Record<string, AttributeValue>[] = [];
      try {
        const pages = paginateQuery(
          { client },
          {
            TableName: tableNameFrom(env),
            IndexName: "GSI1",
            KeyConditionExpression: "gsi1pk = :pk AND gsi1sk BETWEEN :from AND :to",
            ExpressionAttributeValues: {
              ":pk": { S: `PERSON#${personId}` },
              ":from": { S: dates.from },
              // Sort keys are <date>#<class_id>, and "~" sorts after "#", so
              // this includes every class on the last day (docs/data-model.md,
              // "Date windows").
              ":to": { S: `${dates.to}~` },
            },
            // gsi1sk starts with the date, so this is soonest first.
            ScanIndexForward: true,
          },
        );
        for await (const page of pages) {
          items.push(...(page.Items ?? []));
        }
      } catch (err) {
        throw databaseError(err, env);
      }

      return items.map(assignmentFrom);
    },

    // Access pattern 5 in docs/data-model.md.
    async listSchedule(dates) {
      const items: Record<string, AttributeValue>[] = [];
      try {
        const pages = paginateQuery(
          { client },
          {
            TableName: tableNameFrom(env),
            IndexName: "GSI2",
            KeyConditionExpression: "gsi2pk = :pk AND gsi2sk BETWEEN :from AND :to",
            ExpressionAttributeValues: {
              ":pk": { S: "SCHEDULE" },
              ":from": { S: dates.from },
              // Sort keys start with <date>#, so "~" takes in the whole last
              // day, as in listAssignments().
              ":to": { S: `${dates.to}~` },
            },
          },
        );
        for await (const page of pages) {
          items.push(...(page.Items ?? []));
        }
      } catch (err) {
        throw databaseError(err, env);
      }

      const classes = new Map<string, Omit<ScheduledClass, "coverage">>();
      for (const item of items) {
        if (item.sk?.S === "CLASS") {
          const scheduled = classFrom(item);
          classes.set(scheduled.classId, { ...scheduled, teachers: [] });
        }
      }
      for (const item of items) {
        if (item.sk?.S?.startsWith("ASSIGN#")) {
          const { classId, ...teacher } = teacherFrom(item);
          // GSI2 is eventually consistent, so an assignment can show up for a
          // moment without its class. It has nowhere to go until the class does.
          classes.get(classId)?.teachers.push(teacher);
        }
      }

      return [...classes.values()]
        .map((scheduled) => ({
          ...scheduled,
          coverage: coverageOf(
            scheduled.numTeachers,
            scheduled.teachers.map((teacher) => teacher.status),
          ),
          teachers: scheduled.teachers.sort((a, b) => byName(a.personName, b.personName)),
        }))
        .sort((a, b) => a.date.localeCompare(b.date) || byName(a.name, b.name));
    },

    // Access pattern 3 in docs/data-model.md ("The conditional write").
    async update(classId, personId, status) {
      let item: Record<string, AttributeValue> | undefined;
      try {
        ({ Attributes: item } = await client.send(
          new UpdateItemCommand({
            TableName: tableNameFrom(env),
            Key: { pk: { S: `CLASS#${classId}` }, sk: { S: `ASSIGN#${personId}` } },
            UpdateExpression: "SET #status = :status, updated_at = :now",
            // The permission check: the item exists only if this person is
            // assigned to this class. Without it, UpdateItem would create one.
            ConditionExpression: "attribute_exists(pk)",
            // status is a reserved word in DynamoDB expressions.
            ExpressionAttributeNames: { "#status": "status" },
            ExpressionAttributeValues: {
              ":status": { S: status },
              ":now": { S: new Date().toISOString() },
            },
            // The saved item, so the caller doesn't have to read it back from
            // GSI1, which can briefly show the old status.
            ReturnValues: "ALL_NEW",
          }),
        ));
      } catch (err) {
        if (err instanceof ConditionalCheckFailedException) {
          return undefined;
        }
        throw databaseError(err, env);
      }

      if (!item) {
        throw new Error(`UpdateItem returned no attributes for CLASS#${classId} ASSIGN#${personId}.`);
      }
      return assignmentFrom(item);
    },
  };
}
