import { STATUS_LABELS, type Status } from "../../model/Assignment.ts";
import { COVERAGE_LABELS, type Coverage } from "../../model/Schedule.ts";

// Every badge shows its name as well as its color. Red is kept for errors, so
// a substitute request or an uncovered class, normal parts of a Sunday, doesn't
// look like something broke.
const statusClasses: Record<Status, string> = {
  pending: "bg-amber-100 text-amber-900 dark:bg-amber-900/60 dark:text-amber-100",
  confirmed: "bg-green-100 text-green-900 dark:bg-green-900/60 dark:text-green-100",
  "substitute requested": "bg-slate-200 text-slate-800 dark:bg-slate-700 dark:text-slate-100",
};

// Uncovered stands out most, since it's the one a leader has to act on.
const coverageClasses: Record<Coverage, string> = {
  covered: "bg-green-100 text-green-900 dark:bg-green-900/60 dark:text-green-100",
  tentative: "bg-amber-100 text-amber-900 dark:bg-amber-900/60 dark:text-amber-100",
  uncovered: "bg-slate-800 text-white dark:bg-slate-100 dark:text-slate-900",
};

const base = "inline-block rounded-full px-2.5 py-0.5 text-sm font-medium";

export function StatusBadge({ status }: { status: Status }) {
  return <span className={`${base} ${statusClasses[status]}`}>{STATUS_LABELS[status]}</span>;
}

export function CoverageBadge({ coverage }: { coverage: Coverage }) {
  return <span className={`${base} ${coverageClasses[coverage]}`}>{COVERAGE_LABELS[coverage]}</span>;
}
