import type { Status } from "../../model/Assignment.ts";
import type { Coverage } from "../../model/Schedule.ts";

// Background and text colors for each status and coverage. Status badges
// also show the status's name. A substitute request is a normal answer, so it
// isn't red; an uncovered class is, since a leader has to act on it.
export const statusColors: Record<Status, string> = {
  pending: "bg-amber-100 text-amber-900 dark:bg-amber-900/60 dark:text-amber-100",
  confirmed: "bg-green-100 text-green-900 dark:bg-green-900/60 dark:text-green-100",
  "substitute requested": "bg-slate-200 text-slate-800 dark:bg-slate-700 dark:text-slate-100",
};

export const coverageColors: Record<Coverage, string> = {
  covered: "bg-green-100 text-green-900 dark:bg-green-900/60 dark:text-green-100",
  tentative: "bg-amber-100 text-amber-900 dark:bg-amber-900/60 dark:text-amber-100",
  uncovered: "bg-red-100 text-red-900 dark:bg-red-900/60 dark:text-red-100",
};

export const statusCoverage: Record<Status, Coverage> = {
  confirmed: "covered",
  pending: "tentative",
  "substitute requested": "uncovered",
};
