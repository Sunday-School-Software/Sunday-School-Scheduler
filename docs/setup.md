# Quick start

This guide takes you from a fresh clone to the app running on your machine, with the tests passing, in about 10 minutes. Everything runs locally: the database and sign-in run in Docker, so you don't need an AWS account.

When you're done:

- To work on the code, read the [development guide](development.md): every command, how the code is organized, how to write tests, and what CI runs.
- To put the app on a server in AWS, read the [deployment guide](deployment.md).

## Before you start

You need:

- [Git](https://git-scm.com/downloads)
- [Node.js](https://nodejs.org/) 20.19+, 22.13+, or 24+, which comes with npm. Run `node --version` to check. Versions 21 and 23 are not supported.
- [Docker](https://docs.docker.com/get-started/get-docker/), running. Run `docker info` to check.
- [curl](https://curl.se/download.html). It comes with macOS, most Linux distributions, and Windows 10 and later.

The commands are for a Unix shell, such as the one on macOS or Linux. On Windows, consider using [WSL](https://learn.microsoft.com/en-us/windows/wsl/install) or Git Bash.

### npm audit warnings

The current lockfiles report about 26 moderate advisories in each package, plus a critical `cross-spawn` advisory in each and a high `ws` advisory in `web`. These are in development dependencies; `npm audit --omit=dev` finds none in the packages the app runs with. Don't run `npm audit fix --force`: it can downgrade Jest or make other breaking changes. Counts and severities can change as npm's advisory database changes.

## Steps

1. **Get the code.** In a new terminal:

   ```sh
   git clone https://github.com/Sunday-School-Software/Sunday-School-Scheduler.git
   cd Sunday-School-Scheduler
   ```

   If you plan to open a pull request, [fork the repository](https://docs.github.com/en/pull-requests/collaborating-with-pull-requests/working-with-forks/fork-a-repo) first and clone your fork instead (see [the pull request process](../CONTRIBUTING.md#the-pull-request-process)).

2. **Start DynamoDB Local**, the app's database, in the same terminal, and leave it running:

   ```sh
   docker run --rm -p 8000:8000 amazon/dynamodb-local -jar DynamoDBLocal.jar -inMemory -sharedDb
   ```

   **Checkpoint:** it prints `Initializing DynamoDB Local with the following configuration:` and keeps running. It keeps the data in memory, so stopping it deletes the table and everything in it. To get them back, repeat steps 5 and 7.

3. **Start cognito-local**, which handles sign-in, in a new terminal, and leave it running:

   ```sh
   docker run --rm -p 9229:9229 -v sunday-school-cognito:/app/.cognito jagregory/cognito-local
   ```

   **Checkpoint:** it prints `Cognito Local running on http://0.0.0.0:9229`. It keeps the user pool and accounts in a Docker volume, so they're still there after you stop it.

4. **Install the API.** In a new terminal, from the repository's folder:

   ```sh
   cd api
   npm install
   cp .env.example .env
   ```

   **Checkpoint:** `npm install` ends with `added ... packages`. Its development-tool vulnerability warnings are described in the [npm audit note above](#npm-audit-warnings).

5. **Create the table**, in the same terminal:

   ```sh
   DYNAMODB_ENDPOINT=http://localhost:8000 DYNAMODB_TABLE=sunday-school-dev npm run db:create
   ```

   **Checkpoint:** it prints `Created table sunday-school-dev.`

6. **Create the user pool**, in the same terminal:

   ```sh
   COGNITO_ENDPOINT=http://localhost:9229 COGNITO_USER_POOL_NAME=sunday-school-dev npm run cognito:create
   ```

   **Checkpoint:** it prints the pool's ID, `COGNITO_USER_POOL_ID=local_...`, and the app client's, `COGNITO_CLIENT_ID=...`. If the pool is already there from an earlier run, it says so and prints the same IDs again.

7. **Fill in `api/.env` and load the seed data.** Open `api/.env` in an editor and set these lines. Use the two IDs step 6 printed, and choose a password for the two made-up accounts. cognito-local accepts any password, but Cognito in AWS needs at least 8 characters, with an uppercase letter, a lowercase letter, a number and a symbol, so use one like that:

   ```sh
   DYNAMODB_TABLE=sunday-school-dev
   DYNAMODB_ENDPOINT=http://localhost:8000
   COGNITO_USER_POOL_ID=local_...
   COGNITO_CLIENT_ID=...
   COGNITO_ENDPOINT=http://localhost:9229
   SEED_PASSWORD="<your password>"
   ```

   Keep the quotes around the password: without them, a `#` and everything after it is left out. Git ignores `api/.env`, so these stay out of commits. Then load the seed data:

   ```sh
   npm run seed
   ```

   **Checkpoint:** the last line is `Sign in as teacher.a@example.com or teacher.b@example.com, with SEED_PASSWORD as the password.`

8. **Start the API**, in the same terminal, and leave it running:

   ```sh
   npm run dev
   ```

   Then check it in a new terminal, from the repository's folder:

   ```sh
   curl http://localhost:3000/api/health
   ```

   **Checkpoint:** it prints `{"status":"ok"}`.

9. **Start the UI**, in the same terminal as the check:

   ```sh
   cd web
   npm install
   npm run dev
   ```

   **Checkpoint:** `npm install` ends with `added ... packages`; its development-tool vulnerability warnings are described in the [npm audit note above](#npm-audit-warnings). Then `npm run dev` prints `Local:   http://localhost:5173/`.

10. **Sign in.** Open http://localhost:5173 and sign in as `teacher.a@example.com` with your `SEED_PASSWORD`.

    **Checkpoint:** the dashboard opens with the heading **Your assignments** and lists Teacher A's Gospel Doctrine classes on the next 4 Sundays, each marked **Pending**. Click **Confirm** on one: it's marked **Confirmed**. `npm run seed` sets every class back to Pending.

11. **Run the tests.** In a new terminal, from the repository's folder:

    ```sh
    (cd api && npm test)
    (cd web && npm test)
    ```

    **Checkpoint:** both end with `Tests:` and every test passed. They don't need anything else running. A failure on a fresh clone, before you've changed anything, is worth [reporting](https://github.com/Sunday-School-Software/Sunday-School-Scheduler/issues/new/choose).

To try signing up, click **Sign up** on the sign-in screen. cognito-local doesn't send email: it prints the verification code in its terminal (step 3). It differs from Cognito in AWS in a few other ways; see [cognito-local](development.md#in-cognito-local).

## When a step fails

- **`node --version` prints 21, 23, or something older than 20.** The tools these projects use (ESLint, Jest and Vite) don't support those versions. Install Node.js 20.19+, 22.13+, or 24+ and try again.
- **`docker run` says it cannot connect to the Docker daemon, or permission denied.** Docker isn't running, or your user can't use it. Start Docker Desktop (or the Docker service on Linux) and try again. On Linux, follow Docker's [steps to run it without sudo](https://docs.docker.com/engine/install/linux-postinstall/).
- **`docker run` says the port is already allocated.** Something else is using port 8000 or 9229, often an earlier copy of the same container. `docker ps` lists the running containers; stop the old one with `docker stop <container ID>`.
- **`npm install` fails.** Check that you're in the right folder: the API and the UI each have their own `package.json`, so install from `api/` for the API and from `web/` for the UI. Then check `node --version` (above).
- **`npm install` finishes but reports vulnerability warnings.** These are the development-tool advisories described in the [npm audit note](#npm-audit-warnings). Don't run `npm audit fix --force`.
- **A command says `Couldn't connect to DynamoDB at http://localhost:8000` or `Couldn't connect to Cognito at http://localhost:9229`.** DynamoDB Local (step 2) or cognito-local (step 3) isn't running, or isn't on that port. Start it and run the command again.
- **`npm run seed` says the table doesn't exist.** DynamoDB Local forgets the table when it stops. Run step 5 again, then `npm run seed`.
- **`npm run seed` says `User Pool local_... not found`.** `COGNITO_USER_POOL_ID` in `api/.env` doesn't match the ID step 6 printed. Run step 6 again and copy the ID it prints.
- **The API stops with `EADDRINUSE` (address already in use) for port 3000.** Something is already listening on that port, often the API itself in another terminal. Stop that process, or run the API on another port with `PORT=4000 npm run dev`, and start the UI with `API_URL=http://localhost:4000 npm run dev` so it forwards `/api` there.
- **The health check says `Failed to connect`.** The API isn't running. Look in its terminal for the error it stopped on. If there is none, give it a few seconds and try again.
- **Signing in says `Something went wrong. Please try again.`** Look in the API's terminal. If it printed `Login failed:` and asks you to set `COGNITO_USER_POOL_ID` or `COGNITO_CLIENT_ID`, fill them in `api/.env` (step 7) and restart the API: it reads `api/.env` only when it starts. If it printed `Couldn't connect to Cognito`, start cognito-local (step 3). If it printed nothing, the request never reached the API: check that the API is running (step 8).
- **Signing in says `Wrong email or password.`** The password doesn't match the last `npm run seed`, or the API was started before you edited `api/.env`. Restart the API, and run `npm run seed` again if that doesn't fix it. cognito-local treats letter case in the email as significant, so type it in lowercase.
- **The dashboard is empty after signing in.** DynamoDB Local was restarted after `npm run seed`, so the table is new and empty. Run step 5, then `npm run seed`, then sign in again.
- **Something else.** See [When things go wrong](development.md#when-things-go-wrong) in the development guide, or [open an issue](https://github.com/Sunday-School-Software/Sunday-School-Scheduler/issues/new/choose).
