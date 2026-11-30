import { Router, type Request } from "express";
import { isSunday } from "../dates.js";
import { DatabaseUnavailableError } from "../db/client.js";
import {
  AssignmentError,
  DuplicateClassError,
  type AssignmentProblem,
  type Class,
  type ClassService,
} from "../services/classes.js";
import { logFailure } from "./auth.js";
import { requireLeader } from "./caller.js";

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

// Mount after requireCaller().
export function classesRouter(classService: ClassService): Router {
  const router = Router();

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

  // Assigns a person to an open slot in the class, as pending (design §4).
  // Leaders and admins only. A missing class or person gets 404, and a full
  // class or someone already assigned to it gets 409.
  router.post("/:classId/assignments", requireLeader, async (req: Request<{ classId: string }>, res) => {
    const personId = personIdFrom(req.body);
    if (!personId) {
      res.status(400).json({ error: "Choose a person to assign." });
      return;
    }

    try {
      const assignment = await classService.assign(req.params.classId, personId);
      res.status(201).json({ assignment });
    } catch (err) {
      if (err instanceof AssignmentError) {
        res.status(PROBLEM_STATUSES[err.problem]).json({ error: err.message });
        return;
      }
      logFailure("Assigning a teacher", err);
      res
        .status(err instanceof DatabaseUnavailableError ? 503 : 500)
        .json({ error: "Something went wrong. Please try again." });
    }
  });

  // Replaces the teacher in the path with the person in the body, whose
  // assignment starts as pending (design §4). Leaders and admins only. A
  // missing class or person, or a teacher who isn't assigned, gets 404, and a
  // person who's already assigned to the class gets 409.
  router.put("/:classId/assignments/:personId", requireLeader, async (req: Request<ReassignParams>, res) => {
    const toPersonId = personIdFrom(req.body);
    if (!toPersonId) {
      res.status(400).json({ error: "Choose a person to assign." });
      return;
    }

    try {
      const assignment = await classService.reassign(req.params.classId, req.params.personId, toPersonId);
      res.json({ assignment });
    } catch (err) {
      if (err instanceof AssignmentError) {
        res.status(PROBLEM_STATUSES[err.problem]).json({ error: err.message });
        return;
      }
      logFailure("Reassigning a teacher", err);
      res
        .status(err instanceof DatabaseUnavailableError ? 503 : 500)
        .json({ error: "Something went wrong. Please try again." });
    }
  });

  return router;
}
