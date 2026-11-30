import { Router } from "express";
import { DatabaseUnavailableError } from "../db/client.js";
import type { UserService } from "../services/users.js";
import { logFailure } from "./auth.js";
import { requireLeader } from "./caller.js";

// Mount after requireCaller().
export function peopleRouter(userService: UserService): Router {
  const router = Router();

  // Everyone, sorted by name, for the leader's picker when assigning a
  // teacher (design §4). Leaders and admins only. Only names and roles: the
  // picker doesn't need emails or accounts.
  router.get("/", requireLeader, async (_req, res) => {
    try {
      const people = await userService.listPeople();
      res.json({ people: people.map(({ personId, name, role }) => ({ personId, name, role })) });
    } catch (err) {
      logFailure("Listing people", err);
      res
        .status(err instanceof DatabaseUnavailableError ? 503 : 500)
        .json({ error: "Something went wrong. Please try again." });
    }
  });

  return router;
}
