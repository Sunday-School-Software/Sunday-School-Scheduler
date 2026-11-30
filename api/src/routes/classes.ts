import { Router } from "express";
import { isSunday } from "../dates.js";
import { DatabaseUnavailableError } from "../db/client.js";
import { DuplicateClassError, type Class, type ClassService } from "../services/classes.js";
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

  return router;
}
