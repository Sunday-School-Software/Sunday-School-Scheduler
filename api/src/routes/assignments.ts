import { Router } from "express";
import { assignmentWindow } from "../dates.js";
import { DatabaseUnavailableError } from "../db/client.js";
import {
  isResponseStatus,
  RESPONSE_STATUSES,
  type Assignment,
  type ClassService,
} from "../services/classes.js";
import type { EmailService } from "../services/email.js";
import type { UserService } from "../services/users.js";
import { logFailure } from "./auth.js";
import { callerOf } from "./caller.js";

type Env = Record<string, string | undefined>;

const shortDate = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: "UTC" });

// A name on one line, so it can't break the subject line.
const oneLine = (text: string) => text.replace(/\s+/g, " ").trim();

// "Teacher A confirmed Gospel Doctrine on Nov 22". The date is a day on the
// calendar, so it's formatted in UTC, where midnight on that day stays that day.
function responseSentence(teacherName: string, assignment: Assignment): string {
  const action = assignment.status === "confirmed" ? "confirmed" : "requested a substitute for";
  const date = shortDate.format(new Date(`${assignment.date}T00:00:00Z`));
  return `${oneLine(teacherName)} ${action} ${oneLine(assignment.className)} on ${date}`;
}

// Design §4, step 6: emails every leader that has an email address about the
// response. Returns whether anyone was emailed. It never throws, because the
// response is already saved by now, and the teacher should hear that it was.
async function notifyLeaders(
  users: UserService,
  email: EmailService,
  teacherName: string,
  assignment: Assignment,
  env: Env,
): Promise<boolean> {
  try {
    const leaders = await users.listLeaders();
    const addresses = [...new Set(leaders.flatMap((leader) => (leader.email ? [leader.email] : [])))];
    if (addresses.length === 0) {
      console.error("Emailing the leaders failed: no leader has an email address.");
      return false;
    }

    const sentence = responseSentence(teacherName, assignment);
    // APP_URL is read on each call, like EMAIL_FROM. Without it, the email
    // still goes out, just without the link.
    const appUrl = env.APP_URL?.trim();
    const message = appUrl ? `${sentence}.\n\nOpen Sunday School Scheduler: ${appUrl}\n` : `${sentence}.\n`;
    await email.email(addresses, sentence, message);
    return true;
  } catch (err) {
    logFailure("Emailing the leaders", err);
    return false;
  }
}

export interface AssignmentServices {
  classes: ClassService;
  users: UserService;
  email: EmailService;
}

// Mount after requireCaller().
export function assignmentsRouter(services: AssignmentServices, env: Env = process.env): Router {
  const { classes: classService, users, email } = services;
  const router = Router();

  // The caller's own assignments for the next 4 Sundays (design §4, steps 2-3).
  // The person always comes from the verified token, never from the request.
  router.get("/", async (req, res) => {
    try {
      const assignments = await classService.listAssignments(
        callerOf(req).personId,
        assignmentWindow(new Date()),
      );
      res.json({ assignments });
    } catch (err) {
      logFailure("Listing assignments", err);
      res
        .status(err instanceof DatabaseUnavailableError ? 503 : 500)
        .json({ error: "Something went wrong. Please try again." });
    }
  });

  // The caller confirms their assignment or asks for a substitute, and the
  // leaders are emailed (design §4, steps 4-7). Only their own: the person
  // comes from the token, and a class they aren't assigned to gets 403 without
  // anything being written or sent. If the email fails, the response is still
  // saved, so it's 200 with notified: false.
  router.put("/:classId", async (req, res) => {
    const { status } = (req.body ?? {}) as { status?: unknown };
    const normalized = typeof status === "string" ? status.trim().toLowerCase() : undefined;
    if (!isResponseStatus(normalized)) {
      res.status(400).json({
        error: `Status must be ${RESPONSE_STATUSES.map((s) => `"${s}"`).join(" or ")}.`,
      });
      return;
    }

    const caller = callerOf(req);
    let assignment;
    try {
      assignment = await classService.update(req.params.classId, caller.personId, normalized);
    } catch (err) {
      logFailure("Updating an assignment", err);
      res
        .status(err instanceof DatabaseUnavailableError ? 503 : 500)
        .json({ error: "Something went wrong. Please try again." });
      return;
    }
    if (!assignment) {
      res.status(403).json({ error: "You're not assigned to that class." });
      return;
    }

    const notified = await notifyLeaders(users, email, caller.name, assignment, env);
    res.json({ assignment, notified });
  });

  return router;
}
