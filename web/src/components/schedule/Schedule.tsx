import { useEffect, useId, useRef, useState } from "react";
import { useNavigate } from "react-router";
import { formatShortDate, nextSundays } from "../../dates.ts";
import { STATUS_LABELS } from "../../model/Assignment.ts";
import { COVERAGE_LABELS, type ScheduledClass } from "../../model/Schedule.ts";
import { SchedulePresenter, type ScheduleView } from "../../presenter/SchedulePresenter.ts";
import { coverageColors } from "../badge/colors.ts";
import ErrorMessage from "../error/ErrorMessage.tsx";
import { useErrorMessage } from "../error/ErrorMessageHooks.ts";
import { useSession, useSessionActions } from "../session/SessionHooks.ts";
import AddClassForm from "./AddClassForm.tsx";

interface Props {
  presenter?: SchedulePresenter;
}

const byName = new Intl.Collator("en-US", { numeric: true, sensitivity: "base" }).compare;

// The schedule as a grid: a column for each date and a row for each class
// name, sorted as the API sorts them. A cell normally holds one class. The API
// refuses a second class with the same name on a date, but two leaders adding
// one at the same moment could both get through, so a cell holds a list.
interface Grid {
  dates: string[];
  names: string[];
  cells: Map<string, Map<string, ScheduledClass[]>>;
}

function gridOf(schedule: ScheduledClass[]): Grid {
  const dates = new Set<string>();
  const cells = new Map<string, Map<string, ScheduledClass[]>>();
  for (const scheduled of schedule) {
    dates.add(scheduled.date);
    const row = cells.get(scheduled.name) ?? new Map<string, ScheduledClass[]>();
    row.set(scheduled.date, [...(row.get(scheduled.date) ?? []), scheduled]);
    cells.set(scheduled.name, row);
  }
  return { dates: [...dates].sort(), names: [...cells.keys()].sort(byName), cells };
}

// The leaders' view of the next 4 Sundays (design §4): every class, whether
// it's covered, and each teacher's answer.
export default function Schedule(props: Props) {
  const [isLoading, setIsLoading] = useState(true);
  const [schedule, setSchedule] = useState<ScheduledClass[] | null>(null);
  const { errorMessage, displayErrorMessage, clearErrorMessage } = useErrorMessage();
  const headingId = useId();
  // The same Sundays the schedule covers. Picked once, when the page opens.
  const [sundays] = useState(() => nextSundays(new Date(), 4));

  const navigate = useNavigate();
  const { token } = useSession();
  const { clearSession } = useSessionActions();

  const listener: ScheduleView = {
    setIsLoading,
    setSchedule,
    displayErrorMessage,
    clearSession,
    navigateToLogin: () => void navigate("/login"),
  };

  const presenterRef = useRef<SchedulePresenter | null>(null);
  if (presenterRef.current == null) {
    presenterRef.current = props.presenter ?? new SchedulePresenter(listener);
  }

  // StrictMode runs this twice in development, which only repeats a read.
  useEffect(() => {
    void presenterRef.current!.loadSchedule(token!);
  }, [token]);

  // Reloads rather than adding the class to the grid itself, so the grid
  // stays the API's: a class past the next 4 Sundays doesn't appear, and the
  // class's coverage comes from the API.
  const reloadSchedule = () => {
    clearErrorMessage();
    void presenterRef.current!.reloadSchedule(token!);
  };

  return (
    <main className="mx-auto max-w-2xl px-4 py-8">
      <h1 id={headingId} className="text-2xl font-bold">
        Schedule
      </h1>
      <p className="mt-2">Every class on the next 4 Sundays, and whether it has its teachers.</p>
      {/* Always rendered, so screen readers announce the loading message. */}
      <div role="status">{isLoading && <p className="mt-6">Loading the schedule…</p>}</div>
      <ErrorMessage message={errorMessage} className="mt-6" />
      {!isLoading && schedule?.length === 0 && (
        <p className="mt-6">There are no classes on the next 4 Sundays.</p>
      )}
      {!isLoading && schedule && schedule.length > 0 && (
        <ScheduleGrid grid={gridOf(schedule)} labelledBy={headingId} />
      )}
      <AddClassForm
        sundays={sundays}
        classNames={[...new Set(schedule?.map((scheduled) => scheduled.name))].sort(byName)}
        onAdded={reloadSchedule}
      />
    </main>
  );
}

// Class names down the side and dates across the top. Every date column is
// the same width (table-fixed), every cell fills its row's height and has the
// same minimum height, so the cells line up as a grid. Each cell is colored by
// the class's coverage; the coverage's name is there only for screen readers.
// The table scrolls sideways rather than squeezing the cells on a phone.
function ScheduleGrid({ grid, labelledBy }: { grid: Grid; labelledBy: string }) {
  return (
    <div className="mt-6 overflow-x-auto">
      <table aria-labelledby={labelledBy} className="w-full min-w-xl table-fixed border-collapse text-sm">
        <thead>
          <tr>
            <th scope="col" className="w-32 p-2 text-left">
              <span className="sr-only">Class</span>
            </th>
            {grid.dates.map((date) => (
              <th key={date} scope="col" className="p-2 text-left font-semibold whitespace-nowrap">
                <time dateTime={date}>{formatShortDate(date)}</time>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {grid.names.map((name) => (
            <tr key={name} className="border-t border-gray-300 dark:border-gray-700">
              <th scope="row" className="p-2 text-left align-top font-semibold break-words">
                {name}
              </th>
              {grid.dates.map((date) => (
                // h-px lets the cell's contents fill the row's height with h-full.
                <td key={date} className="h-px p-1 align-top">
                  <Cell classes={grid.cells.get(name)?.get(date) ?? []} />
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

// A class can have more teachers than numTeachers, which needs none.
function Cell({ classes }: { classes: ScheduledClass[] }) {
  if (classes.length === 0) {
    return (
      <p className="h-full min-h-20 p-2 text-gray-500 dark:text-gray-400">
        <span aria-hidden="true">–</span>
        <span className="sr-only">No class</span>
      </p>
    );
  }
  return (
    <div className="flex h-full flex-col gap-1">
      {classes.map((scheduled) => {
        const openSlots = Math.max(0, scheduled.numTeachers - scheduled.teachers.length);
        return (
          <div
            key={scheduled.classId}
            className={`min-h-20 flex-1 rounded-md p-2 ${coverageColors[scheduled.coverage]}`}
          >
            <p className="sr-only">{COVERAGE_LABELS[scheduled.coverage]}</p>
            {scheduled.teachers.length > 0 && (
              <ul className="space-y-0.5">
                {scheduled.teachers.map((teacher) => (
                  <li key={teacher.personId} className="break-words">
                    {teacher.personName}: {STATUS_LABELS[teacher.status]}
                  </li>
                ))}
              </ul>
            )}
            {openSlots > 0 && (
              <p className={scheduled.teachers.length > 0 ? "mt-1" : ""}>
                Needs {openSlots} more {openSlots === 1 ? "teacher" : "teachers"}
              </p>
            )}
          </div>
        );
      })}
    </div>
  );
}
