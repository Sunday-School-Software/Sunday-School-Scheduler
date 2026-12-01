import { randomUUID } from "node:crypto";
import {
  ConditionalCheckFailedException,
  GetItemCommand,
  paginateQuery,
  PutItemCommand,
  QueryCommand,
  UpdateItemCommand,
  type AttributeValue,
  type DynamoDBClient,
} from "@aws-sdk/client-dynamodb";
import { databaseError, tableNameFrom } from "../db/client.js";

type Env = Record<string, string | undefined>;

export const ROLES = ["admin", "leader", "teacher"] as const;
export type Role = (typeof ROLES)[number];

// A teacher, leader or admin (design §5). Only people who can sign in have a
// userId, and email is optional.
export interface Person {
  personId: string;
  name: string;
  role: Role;
  email?: string;
  userId?: string;
}

// Someone already has the email address create() was given.
export class DuplicateEmailError extends Error {
  constructor(public readonly existing: Person) {
    super(`${existing.name} already has that email address.`);
    this.name = "DuplicateEmailError";
  }
}

export interface UserService {
  // Adds a teacher without an account, such as someone a leader assigns who
  // never signs in. Throws DuplicateEmailError if someone already has the email.
  create(person: { name: string; email?: string }): Promise<Person>;
  // The Person with this ID, or undefined if there's no such Person.
  findById(personId: string): Promise<Person | undefined>;
  // The Person linked to a Cognito user, or undefined if nobody is.
  findByUserId(userId: string): Promise<Person | undefined>;
  // The Person for a signed-in account that findByUserId() didn't find: the
  // Person a leader added with the same email, if it has no account yet, or
  // else a new teacher. A Person that already has an account is never relinked.
  linkAccount(userId: string, account: { email: string; name: string }): Promise<Person>;
  // Every leader, sorted by name, including any without an email.
  listLeaders(): Promise<Person[]>;
  // Everyone, whatever their role, sorted by name.
  listPeople(): Promise<Person[]>;
}

function isRole(value: unknown): value is Role {
  return ROLES.includes(value as Role);
}

function personFrom(item: Record<string, AttributeValue>): Person {
  const personId = item.person_id?.S;
  const name = item.name?.S;
  const role = item.role?.S;
  if (!personId || !name || !isRole(role)) {
    throw new Error(
      `The Person item ${item.pk?.S ?? "(no pk)"} needs a person_id, a name and a role of ${ROLES.join(", ")}.`,
    );
  }

  const email = item.email?.S;
  const userId = item.user_id?.S;
  return { personId, name, role, ...(email && { email }), ...(userId && { userId }) };
}

function personItem(person: Person): Record<string, AttributeValue> {
  const s = (value: string): AttributeValue => ({ S: value });
  return {
    pk: s(`PERSON#${person.personId}`),
    sk: s("PERSON"),
    gsi1pk: s("PEOPLE"),
    gsi1sk: s(`${person.role}#${person.name}#${person.personId}`),
    person_id: s(person.personId),
    name: s(person.name),
    role: s(person.role),
    ...(person.email && { email: s(person.email) }),
    ...(person.userId && { user_id: s(person.userId) }),
  };
}

// Sorts names the way people read them, as the Class Service does.
const byName = new Intl.Collator("en-US", { numeric: true, sensitivity: "base" }).compare;

// The User Service from design §4. Routes call this instead of DynamoDB.
// The table name is read on each call, like the Auth Service's settings, so the
// API still starts before the table is set up.
export function createUserService(client: DynamoDBClient, env: Env = process.env): UserService {
  // The Persons in GSI1's PEOPLE partition whose sort key starts with
  // `prefix`, or all of them, in sort key order.
  async function queryPeople(prefix?: string): Promise<Person[]> {
    const items: Record<string, AttributeValue>[] = [];
    try {
      const pages = paginateQuery(
        { client },
        {
          TableName: tableNameFrom(env),
          IndexName: "GSI1",
          ...(prefix
            ? {
                KeyConditionExpression: "gsi1pk = :pk AND begins_with(gsi1sk, :role)",
                ExpressionAttributeValues: { ":pk": { S: "PEOPLE" }, ":role": { S: prefix } },
              }
            : {
                KeyConditionExpression: "gsi1pk = :pk",
                ExpressionAttributeValues: { ":pk": { S: "PEOPLE" } },
              }),
        },
      );
      for await (const page of pages) {
        items.push(...(page.Items ?? []));
      }
    } catch (err) {
      throw databaseError(err, env);
    }
    return items.map(personFrom);
  }

  async function peopleWithEmail(lowerEmail: string): Promise<Person[]> {
    try {
      const result = await client.send(
        new QueryCommand({
          TableName: tableNameFrom(env),
          IndexName: "ByEmail",
          KeyConditionExpression: "email = :email",
          ExpressionAttributeValues: { ":email": { S: lowerEmail } },
        }),
      );
      return (result.Items ?? []).map(personFrom);
    } catch (err) {
      throw databaseError(err, env);
    }
  }

  // Sets user_id on a Person that has none. The condition makes sure two
  // requests (or a request and an older sign-up) can't both claim it, and that
  // a Person with an account is never relinked. Returns the linked Person (also
  // when a request for the same account got there first), or undefined if a
  // different account has it.
  async function attachAccount(personId: string, userId: string): Promise<Person | undefined> {
    try {
      const result = await client.send(
        new UpdateItemCommand({
          TableName: tableNameFrom(env),
          Key: { pk: { S: `PERSON#${personId}` }, sk: { S: "PERSON" } },
          UpdateExpression: "SET user_id = :user_id",
          ConditionExpression: "attribute_exists(pk) AND attribute_not_exists(user_id)",
          ExpressionAttributeValues: { ":user_id": { S: userId } },
          ReturnValues: "ALL_NEW",
        }),
      );
      return result.Attributes && personFrom(result.Attributes);
    } catch (err) {
      if (!(err instanceof ConditionalCheckFailedException)) {
        throw databaseError(err, env);
      }
    }

    // Either another request for this same account just linked it, which is
    // fine, or a different account has it. Read it from the table, as ByUser
    // may not have the link yet.
    try {
      const result = await client.send(
        new GetItemCommand({
          TableName: tableNameFrom(env),
          Key: { pk: { S: `PERSON#${personId}` }, sk: { S: "PERSON" } },
          ConsistentRead: true,
        }),
      );
      const current = result.Item && personFrom(result.Item);
      return current?.userId === userId ? current : undefined;
    } catch (err) {
      throw databaseError(err, env);
    }
  }

  return {
    // Access pattern 9 in docs/data-model.md. ByEmail can miss a Person
    // written a moment ago, so two requests with the same email at the same
    // moment could both get through; a leader adds people one at a time.
    async create({ name, email }) {
      const tableName = tableNameFrom(env);
      const lowerEmail = email?.toLowerCase();
      if (lowerEmail) {
        let result;
        try {
          result = await client.send(
            new QueryCommand({
              TableName: tableName,
              IndexName: "ByEmail",
              KeyConditionExpression: "email = :email",
              ExpressionAttributeValues: { ":email": { S: lowerEmail } },
              Limit: 1,
            }),
          );
        } catch (err) {
          throw databaseError(err, env);
        }
        const existing = result.Items?.[0];
        if (existing) {
          throw new DuplicateEmailError(personFrom(existing));
        }
      }

      const person: Person = {
        personId: randomUUID(),
        name,
        role: "teacher",
        ...(lowerEmail && { email: lowerEmail }),
      };
      try {
        await client.send(
          new PutItemCommand({
            TableName: tableName,
            Item: personItem(person),
            // A Put replaces any item with the same key, so this makes sure it
            // never overwrites a Person, even if the UUIDs ever collide.
            ConditionExpression: "attribute_not_exists(pk)",
          }),
        );
      } catch (err) {
        throw databaseError(err, env);
      }
      return person;
    },

    // Access pattern 16 in docs/data-model.md.
    async findById(personId) {
      let result;
      try {
        result = await client.send(
          new GetItemCommand({
            TableName: tableNameFrom(env),
            Key: { pk: { S: `PERSON#${personId}` }, sk: { S: "PERSON" } },
          }),
        );
      } catch (err) {
        throw databaseError(err, env);
      }
      return result.Item && personFrom(result.Item);
    },

    // Access pattern 1 in docs/data-model.md.
    async findByUserId(userId) {
      let result;
      try {
        result = await client.send(
          new QueryCommand({
            TableName: tableNameFrom(env),
            IndexName: "ByUser",
            KeyConditionExpression: "user_id = :user_id",
            ExpressionAttributeValues: { ":user_id": { S: userId } },
          }),
        );
      } catch (err) {
        throw databaseError(err, env);
      }

      const items = result.Items ?? [];
      // One account belongs to one person. If two Persons claim it, picking
      // one could give the caller the other's role, so refuse instead.
      if (items.length > 1) {
        throw new Error(`${items.length} Persons have user_id ${userId}. Only one should.`);
      }
      return items[0] && personFrom(items[0]);
    },

    // Access pattern 10 in docs/data-model.md. A Person a leader added with
    // this email gets the account. Otherwise the new Person's ID is the
    // account's user ID, so two requests linking the same account at once
    // (ByUser can miss a Person written a moment ago) make one Person, not two.
    async linkAccount(userId, { email, name }) {
      const tableName = tableNameFrom(env);
      const lowerEmail = email.toLowerCase();

      const withEmail = await peopleWithEmail(lowerEmail);
      // ByEmail can lag behind ByUser, so this account's Person may be here.
      const mine = withEmail.find((person) => person.userId === userId);
      if (mine) {
        return mine;
      }
      const unlinked = withEmail.find((person) => !person.userId);
      if (unlinked) {
        const linked = await attachAccount(unlinked.personId, userId);
        if (linked) {
          return linked;
        }
      }

      const person: Person = {
        personId: userId,
        name,
        role: "teacher",
        email: lowerEmail,
        userId,
      };
      try {
        await client.send(
          new PutItemCommand({
            TableName: tableName,
            Item: personItem(person),
            ConditionExpression: "attribute_not_exists(pk)",
          }),
        );
        return person;
      } catch (err) {
        if (!(err instanceof ConditionalCheckFailedException)) {
          throw databaseError(err, env);
        }
      }

      // Another request made this Person first. Read it from the table, not
      // ByUser, which may not have it yet.
      let result;
      try {
        result = await client.send(
          new GetItemCommand({
            TableName: tableName,
            Key: { pk: { S: `PERSON#${userId}` }, sk: { S: "PERSON" } },
            ConsistentRead: true,
          }),
        );
      } catch (err) {
        throw databaseError(err, env);
      }
      const existing = result.Item && personFrom(result.Item);
      if (existing?.userId !== userId) {
        throw new Error(`PERSON#${userId} exists but isn't linked to user_id ${userId}.`);
      }
      return existing;
    },

    // Access pattern 8 in docs/data-model.md.
    async listLeaders() {
      // gsi1sk is <role>#<name>#<person_id>, so this is the leaders, by name.
      return queryPeople("leader#");
    },

    // Access pattern 7 in docs/data-model.md. GSI1 sorts by role first, so
    // this sorts by name again for one list a leader can scan.
    async listPeople() {
      return (await queryPeople()).sort((a, b) => byName(a.name, b.name));
    },
  };
}
