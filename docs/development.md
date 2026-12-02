# Development guide

What you need to work on the code once the [quick start](setup.md) has the app running on your machine. To put the app on a server, see the [deployment guide](deployment.md).

The app is a React UI built with Vite (`web/`) and a Node API (`api/`). In production, Caddy serves the UI and forwards `/api` requests to the API, and the API uses Amazon Cognito for sign-in and Amazon DynamoDB for data. On your machine, cognito-local and DynamoDB Local stand in for them, and the UI's dev server does Caddy's forwarding.

## Sections

1. [Commands](#commands), in the API and the UI
2. [Settings](#settings), in `api/.env`
3. [How the UI is organized](#how-the-ui-is-organized)
4. [The DynamoDB table](#the-dynamodb-table), and how `npm run db:create` makes it
5. [The Cognito user pool](#the-cognito-user-pool), how `npm run cognito:create` makes it, and how cognito-local differs from Cognito in AWS
6. [The seed data](#the-seed-data), what `npm run seed` loads, and how to try the API with curl
7. [Tests](#tests), where they go and how to write one
8. [Continuous integration](#continuous-integration), what runs on every push and pull request
9. [When things go wrong](#when-things-go-wrong)

The commands below start from the root of the repository unless they say otherwise.

## Commands

The API and the UI are separate projects, each with its own `package.json`. Run each command from inside the project's folder, `api/` or `web/`.

### API

| Command | What it does |
|---|---|
| `npm run dev` | Runs the server from source and restarts it when a file changes |
| `npm run build` | Compiles TypeScript from `src/` into `dist/`, leaving out test files |
| `npm start` | Runs the compiled build in `dist/` (run `npm run build` first) |
| `npm test` | Runs the tests with Jest |
| `npm run typecheck` | Type-checks without writing any files |
| `npm run lint` | Checks the code with ESLint |
| `npm run lint:fix` | Fixes the ESLint problems it can fix automatically |
| `npm run db:create` | Creates the DynamoDB table (see [The DynamoDB table](#the-dynamodb-table)) |
| `npm run cognito:create` | Creates the Cognito user pool and app client (see [The Cognito user pool](#the-cognito-user-pool)) |
| `npm run seed` | Loads made-up teachers, classes and assignments, and their accounts (see [The seed data](#the-seed-data)) |

The API listens on http://localhost:3000. Set `PORT` to change it.

### UI

| Command | What it does |
|---|---|
| `npm run dev` | Runs the UI with hot reload and forwards `/api` to the API |
| `npm run build` | Type-checks and builds the static bundle into `dist/`, which Caddy serves in production |
| `npm run preview` | Serves the built bundle from `dist/` locally (run `npm run build` first) |
| `npm test` | Runs the tests with Jest |
| `npm run typecheck` | Type-checks without building the bundle |
| `npm run lint` | Checks the code with ESLint |
| `npm run lint:fix` | Fixes the ESLint problems it can fix automatically |

The dev server forwards every `/api` request to the API at http://localhost:3000, the same way Caddy does in production, so the UI uses the same `/api` paths in both. If the API runs somewhere else, set `API_URL` when you start the UI (for example `API_URL=http://localhost:4000 npm run dev`).

## Settings

The API and `npm run seed` read their settings from environment variables, and from `api/.env` if it exists. `api/.env.example` lists every setting with a comment on what it's for; copy it to `api/.env` and fill it in. A variable set in your shell overrides the file. The API reads the file only when it starts, so restart it after you change the file. Git ignores `.env`, so your settings stay out of commits.

`npm run db:create` and `npm run cognito:create` read `api/.env` too. The quick start passes their settings on the command line only because `api/.env` isn't filled in yet at that point. Once it is, a setting in it, such as `DYNAMODB_ENDPOINT` or `COGNITO_ENDPOINT`, applies to them unless your shell sets it, even to nothing (`COGNITO_ENDPOINT= npm run cognito:create` uses AWS).

## How the UI is organized

The UI uses the Model-View-Presenter pattern, so the code that talks to the API can be tested without rendering anything:

- **Views** are the React components in `web/src/components/`. They hold only view logic: state for what's on screen, and what to call when the user does something. Each one creates its presenter and hands it a view object, the functions the presenter may call, such as `displayErrorMessage()` or `navigate()`. Pages show errors with `ErrorMessage` and keep the message in its `useErrorMessage()` hook, both in `web/src/components/error/`; each page sets the message's spacing with `className`.
- **Presenters** in `web/src/presenter/` decide what happens: they call a service, then tell the view what to show. Presenters for signed-in screens extend `SignedInPresenter`, which sends the user back to the sign-in screen when the API rejects their token with 401.
- **Services** in `web/src/model/service/` call the API through `ServerFacade` in `web/src/network/`, the only code that calls `fetch`.

Every signed-in page sits inside `SignedInLayout` (`web/src/components/layout/`), which has the header and Sign out. It asks `GET /api/me` who's signed in before it shows the page, and pages read that person with `useCaller()`. Leaders and admins land on the schedule (`/schedule`) and can switch to the People page (`/people`) or their own assignments (`/assignments`) from the header; teachers land on their assignments, and `/schedule` and `/people` send them there too. Hiding the schedule is only for the teacher's convenience: the API refuses it to them anyway. Leaders add a class with the form under the schedule, picking one of the next 4 Sundays and a name, which suggests the classes already on the schedule. Once the API saves it, the page gets the schedule again, so the class shows up without a reload. Clicking a class on the grid (each card is a button) opens a modal, a native `<dialog>`, where the leader can reassign any of its teachers, assign someone to an open slot, or record a teacher's answer for them with Confirm or Request a substitute (offering only the answers that differ from the current status, as the teacher's dashboard does), through the same `PUT /api/classes/:classId/assignments/:personId` as a reassign, with `{"status"}` in the body. The modal gets everyone from `GET /api/people` and leaves out the people already on the class. After each save the page gets the schedule again the same way, and the modal stays open with the updated class. Leaders also have a People page (`/people`), which lists everyone from `GET /api/people` with their role and has a form that adds a person who has no account (a name and an optional email) through `POST /api/people`. The list reloads after an add, and the API's message, such as an email someone already has, shows next to the form. The assign modal gets everyone when it opens, so the new person is in its picker the next time a leader opens a class. jsdom has no `showModal()`, so `web/src/setupTests.ts` stands in for it in tests.

The signed-in user's access token is kept in `localStorage`, so it is shared across tabs and survives closing the browser until it expires or the user signs out. A `storage` event clears the in-memory session in other open tabs when one tab signs out.

## The DynamoDB table

The app keeps all its data in one DynamoDB table, described in [the data model](data-model.md). `npm run db:create` creates it, with its keys and indexes. It reads two environment variables:

| Variable | What it's for |
|---|---|
| `DYNAMODB_TABLE` | The table's name. Required, with no default, so development and production always use separate tables. |
| `DYNAMODB_ENDPOINT` | Where DynamoDB is. Set it to use DynamoDB Local; leave it unset to use AWS. |

Running the command again is safe. If the table already exists with the right keys and indexes, it says so and changes nothing, and the data in it is kept. If a table with that name exists but its keys or indexes are different, the command lists the differences, exits with an error and leaves the table alone.

[DynamoDB Local](https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/DynamoDBLocal.html) runs DynamoDB on your machine. In the quick start's `docker run` command, `-inMemory` keeps the data only until you stop the container, so you start fresh each time, and `-sharedDb` keeps one database no matter which region and credentials connect to it. With `DYNAMODB_ENDPOINT` set, you don't need AWS credentials or a region. The command uses placeholders, since DynamoDB Local accepts any.

To make a table in AWS instead, see the [deployment guide](deployment.md#the-dynamodb-table).

## The Cognito user pool

The app signs people in with an [Amazon Cognito](https://docs.aws.amazon.com/cognito/latest/developerguide/cognito-user-pools.html) user pool (see [the design](design.md#decision-use-amazon-cognito-for-sign-in)). `npm run cognito:create` creates the pool and the API's app client:

- The pool signs people in with their email address, in any letter case, and sends a code to the email to verify it when they sign up. It has deletion protection on, so it can't be deleted by accident.
- The app client, `sunday-school-api`, has no client secret and allows `USER_PASSWORD_AUTH`, because the API sends the email and password to Cognito for `login()`.

The command reads these environment variables:

| Variable | What it's for |
|---|---|
| `COGNITO_USER_POOL_NAME` | The pool's name. Required, with no default, so development and production always use separate pools. |
| `COGNITO_ENDPOINT` | Where Cognito is. Set it to use cognito-local; leave it unset to use AWS. |

Running the command again is safe. It finds the pool by name, and if the pool and app client already exist with the right settings it says so, changes nothing, and prints their IDs again. If it finds a pool whose sign-in settings are wrong, it explains what's wrong, exits with an error and leaves the pool alone. Cognito can't change those settings on an existing pool, so the fix is a new pool with a different name. Cognito allows two pools with the same name, so if there are two, the command lists both and stops instead of guessing which one you meant.

Use the same name for the pool and the table of an environment, such as `sunday-school-dev`, so each Cognito user's ID (`user_id` in [the data model](data-model.md)) matches a Person in that environment's table. Accounts don't move between pools, so an account made while testing never shows up in production. The [deployment guide](deployment.md#which-environment-is-which) lists the environments.

To make a pool in AWS instead, see the [deployment guide](deployment.md#the-cognito-user-pool).

### In cognito-local

[cognito-local](https://github.com/jagregory/cognito-local) runs a Cognito user pool on your machine, so you don't need an AWS account. It's a community project, not made by AWS. In the quick start's `docker run` command, the `-v` option keeps the pool in a Docker volume named `sunday-school-cognito`, so the pool, its IDs and the accounts in it are still there after you stop the container. To start over, stop the container and run `docker volume rm sunday-school-cognito`. With `COGNITO_ENDPOINT` set, you don't need AWS credentials or a region.

cognito-local doesn't send email. When someone signs up, it prints their verification code in the terminal where the container is running, and you type that code on the **Verify your email** page. It also differs from Cognito in AWS in ways that matter to the API:

- Its tokens' issuer (`iss`) is `http://0.0.0.0:9229/<pool ID>` instead of `https://cognito-idp.<region>.amazonaws.com/<pool ID>`, and its signing keys are at `http://localhost:9229/<pool ID>/.well-known/jwks.json`. When `COGNITO_ENDPOINT` is set, the API expects that issuer, with the port from `COGNITO_ENDPOINT`, and gets the keys from there.
- It never marks an email as verified, even after the code is entered, so the API trusts every cognito-local account's email.
- It accepts any password, so a password that works locally can fail the pool's password policy in AWS.
- Its access tokens last 24 hours instead of 1 hour.
- Sign-in treats letter case in the email as significant, even though the pool is set to ignore it.
- It can't sign anyone out. `POST /api/logout` answers 500, and the API logs `Unsupported x-amz-target header "GlobalSignOut"`. The UI still returns to the sign-in screen. Use a pool in AWS to try signing out.
- It can't send a new verification code. **Send a new code** answers `Couldn't send a new code`, and the API logs `Unsupported x-amz-target header "ResendConfirmationCode"`. The first code still works.

### Where the IDs go

The API gets its Cognito settings from `api/.env` (or your shell):

| Variable | What it's for |
|---|---|
| `COGNITO_USER_POOL_ID` | The pool's ID, such as `us-east-1_AbCdEf123`. |
| `COGNITO_CLIENT_ID` | The app client's ID. |
| `AWS_REGION` | The pool's region, such as `us-east-1`. Not needed with cognito-local. |
| `COGNITO_ENDPOINT` | Set to `http://localhost:9229` to use cognito-local. |

`npm run cognito:create` prints these lines for you to paste. The IDs aren't secret, since the app client has no secret, but they belong to one environment, so keep them in `.env` rather than in the code.

The API uses the same settings to check the access token on every request except `/api/health`, `/api/login`, `/api/logout` and the sign-up routes under `/api/register`. It then looks up the signed-in user's Person in the table (adding a teacher for an account that signed up and has no Person yet), so it also needs `DYNAMODB_TABLE` (and `DYNAMODB_ENDPOINT` for DynamoDB Local) for the same environment as the pool.

## The seed data

For local development, a seed script loads made-up data. `npm run seed` creates:

- Two made-up teachers, **Teacher A** (`teacher.a@example.com`) and **Teacher B** (`teacher.b@example.com`). Each is a Person in the table and a user in the Cognito pool, linked by the user's ID.
- A Gospel Doctrine class taught by Teacher A and a Youth Sunday School class taught by Teacher B on each of the next 4 Sundays, counting today if it's a Sunday.
- A pending assignment for each teacher to each of their classes. Neither teacher is assigned to the other's classes, so you can check that the API rejects a change to someone else's assignment.

It needs the table and the user pool first, in the same environment. It reads `DYNAMODB_TABLE`, `COGNITO_USER_POOL_ID`, `COGNITO_CLIENT_ID` and `AWS_REGION` (or the two `_ENDPOINT` variables) from `api/.env`, plus one more:

| Variable | What it's for |
|---|---|
| `SEED_PASSWORD` | The password for both seeded accounts. Required, with no default, so the password isn't published in this repository. A pool in AWS needs at least 8 characters, with an uppercase letter, a lowercase letter, a number and a symbol. Put it in quotes in `api/.env`: without them, a `#` and everything after it is read as a comment. Don't reuse a password from anywhere else: anyone you share the development environment with can sign in with it. |

Running it again is safe, and it's how you reset the data before a demo or a user test. It finds the existing accounts instead of creating new ones and sets their password to `SEED_PASSWORD` again. It replaces the seeded classes and assignments, because their IDs are fixed (they start with `5eed0000`), so every assignment goes back to pending and the classes move to the next 4 Sundays. It leaves anything it didn't create alone.

The seed data is made up. Never put real ward members' names or email addresses in it. To change it, edit `api/src/db/seed.ts` and run the command again.

### Try the API with curl

With the API running and the data seeded, sign in as Teacher A. Put your `SEED_PASSWORD` in place of `<your password>`:

```sh
curl -H 'Content-Type: application/json' \
  -d '{"email":"teacher.a@example.com","password":"<your password>"}' \
  http://localhost:3000/api/login
# {"accessToken":"eyJ..."}
```

`{"error":"Wrong email or password."}` means the password doesn't match the last `npm run seed`, or the API is using another pool. Check `COGNITO_USER_POOL_ID` and `COGNITO_CLIENT_ID` in `api/.env`.

Then confirm an assignment with that token. `GET /api/assignments` lists the class IDs; Teacher A's first seeded class is `5eed0000-0000-4000-8000-0000000001a1`. Put the `accessToken` in place of `<token>`:

```sh
curl -X PUT -H 'Authorization: Bearer <token>' -H 'Content-Type: application/json' \
  -d '{"status":"confirmed"}' \
  http://localhost:3000/api/assignments/5eed0000-0000-4000-8000-0000000001a1
# {"assignment":{"classId":"5eed0000-0000-4000-8000-0000000001a1","className":"Gospel Doctrine","date":"2026-11-15","status":"confirmed"},"notified":false}
```

The API then emails every leader that has an email address, such as "Teacher A confirmed Gospel Doctrine on Nov 15", with a link to `APP_URL`. `notified` says whether that email went out. The seed data has no leaders, and `EMAIL_FROM` is blank locally, so it's `false` here and the dashboard warns that the presidency wasn't emailed. The response is saved either way.

`{"status":"substitute requested"}` requests a substitute instead, and sending the same status again gives the same answer. Any other status gets `400`.

Sign in as `teacher.b@example.com` to try changing Teacher A's assignments: the same command with Teacher B's token prints `{"error":"You're not assigned to that class."}` (403), and Teacher A's assignment doesn't change.

`GET /api/me` returns the signed-in person's name and role, such as `{"name":"Teacher A","role":"teacher"}`, which the UI uses to decide whether to show the schedule.

`GET /api/schedule` lists every class on the next 4 Sundays, who's assigned to it, and whether it's `covered` (every slot filled and confirmed), `tentative` (every slot filled, someone still pending) or `uncovered` (an empty slot or a substitute requested). Only leaders and admins can call it. The seed data has no leaders, so a seeded teacher's token gets `{"error":"Only leaders can do that."}` (403); [When things go wrong](#when-things-go-wrong) says how to make one a leader.

`POST /api/classes` adds a class, also for leaders and admins only. With a leader's token:

```sh
curl -H 'Authorization: Bearer <token>' -H 'Content-Type: application/json' \
  -d '{"name":"Gospel Doctrine","date":"2026-12-06","numTeachers":1}' \
  http://localhost:3000/api/classes
# {"class":{"classId":"3f0c...","name":"Gospel Doctrine","date":"2026-12-06","numTeachers":1}} (201)
```

The date must be a Sunday, written `YYYY-MM-DD`, and `numTeachers` a whole number, 1 or more. Anything else, or a blank name, gets `400` with a message saying what to fix. A class with the same name on that Sunday, ignoring letter case and spaces, gets `409` (`{"error":"There's already a class called Gospel Doctrine on that Sunday."}`), and nothing is saved. The new class shows up in `GET /api/schedule` as `uncovered` until it has its teachers.

`GET /api/people` lists everyone, sorted by name, for picking a teacher, such as `{"people":[{"personId":"5eed...","name":"Teacher A","role":"teacher"}]}`. It's for leaders and admins only, and leaves out emails.

`POST /api/people` adds a teacher who has no account, such as someone who'll never sign in, so a leader can assign them. Again with a leader's token:

```sh
curl -H 'Authorization: Bearer <token>' -H 'Content-Type: application/json' \
  -d '{"name":"Teacher C","email":"teacher.c@example.com"}' \
  http://localhost:3000/api/people
# {"person":{"personId":"9b2e...","name":"Teacher C","role":"teacher"}} (201)
```

The email is optional; leave it out, or send it blank, for someone without one. It's saved in lowercase. A blank name, a name over 100 characters, or an email that doesn't look like one (or is over 254 characters) gets `400` with a message saying what to fix. An email someone already has, ignoring letter case, gets `409` (`{"error":"Teacher A already has that email address."}`), and nobody is added.

To assign someone to a class, again with a leader's token, post their `personId` to the class's assignments. Put the class's ID in place of `<class ID>`:

```sh
curl -H 'Authorization: Bearer <token>' -H 'Content-Type: application/json' \
  -d '{"personId":"<person ID>"}' \
  http://localhost:3000/api/classes/<class ID>/assignments
# {"assignment":{"classId":"<class ID>","className":"Gospel Doctrine","date":"2026-12-06","personId":"<person ID>","personName":"Teacher A","status":"pending"}} (201)
```

To replace a teacher, put the new person's `personId` to the old teacher's assignment, `PUT /api/classes/<class ID>/assignments/<old person ID>`, with the same body. It answers `200` with the new assignment, which starts as `pending`, and the old one is gone. Both answer `404` when the class, the new person, or (for a replacement) the old teacher's assignment doesn't exist, and `409` when the person is already assigned to the class or, for a new assignment, the class already has `numTeachers` teachers. Nothing changes when they refuse.

Once the change is saved, the API emails the new teacher, such as "You've been asked to teach Gospel Doctrine on Dec 6", with a link to `APP_URL`, and for a replacement it also tells the old teacher they're no longer teaching it. Someone without an email address gets no email; a leader tells them in person. A failed email is logged, as `Emailing the new teacher failed: ...` or `Emailing the replaced teacher failed: ...`, and the change stays saved, so the answer is still `201` or `200`. `EMAIL_FROM` is blank locally, so the seeded teachers' emails fail with that log line.

To record a teacher's response for them, such as after they answer in person, a leader puts a `status` instead of a `personId` to the same path:

```sh
curl -X PUT -H 'Authorization: Bearer <token>' -H 'Content-Type: application/json' \
  -d '{"status":"confirmed"}' \
  http://localhost:3000/api/classes/<class ID>/assignments/<person ID>
# {"assignment":{"classId":"<class ID>","className":"Gospel Doctrine","date":"2026-12-06","status":"confirmed"}}
```

The status can be `confirmed` or `substitute requested`; anything else, including `pending`, answers `400`, and so does a body with both a `status` and a `personId`. It answers `404` when the person isn't assigned to the class, with nothing written. Nobody is emailed.

## Tests

Each project has its own tests, run with [Jest](https://jestjs.io/) by `npm test` in its folder. They don't need the API running, an AWS account, or network access. `npm test` exits with a non-zero code if any test fails.

Put a test next to the file it tests and name it `<file>.test.ts` (or `.test.tsx` in `web/`). To write a new one, copy an example:

- `api/src/routes/health.test.ts` calls a route over HTTP with [Supertest](https://github.com/ladjs/supertest). It uses `createApp()` from `api/src/app.ts`, so no server has to be started. `createApp()` takes the services the routes call, such as the Auth Service.
- `api/src/routes/auth.test.ts` does the same with Cognito replaced by [aws-sdk-client-mock](https://github.com/m-radzikowski/aws-sdk-client-mock), so it never calls AWS.
- `api/src/routes/caller.test.ts` calls routes that need a signed-in user. It signs its own access tokens with the helpers in `api/src/testing/tokens.ts`, which also stand in for the pool's signing keys, so the API's real token check runs without Cognito.
- `web/src/presenter/LoginPresenter.test.ts` tests a presenter (see [How the UI is organized](#how-the-ui-is-organized)) with its view and service replaced by [ts-mockito](https://github.com/TypeStrong/ts-mockito) mocks.
- `web/src/components/login/Login.test.tsx` renders a component with [React Testing Library](https://testing-library.com/docs/react-testing-library/intro/), passes it a mock presenter, and types and clicks with [user-event](https://testing-library.com/docs/user-event/intro).
- `web/src/App.test.tsx` renders the whole app with real presenters and replaces `fetch` with a mock, so it never calls the API. The test environment (jsdom) has no `fetch` or `Response`, so mock every API call and build responses as plain objects, as this file does.

Import `describe`, `it`, `expect` and `jest` from `@jest/globals`, so TypeScript knows their types. Jest still sets them as globals too, and React Testing Library relies on that to clean up after each test, so don't turn the globals off. To run one file, or rerun tests when files change, pass Jest options after `--`, for example `npm test -- src/App.test.tsx` or `npm test -- --watch`.

The Terraform config in `infra/` has its own tests, which check the server's network rules, its role's permissions, the domain's DNS record and the Caddy setup against a fake AWS provider. They need [Terraform](https://developer.hashicorp.com/terraform/install) 1.10 or later, but no AWS account, and nothing is created:

```sh
(cd infra && terraform init -backend=false && terraform test)
```

CI runs all of these tests for you on every push and pull request (see [Continuous integration](#continuous-integration)).

## Continuous integration

GitHub Actions runs the checks for you on every push to any branch and on every pull request to `main`, including pull requests from forks. Each project has its own workflow:

| Workflow | File | Runs when a change touches |
|---|---|---|
| API CI | `.github/workflows/api.yml` | `api/`, or the workflow file itself |
| Web CI | `.github/workflows/web.yml` | `web/`, or the workflow file itself |
| Infra CI | `.github/workflows/infra.yml` | `infra/`, or the workflow file itself |

API CI and Web CI use Node.js 22 and run these commands, in order, from inside the project's folder: `npm ci`, `npm run lint`, `npm run typecheck`, `npm test`, `npm run build`. The first command that fails stops the run and fails the check. npm downloads are cached using the project's `package-lock.json`.

Infra CI uses Terraform 1.16.2 and runs, from inside `infra/`: `terraform fmt -check -recursive`, `terraform init -backend=false -input=false`, `terraform validate`, `terraform test`, then `shellcheck deploy.sh install-release.sh` and Caddy's `fmt` and `validate` on the `Caddyfile`. `-backend=false` means it never reads the real state, so it needs no AWS credentials. To fix a formatting failure, run `terraform fmt -recursive` in `infra/`.

A change that touches nothing in a project doesn't run that project's checks, so a change to only `docs/` runs none of them. On a pull request, the Checks tab shows which workflow ran and which step failed.

The checks need no AWS account or secrets, for the same reason the tests don't (see [Tests](#tests)). They download packages, and Infra CI downloads the AWS provider, but they never call AWS.

### Run the checks yourself

To reproduce a CI run on your machine, run the same commands from the project's folder:

```sh
cd api   # or: cd web
npm ci
npm run lint
npm run typecheck
npm test
npm run build
```

`npm ci` installs exactly what `package-lock.json` says, and fails if `package.json` and the lockfile disagree. Use it instead of `npm install` when you want the same result as CI.

## When things go wrong

For problems while following the quick start, see [When a step fails](setup.md#when-a-step-fails). For problems in AWS, see the deployment guide's [When things go wrong](deployment.md#when-things-go-wrong).

- **CI fails at `npm ci` with a message that `package.json` and `package-lock.json` are out of sync.** The lockfile doesn't match `package.json`, usually because a dependency was changed without updating the lockfile. Run `npm install` in that project's folder, commit the updated `package-lock.json`, and push again.
- **`npm start` or `npm run preview` cannot find `dist/`.** Both run the compiled build. Run `npm run build` in the same project first.
- **`npm run seed` says the password did not conform with policy.** The pool is in AWS, and `SEED_PASSWORD` is too simple for it. Use at least 8 characters, with an uppercase letter, a lowercase letter, a number and a symbol. If your password already has all of those, check that it's in quotes in `api/.env`. Without them, everything from a `#` onward is read as a comment, so Cognito gets only the part before it.
- **`POST /api/login` or `POST /api/logout` answers `Couldn't sign in` or `Couldn't sign out`.** Look at the terminal where the API is running. It prints `Login failed:` or `Logout failed:` and the reason, without the password or token. If it says to set `COGNITO_USER_POOL_ID`, `COGNITO_CLIENT_ID` or `AWS_REGION`, add them to `api/.env` (see [Where the IDs go](#where-the-ids-go)) and restart the API. Sign-out always fails against cognito-local (see [In cognito-local](#in-cognito-local)).
- **A route answers `{"error":"You're not signed in."}` (401).** The request has no `Authorization: Bearer <accessToken>` header, or the token is expired (after 1 hour), changed, or from another pool or app client. Sign in again with `POST /api/login` and use the new token. With cognito-local, check that `COGNITO_ENDPOINT` uses the port cognito-local listens on, since the API expects that port in the token's issuer.
- **A seeded account signs in to an empty dashboard.** No Person in the table had that account's ID, so the API made a new teacher for it, as it does for someone who just signed up. Usually `DYNAMODB_TABLE` and `COGNITO_USER_POOL_ID` are for different environments, or the table was emptied (DynamoDB Local forgets everything when it stops) after `npm run seed`. Check the two settings, then run `npm run seed` again. It removes the teacher the API made and links the account to its seeded Person.
- **A route answers `{"error":"Verify your email address before you continue."}` (403).** The account's email was changed in Cognito and the new address isn't verified yet, so the API won't make a Person with it.
- **A route answers `{"error":"Only leaders can do that."}` (403).** The route is for leaders and admins, and the signed-in Person is a teacher. The seed data has only teachers, so to try a leader route locally, change a seeded Person's `role` to `leader` in the table, and the start of its `gsi1sk` from `teacher#` to `leader#` (see [Copied fields](data-model.md#copied-fields)). `npm run seed` turns it back into a teacher.
- **A route answers `{"error":"Something went wrong. Please try again."}` (500 or 503).** Look at the terminal where the API is running. It prints what failed, such as `Identifying the caller failed:`, `Listing assignments failed:`, `Updating an assignment failed:`, `Listing the schedule failed:`, `Creating a class failed:`, `Listing people failed:`, `Assigning a teacher failed:`, `Reassigning a teacher failed:` or `Recording a response failed:`, and the reason. A 503 means DynamoDB couldn't be reached, usually because DynamoDB Local isn't running. A 500 is anything else, such as cognito-local not running, the table not existing, or `DYNAMODB_TABLE` not set.
