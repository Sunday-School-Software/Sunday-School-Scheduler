import { Router } from "express";
import { assignmentWindow } from "../dates.js";
import { DatabaseUnavailableError } from "../db/client.js";
import type { ClassService } from "../services/classes.js";
import { logFailure } from "./auth.js";
import { requireLeader } from "./caller.js";

// Mount after requireCaller().
export function scheduleRouter(classService: ClassService): Router {
  const router = Router();

  // Every class on the next 4 Sundays, who's assigned to it, and whether it's
  // covered, tentative or uncovered (design §4 and §5). Leaders and admins only.
  router.get("/", requireLeader, async (_req, res) => {
    try {
      const schedule = await classService.listSchedule(assignmentWindow(new Date()));
      res.json({ schedule });
    } catch (err) {
      logFailure("Listing the schedule", err);
      res
        .status(err instanceof DatabaseUnavailableError ? 503 : 500)
        .json({ error: "Something went wrong. Please try again." });
    }
  });

  return router;
}
