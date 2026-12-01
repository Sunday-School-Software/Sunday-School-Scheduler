import { Router, type Request, type Response } from "express";
import { isSunday } from "../dates.js";
import { DatabaseUnavailableError } from "../db/client.js";
import {
  AssignmentError,
  DuplicateClassError,
  isResponseStatus,
  RESPONSE_STATUSES,
  type AssignmentProblem,
  type Class,
  type ClassAssignment,
  type ClassService,
} from "../services/classes.js";
import type { EmailService } from "../services/email.js";
import type { UserService } from "../services/users.js";
import { logFailure } from "./auth.js";
import { requireLeader } from "./caller.js";
import { appLink, dayOf, oneLine } from "./emailText.js";

type Env = Record<string, string | undefined>;

// The class a request body describes, or the message to send back with 400.
function classDetailsFrom(body: unknown): Omit<Class, "classId"> | { error: string } {
  const { name, date, numTeachers } = (body ?? {}) as { name?: unknown; date?: unknown; numTeachers?: unknown };

  const trimmedName = typeof name === "string" ? name.trim() : "";
  if (!trimmedName) {
    return { error: "Give the class a name." };
  }
  if (typeof date !== "string" || !isSunday(date)) {
    return { error: "The date must be a Sunday, written YYYY-MM-DD." };
  }
  if (typeof numTeachers !== "number" || !Number.isSafeInteger(numTeachers) || numTeachers < 1) {
    return { error: "The number of teachers must be a whole number, 1 or more." };
  }
  return { name: trimmedName, date, numTeachers };
}

// The ID of the person a request body names, or undefined if it names none.
function personIdFrom(body: unknown): string | undefined {
  const { personId } = (body ?? {}) as { personId?: unknown };
  return typeof personId === "string" && personId !== "" ? personId : undefined;
}

type ReassignParams = { classId: string; personId: string };

const PROBLEM_STATUSES: Record<AssignmentProblem, number> = {
  "no class": 404,
  "no person": 404,
  "not assigned": 404,
  "already assigned": 409,
  full: 409,
};

interface TeacherEmail {
  subject: string;
  message: string;
}

// "Gospel Doctrine on Jan 10".
const classOn = (assignment: ClassAssignment) => `${oneLine(assignment.className)} on ${dayOf(assignment.date)}`;

function assignedEmail(name: string, assignment: ClassAssignment, env: Env): TeacherEmail {
  return {
    subject: `You've been asked to teach ${classOn(assignment)}`,
    message:
      `Hi ${oneLine(name)},\n\nYou've been asked to teach ${classOn(assignment)}. ` +
      `Sign in to confirm or ask for a substitute.\n${appLink(env)}`,
  };
}

function replacedEmail(name: string, assignment: ClassAssignment, env: Env): TeacherEmail {
  return {
    subject: `You're no longer teaching ${classOn(assignment)}`,
    message:
      `Hi ${oneLine(name)},\n\nYou've been taken off ${classOn(assignment)}, ` +
      `so you don't need to teach it.\n${appLink(env)}`,
  };
}

export interface ClassesServices {
  classes: ClassService;
  users: UserService;
  email: EmailService;
}

// Mount after requireCaller().
export function classesRouter(services: ClassesServices, env: Env = process.env): Router {
  const { classes: classService, users, email } = services;
  const router = Router();

  // Emails the person about a change to their classes, if they have an email
  // address; leaders tell anyone without one in person. It never throws,
  // because the change is already saved by now, and the leader should hear
  // that it was.
  async function emailTeacher(
    personId: string,
    compose: (name: string) => TeacherEmail,
    action: string,
  ): Promise<void> {
    try {
      const person = await users.findById(personId);
      if (!person?.email) {
        return;
      }
      const { subject, message } = compose(person.name);
      await email.email([person.email], subject, message);
    } catch (err) {
      logFailure(action, err);
    }
  }

  // Adds a class on one Sunday with the number of teachers it needs (design §4,
  // "Who can do what"). Leaders and admins only, so a teacher gets 403 before
  // the body is even read. A class with the same name on that Sunday gets 409.
  router.post("/", requireLeader, async (req, res) => {
    const details = classDetailsFrom(req.body);
    if ("error" in details) {
      res.status(400).json(details);
      return;
    }

    try {
      const created = await classService.createClass(details);
      res.status(201).json({ class: created });
    } catch (err) {
      if (err instanceof DuplicateClassError) {
        res.status(409).json({ error: err.message });
        return;
      }
      logFailure("Creating a class", err);
      res
        .status(err instanceof DatabaseUnavailableError ? 503 : 500)
        .json({ error: "Something went wrong. Please try again." });
    }
  });

  // Assigns a person to an open slot in the class, as pending, and emails
  // them (design §4). Leaders and admins only. A missing class or person gets
  // 404, and a full class or someone already assigned to it gets 409. If the
  // email fails, the assignment is still saved, so it's still 201.
  router.post("/:classId/assignments", requireLeader, async (req: Request<{ classId: string }>, res) => {
    const personId = personIdFrom(req.body);
    if (!personId) {
      res.status(400).json({ error: "Choose a person to assign." });
      return;
    }

    let assignment: ClassAssignment;
    try {
      assignment = await classService.assign(req.params.classId, personId);
    } catch (err) {
      if (err instanceof AssignmentError) {
        res.status(PROBLEM_STATUSES[err.problem]).json({ error: err.message });
        return;
      }
      logFailure("Assigning a teacher", err);
      res
        .status(err instanceof DatabaseUnavailableError ? 503 : 500)
        .json({ error: "Something went wrong. Please try again." });
      return;
    }

    await emailTeacher(personId, (name) => assignedEmail(name, assignment, env), "Emailing the new teacher");
    res.status(201).json({ assignment });
  });

  // Records a response for the teacher in the path, with the same conditional
  // write as a teacher's own (design §4, "Who can do what"). The teacher comes
  // from the path, which only leaders and admins can reach. A class the
  // teacher isn't assigned to gets 404, with nothing written. Nobody is
  // emailed: the leader who recorded it already knows.
  async function recordResponse(req: Request<ReassignParams>, res: Response): Promise<void> {
    const { status } = (req.body ?? {}) as { status?: unknown };
    const normalized = typeof status === "string" ? status.trim().toLowerCase() : undefined;
    if (!isResponseStatus(normalized)) {
      res.status(400).json({
        error: `Status must be ${RESPONSE_STATUSES.map((s) => `"${s}"`).join(" or ")}.`,
      });
      return;
    }

    try {
      const assignment = await classService.update(req.params.classId, req.params.personId, normalized);
      if (!assignment) {
        res.status(404).json({ error: "That person isn't assigned to that class." });
        return;
      }
      res.json({ assignment });
    } catch (err) {
      logFailure("Recording a response", err);
      res
        .status(err instanceof DatabaseUnavailableError ? 503 : 500)
        .json({ error: "Something went wrong. Please try again." });
    }
  }

  // One path, two jobs, told apart by the body: {"status"} records the
  // teacher's response, and {"personId"} replaces the teacher in the path with
  // that person (below). Sending both is refused rather than guessed at.
  router.put("/:classId/assignments/:personId", requireLeader, async (req: Request<ReassignParams>, res) => {
    const body = (req.body ?? {}) as { status?: unknown; personId?: unknown };
    if (body.status !== undefined && body.personId !== undefined) {
      res.status(400).json({ error: "Send a status or a person to assign, not both." });
      return;
    }
    if (body.status !== undefined) {
      await recordResponse(req, res);
      return;
    }

    // Replaces the teacher in the path with the person in the body, whose
    // assignment starts as pending, and emails them both (design §4). A missing
    // class or person, or a teacher who isn't assigned, gets 404, and a person
    // who's already assigned to the class gets 409. If an email fails, the
    // change is still saved, so it's still 200.
    const toPersonId = personIdFrom(req.body);
    if (!toPersonId) {
      res.status(400).json({ error: "Choose a person to assign." });
      return;
    }

    const fromPersonId = req.params.personId;
    let assignment: ClassAssignment;
    try {
      assignment = await classService.reassign(req.params.classId, fromPersonId, toPersonId);
    } catch (err) {
      if (err instanceof AssignmentError) {
        res.status(PROBLEM_STATUSES[err.problem]).json({ error: err.message });
        return;
      }
      logFailure("Reassigning a teacher", err);
      res
        .status(err instanceof DatabaseUnavailableError ? 503 : 500)
        .json({ error: "Something went wrong. Please try again." });
      return;
    }

    await Promise.all([
      emailTeacher(toPersonId, (name) => assignedEmail(name, assignment, env), "Emailing the new teacher"),
      emailTeacher(fromPersonId, (name) => replacedEmail(name, assignment, env), "Emailing the replaced teacher"),
    ]);
    res.json({ assignment });
  });

  return router;
}
