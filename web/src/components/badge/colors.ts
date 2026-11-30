import type { Status } from "../../model/Assignment.ts";
import type { Coverage } from "../../model/Schedule.ts";

// Background and text colors for each status and coverage. Whatever uses them
// also shows the name, not just the color. Red is kept for errors, so a
// substitute request or an uncovered class, normal parts of a Sunday, doesn't
// look like something broke.
export const statusColors: Record<Status, string> = {
  pending: "bg-amber-100 text-amber-900 dark:bg-amber-900/60 dark:text-amber-100",
  confirmed: "bg-green-100 text-green-900 dark:bg-green-900/60 dark:text-green-100",
  "substitute requested": "bg-slate-200 text-slate-800 dark:bg-slate-700 dark:text-slate-100",
};

// Uncovered stands out most, since it's the one a leader has to act on.
export const coverageColors: Record<Coverage, string> = {
  covered: "bg-green-100 text-green-900 dark:bg-green-900/60 dark:text-green-100",
  tentative: "bg-amber-100 text-amber-900 dark:bg-amber-900/60 dark:text-amber-100",
  uncovered: "bg-slate-800 text-white dark:bg-slate-100 dark:text-slate-900",
};
