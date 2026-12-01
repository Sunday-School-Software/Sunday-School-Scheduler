// The same roles as the API's Person (api/src/services/users.ts).
export const ROLES = ["admin", "leader", "teacher"] as const;
export type Role = (typeof ROLES)[number];

export const ROLE_LABELS: Record<Role, string> = {
  admin: "Admin",
  leader: "Leader",
  teacher: "Teacher",
};

// The signed-in person, as GET /api/me returns them.
export interface Caller {
  name: string;
  role: Role;
}

// Leaders and admins see the schedule, as the API's requireLeader allows.
export function isLeader(caller: Caller): boolean {
  return caller.role === "leader" || caller.role === "admin";
}
