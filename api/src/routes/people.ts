import { Router } from "express";
import { DatabaseUnavailableError } from "../db/client.js";
import { DuplicateEmailError, type UserService } from "../services/users.js";
import { logFailure, MAX_NAME_LENGTH } from "./auth.js";
import { requireLeader } from "./caller.js";

// Something, an @, then something with a dot in it: enough to catch a typo or
// a name typed into the wrong box. SES refuses the rest. Spaces and the
// characters of a display name, such as "Ann <ann@example.com>", aren't
// allowed, so each address is written only one way and the duplicate check
// can't be dodged.
const EMAIL = /^[^\s@<>",;:()[\]\\]+@[^\s@<>",;:()[\]\\]+\.[^\s@<>",;:()[\]\\]+$/;

// The longest address email allows (RFC 5321).
const MAX_EMAIL_LENGTH = 254;

// The person a request body describes, or the message to send back with 400.
// A blank email means the person has none.
function personDetailsFrom(body: unknown): { name: string; email?: string } | { error: string } {
  const { name, email } = (body ?? {}) as { name?: unknown; email?: unknown };

  const trimmedName = typeof name === "string" ? name.trim() : "";
  if (!trimmedName) {
    return { error: "Give the person a name." };
  }
  if (trimmedName.length > MAX_NAME_LENGTH) {
    return { error: `Enter a name of ${MAX_NAME_LENGTH} characters or fewer.` };
  }
  if (email !== undefined && email !== null && typeof email !== "string") {
    return { error: "The email address must be text." };
  }
  const trimmedEmail = email?.trim();
  if (!trimmedEmail) {
    return { name: trimmedName };
  }
  if (trimmedEmail.length > MAX_EMAIL_LENGTH || !EMAIL.test(trimmedEmail)) {
    return { error: "That email address doesn't look right." };
  }
  return { name: trimmedName, email: trimmedEmail };
}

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

  // Adds a teacher who has no account, with an email or without one, so a
  // leader can assign them (design §4). Leaders and admins only, so a teacher
  // gets 403 before the body is even read. An email someone already has gets
  // 409. Answers with the same fields as the list, for the picker.
  router.post("/", requireLeader, async (req, res) => {
    const details = personDetailsFrom(req.body);
    if ("error" in details) {
      res.status(400).json(details);
      return;
    }

    try {
      const { personId, name, role } = await userService.create(details);
      res.status(201).json({ person: { personId, name, role } });
    } catch (err) {
      if (err instanceof DuplicateEmailError) {
        res.status(409).json({ error: err.message });
        return;
      }
      logFailure("Adding a person", err);
      res
        .status(err instanceof DatabaseUnavailableError ? 503 : 500)
        .json({ error: "Something went wrong. Please try again." });
    }
  });

  return router;
}
