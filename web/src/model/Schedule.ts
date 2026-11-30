import type { Status } from "./Assignment.ts";

// The same values and fields as the API's schedule (api/src/services/classes.ts).
export const COVERAGES = ["covered", "tentative", "uncovered"] as const;
export type Coverage = (typeof COVERAGES)[number];

// How each coverage is written on screen.
export const COVERAGE_LABELS: Record<Coverage, string> = {
  covered: "Covered",
  tentative: "Tentative",
  uncovered: "Uncovered",
};

// One teacher's place in a class on the schedule.
export interface ScheduledTeacher {
  personId: string;
  personName: string;
  status: Status;
}

// One class on the leaders' schedule, with everyone assigned to it.
export interface ScheduledClass {
  classId: string;
  name: string;
  // YYYY-MM-DD
  date: string;
  numTeachers: number;
  coverage: Coverage;
  // Sorted by name.
  teachers: ScheduledTeacher[];
}
