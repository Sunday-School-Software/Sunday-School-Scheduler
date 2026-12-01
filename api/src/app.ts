import express from "express";
import { assignmentsRouter } from "./routes/assignments.js";
import { authRouter } from "./routes/auth.js";
import { classesRouter } from "./routes/classes.js";
import { requireCaller } from "./routes/caller.js";
import { bodyErrorHandler } from "./routes/errors.js";
import { healthRouter } from "./routes/health.js";
import { meRouter } from "./routes/me.js";
import { peopleRouter } from "./routes/people.js";
import { scheduleRouter } from "./routes/schedule.js";
import type { AuthService } from "./services/auth.js";
import type { ClassService } from "./services/classes.js";
import type { EmailService } from "./services/email.js";
import type { UserService } from "./services/users.js";

export interface Services {
  auth: AuthService;
  users: UserService;
  classes: ClassService;
  email: EmailService;
}

// Builds the Express app without starting a server, so tests can use it directly.
// The settings in `env` are the ones the routes read themselves, such as APP_URL.
export function createApp(services: Services, env: Record<string, string | undefined> = process.env) {
  const app = express();
  app.use(express.json());

  // Public: anyone can call these.
  app.use("/api/health", healthRouter);
  app.use("/api", authRouter(services.auth));

  // Every /api route mounted after this needs a signed-in caller, and can read
  // their Person with callerOf(req).
  app.use("/api", requireCaller(services.auth, services.users));
  app.use("/api/me", meRouter());
  app.use("/api/assignments", assignmentsRouter(services, env));
  app.use("/api/schedule", scheduleRouter(services.classes));
  app.use("/api/classes", classesRouter(services.classes));
  app.use("/api/people", peopleRouter(services.users));

  app.use(bodyErrorHandler);

  return app;
}
