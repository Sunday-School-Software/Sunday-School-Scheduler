import { STATUS_LABELS, type Status } from "../../model/Assignment.ts";
import { statusColors } from "./colors.ts";

const base = "inline-block rounded-full px-2.5 py-0.5 text-sm font-medium";

export function StatusBadge({ status }: { status: Status }) {
  return <span className={`${base} ${statusColors[status]}`}>{STATUS_LABELS[status]}</span>;
}
