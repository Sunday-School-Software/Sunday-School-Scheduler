import type { Role } from "./Caller.ts";

// Someone a leader can assign to teach, as GET /api/people returns them.
export interface Person {
  personId: string;
  name: string;
  role: Role;
}
