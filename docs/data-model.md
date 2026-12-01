# Data model in DynamoDB

This page shows how the entities in [design §5](design.md#5-data-model) are stored in DynamoDB: the table, its keys and indexes, and the query behind every read and write the app makes in Milestones 1 to 3. Read it before you write code that touches the database.

DynamoDB has no joins, so the keys are designed around the questions the app asks ("a teacher's assignments for the next 4 Sundays"), not around the entities. If you need a query that isn't in [Access patterns](#access-patterns), add it here first, in the same pull request as the code.

## Contents

- [One table](#one-table)
- [Items and keys](#items-and-keys)
- [Indexes](#indexes)
- [Access patterns](#access-patterns)
- [The conditional write](#the-conditional-write)
- [Copied fields](#copied-fields)
- [Limits](#limits)
- [Billing](#billing)

## One table

The app keeps people, classes and assignments in **one table**, the single-table design AWS recommends for DynamoDB. The table's name comes from the `DYNAMODB_TABLE` environment variable, so development and production use separate tables. `npm run db:create` in `api/` creates the table with the keys and indexes below ([development guide](development.md#the-dynamodb-table)).

We chose one table over three (People, Classes, Assignments) because:

- **Each screen is one Query.** A teacher's dashboard reads one index, and the leader's 4-Sunday schedule (classes and their assignments together) reads another. With three tables, the schedule takes about eight Queries plus merging in code.
- **A class and its assignments live together.** They share a partition key, so loading a class with everyone assigned to it is one Query, and reassigning a teacher is one transaction on one table.
- **One table to create, name and grant access to**, in the setup script ([#33]) and the EC2 instance's IAM role ([#42]).

The costs: the keys are more abstract than three named tables, which is why this page exists; some fields are copied onto assignments and have to be kept in step (see [Copied fields](#copied-fields)); and every class sits in one `SCHEDULE` partition, which is fine for one ward and would need a ward ID in its place if the app ever supports several (a [non-goal](design.md#2-goals-and-non-goals)).

## Items and keys

Every item has a partition key `pk` and a sort key `sk`, both strings. The prefix (`PERSON#`, `CLASS#`, `ASSIGN#`) says what kind of item it is. IDs are UUIDs from `crypto.randomUUID()`, except that a Person made by sign-up uses its account's `user_id` (also a UUID) as its `person_id`, so the same account can't make two Persons. Dates are `YYYY-MM-DD` strings, so they sort in date order.

| Item | `pk` | `sk` | Other attributes |
|---|---|---|---|
| Person | `PERSON#<person_id>` | `PERSON` | `person_id`, `name`, `role` (`admin`, `leader` or `teacher`), `email` (optional, lowercase), `user_id` (optional, the Cognito `sub`); from Milestone 3, `phone` (optional, E.164 such as `+18015550100`), `notify_by` (`email` or `text`; missing means `email`) and `text_consent_at` (optional, ISO timestamp) |
| Class | `CLASS#<class_id>` | `CLASS` | `class_id`, `name`, `date`, `num_teachers` |
| Assignment | `CLASS#<class_id>` | `ASSIGN#<person_id>` | `class_id`, `person_id`, `status` (`pending`, `confirmed` or `substitute requested`), `updated_at`, and copies of `class_name`, `date` and `person_name` |

Items also carry the index attributes below. An item without an index's attributes doesn't appear in that index.

| Item | `gsi1pk` | `gsi1sk` | `gsi2pk` | `gsi2sk` |
|---|---|---|---|---|
| Person | `PEOPLE` | `<role>#<name>#<person_id>` | — | — |
| Class | — | — | `SCHEDULE` | `<date>#<class_id>` |
| Assignment | `PERSON#<person_id>` | `<date>#<class_id>` | `SCHEDULE` | `<date>#<class_id>#<person_id>` |

### Example

One class on Nov 22 with one teacher who has confirmed it, using made-up data. IDs are shortened to `p1` and `c1` here.

| `pk` | `sk` | `gsi1pk` | `gsi1sk` | `gsi2pk` | `gsi2sk` | Other attributes |
|---|---|---|---|---|---|---|
| `PERSON#p1` | `PERSON` | `PEOPLE` | `teacher#Teacher A#p1` | | | name: Teacher A, role: teacher, email: teacher.a@example.com, user_id: (Cognito sub) |
| `CLASS#c1` | `CLASS` | | | `SCHEDULE` | `2026-11-22#c1` | name: Gospel Doctrine, date: 2026-11-22, num_teachers: 1 |
| `CLASS#c1` | `ASSIGN#p1` | `PERSON#p1` | `2026-11-22#c1` | `SCHEDULE` | `2026-11-22#c1#p1` | status: confirmed, class_name: Gospel Doctrine, date: 2026-11-22, person_name: Teacher A |

## Indexes

All four are global secondary indexes that project all attributes.

| Index | Partition key | Sort key | What it answers |
|---|---|---|---|
| `GSI1` | `gsi1pk` | `gsi1sk` | A person's assignments by date (`PERSON#<id>`), and everyone by role (`PEOPLE`) |
| `GSI2` | `gsi2pk` | `gsi2sk` | Every class and assignment by date (`SCHEDULE`) |
| `ByUser` | `user_id` | — | The Person for a signed-in Cognito user |
| `ByEmail` | `email` | — | The Person with an email, when someone signs up |

`ByUser` and `ByEmail` are sparse: a Person without an account or email isn't in them.

## Access patterns

Every read and write the app makes in Milestones 1 to 3. None of them scans the table.

| # | Pattern | Service method | Milestone | How |
|---|---|---|---|---|
| 1 | The Person for the signed-in user, on every request | User `findByUserId(user_id)` | 1 ([#36]) | Query `ByUser`: `user_id = :sub` |
| 2 | A teacher's assignments for the next 4 Sundays | Class `listAssignments(person_id, dates)` | 1 ([#37]) | Query `GSI1`: `gsi1pk = PERSON#<person_id>` and `gsi1sk BETWEEN :from AND :to` (see [Date windows](#date-windows)) |
| 3 | A teacher confirms or requests a substitute | Class `update(class, person, status)` | 1 ([#38]) | UpdateItem on the assignment's key, with a condition (see [The conditional write](#the-conditional-write)) |
| 4 | Seed teachers, classes and assignments | seed script | 1 ([#34]) | PutItem. A Put replaces the whole item, so running the script again resets every seeded assignment to `pending`. The script uses hard-coded keys rather than UUIDs to make this reset possible. First it deletes `PERSON#<user_id>` for each seeded account, in case the API gave that account a new Person while its seeded one was missing (pattern 10). |
| 5 | Every class and assignment for the next 4 Sundays | Class `listSchedule(dates)` | 2 ([#48]) | Query `GSI2`: `gsi2pk = SCHEDULE` and `gsi2sk BETWEEN :from AND :to`. Class Service works out covered, tentative and uncovered from the results |
| 6 | One class with everyone assigned to it | Class `assign()` and `reassign()` | 2 ([#48]) | Query: `pk = CLASS#<class_id>`, with `ConsistentRead` so an assignment made a moment ago counts |
| 7 | Everyone, to pick a teacher to assign | User `listPeople()` | 2 ([#48]) | Query `GSI1`: `gsi1pk = PEOPLE`. That sorts by role first, so User Service sorts the results by name |
| 8 | The leaders' contact details (email, and from Milestone 3 phone and `notify_by`) | User `listLeaders()` | 2 ([#47]) | Query `GSI1`: `gsi1pk = PEOPLE` and `begins_with(gsi1sk, "leader#")` |
| 9 | Add a person | User `create(name, email?)` | 2 ([#48], [#49]) | Query `ByEmail` first if there's an email (saved in lowercase), to refuse one someone already has, then PutItem a new teacher with `attribute_not_exists(pk)` |
| 10 | Give a new account its Person, on its first request | User `linkAccount(user_id, email, name)` | 2 ([#69], [#115]) | From [#115], Query `ByEmail` first. If a Person there already has this `user_id`, return it. If one has no `user_id`, UpdateItem `SET user_id` with `attribute_exists(pk) AND attribute_not_exists(user_id)`; if that condition fails, GetItem it with `ConsistentRead` and return it if this account linked it first. A Person with another account is never relinked. Otherwise ([#69]) PutItem a new teacher whose `person_id` is the `user_id`, with `attribute_not_exists(pk)`. If that fails, another request just made it, so GetItem it with `ConsistentRead` |
| 11 | Add a class | Class `createClass()` | 2 ([#48]) | Query `GSI2`: `gsi2pk = SCHEDULE` and `begins_with(gsi2sk, "<date>#")`, to refuse a name already on that date (ignoring letter case and spaces), then PutItem with `attribute_not_exists(pk)` |
| 12 | Assign a teacher to a class | Class `assign(class, person)` | 2 ([#48]) | Pattern 6 for the class and its assignments, to refuse a full class or someone already assigned, and GetItem the Person with `ConsistentRead` for the copied fields. Then TransactWriteItems: ConditionCheck that the class and the Person still exist, and Put the assignment as `pending` with `attribute_not_exists(pk)` |
| 13 | Replace one teacher with another | Class `reassign(class, from, to)` | 2 ([#48]) | Pattern 6 and a GetItem of the new Person, as in pattern 12. Then TransactWriteItems: Delete the old assignment with `attribute_exists(pk)`, ConditionCheck that the new Person still exists, and Put the new assignment as `pending` with `attribute_not_exists(pk)` |
| 14 | A leader records a response for someone | Class `update(class, person, status)` | 2 ([#49]) | The same UpdateItem as pattern 3; the API checks that the caller is a leader and takes the person from the path ([#113]) |
| 15 | A person chooses email or text | User `setNotifyBy(person, channel, phone?)` | 3 | UpdateItem on the Person's key, `SET notify_by` (and `phone`, `text_consent_at` when switching to text) with `attribute_exists(pk)`; the API checks that the caller is that person |
| 16 | A person's email, to tell them they were assigned to a class or taken off one | User `findById(person_id)` | 2 ([#48]) | GetItem on the Person's key, after pattern 12 or 13 saves the change |

### Date windows

"The next 4 Sundays" is today through 28 days from today, on the server's date ([#37]). Patterns 2 and 5 use:

- `:from` = today, for example `2026-11-15`
- `:to` = the last day followed by `~`, for example `2026-12-13~`

Sort keys start with the date, so `BETWEEN` compares them as strings. `~` sorts after `#`, digits and letters, so `2026-12-13#c1` is inside the window and `2026-12-14#c2` isn't.

## The conditional write

Confirming a lesson or requesting a substitute (pattern 3) is one UpdateItem:

```
Key:                 { pk: "CLASS#<class_id>", sk: "ASSIGN#<person_id>" }
UpdateExpression:    SET #status = :status, updated_at = :now
ConditionExpression: attribute_exists(pk)
ReturnValues:        ALL_NEW
```

- For a teacher's own response (pattern 3), `person_id` is always the caller's own, from the verified JWT and `findByUserId()`. It never comes from the request. For a leader recording one (pattern 14), it comes from the path of `PUT /classes/{class}/assignments/{person}`, which only leaders and admins can reach.
- **The condition is the permission check.** The assignment exists only if this person is assigned to this class. If they aren't, or a leader has just reassigned the class to someone else, DynamoDB rejects the write with `ConditionalCheckFailedException`, nothing changes, and the API returns 403 to a teacher ([#38]) or 404 to a leader ([#113]).
- **Without the condition**, UpdateItem would create the item if it didn't exist, so a teacher could assign themselves to any class, or bring back an assignment a leader had just removed.
- Sending the same status twice succeeds both times and leaves the same result, so a retry after an error is safe.
- The API trims and lowercases `status`, then checks that it's `confirmed` or `substitute requested` before the write (400 otherwise). It saves that canonical spelling.
- `ReturnValues: ALL_NEW` returns the saved item, and the API sends it back as the response. Reading it from `GSI1` instead could briefly show the old status, since indexes are eventually consistent (see [Limits](#limits)).
- `#status` stands in for `status` because `status` is a reserved word in DynamoDB expressions.
- The condition doesn't look at the date, so a past assignment can still be changed.

## Copied fields

To keep each screen to one Query, assignment items carry copies of `class_name` and `date` (from the class) and `person_name` (from the Person), and the date is part of their index keys. Whatever changes the original must update the copies in the same transaction:

- **A class is renamed or moved to another date:** Query `pk = CLASS#<class_id>` for its assignments and update each one, including `gsi1sk` and `gsi2sk` when the date changes.
- **A person is renamed:** Query `GSI1` for `PERSON#<person_id>` and update each assignment, and the Person's own `gsi1sk`.
- **A person's role changes:** update the Person's `gsi1sk`.

Milestones 1 and 2 have no screens for renaming, so for now this only matters to scripts that edit data.

## Limits

- **Email isn't unique in the database.** DynamoDB can't enforce a unique attribute in an index, so User Service checks `ByEmail` before adding a person or linking an account. Two leaders adding the same email at the same moment could still create a duplicate. With one presidency, we accept that.
- **Indexes are eventually consistent.** For a moment after a write, a Query on an index can miss it. `linkAccount()` returns the Person it linked or created, so the first request after sign-up doesn't depend on `ByUser` catching up.
- **One schedule partition.** Every class and assignment shares `gsi2pk = SCHEDULE`. One ward makes a few hundred items a year, far below where that matters.

## Billing

The table uses **on-demand capacity** (`PAY_PER_REQUEST`), so there's no capacity to plan and an idle development table costs nothing. At the ward's size (a few dozen people and a few hundred assignments a year) requests cost fractions of a cent a month, and storage is far under DynamoDB's 25 GB free tier. That's how the app meets the design goal of running cost near zero ([§2](design.md#2-goals-and-non-goals)).

[#33]: https://github.com/Sunday-School-Software/Sunday-School-Scheduler/issues/33
[#34]: https://github.com/Sunday-School-Software/Sunday-School-Scheduler/issues/34
[#36]: https://github.com/Sunday-School-Software/Sunday-School-Scheduler/issues/36
[#37]: https://github.com/Sunday-School-Software/Sunday-School-Scheduler/issues/37
[#38]: https://github.com/Sunday-School-Software/Sunday-School-Scheduler/issues/38
[#42]: https://github.com/Sunday-School-Software/Sunday-School-Scheduler/issues/42
[#47]: https://github.com/Sunday-School-Software/Sunday-School-Scheduler/issues/47
[#48]: https://github.com/Sunday-School-Software/Sunday-School-Scheduler/issues/48
[#49]: https://github.com/Sunday-School-Software/Sunday-School-Scheduler/issues/49
[#69]: https://github.com/Sunday-School-Software/Sunday-School-Scheduler/issues/69
[#113]: https://github.com/Sunday-School-Software/Sunday-School-Scheduler/issues/113
[#115]: https://github.com/Sunday-School-Software/Sunday-School-Scheduler/issues/115
