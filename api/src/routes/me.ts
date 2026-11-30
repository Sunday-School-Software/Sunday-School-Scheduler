import { Router } from "express";
import { callerOf } from "./caller.js";

// Mount after requireCaller().
export function meRouter(): Router {
  const router = Router();

  // The signed-in person's name and role, so the UI can show leaders the
  // schedule. The API still checks the role on every leader route.
  router.get("/", (req, res) => {
    const { name, role } = callerOf(req);
    res.json({ name, role });
  });

  return router;
}
