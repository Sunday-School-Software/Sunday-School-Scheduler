import { useEffect, useId, useRef, useState } from "react";
import { useNavigate } from "react-router";
import { formatDate } from "../../dates.ts";
import type { ScheduledClass } from "../../model/Schedule.ts";
import { SchedulePresenter, type ScheduleView } from "../../presenter/SchedulePresenter.ts";
import { CoverageBadge, StatusBadge } from "../badge/Badge.tsx";
import ErrorMessage from "../error/ErrorMessage.tsx";
import { useErrorMessage } from "../error/ErrorMessageHooks.ts";
import { useSession, useSessionActions } from "../session/SessionHooks.ts";

interface Props {
  presenter?: SchedulePresenter;
}

// The classes on each date, in the API's order, which is by date.
function bySunday(schedule: ScheduledClass[]): [string, ScheduledClass[]][] {
  const sundays = new Map<string, ScheduledClass[]>();
  for (const scheduled of schedule) {
    sundays.set(scheduled.date, [...(sundays.get(scheduled.date) ?? []), scheduled]);
  }
  return [...sundays];
}

// The leaders' view of the next 4 Sundays (design §4): every class, whether
// it's covered, and each teacher's answer.
export default function Schedule(props: Props) {
  const [isLoading, setIsLoading] = useState(true);
  const [schedule, setSchedule] = useState<ScheduledClass[] | null>(null);
  const { errorMessage, displayErrorMessage } = useErrorMessage();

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

  return (
    <main className="mx-auto max-w-2xl px-4 py-8">
      <h1 className="text-2xl font-bold">Schedule</h1>
      <p className="mt-2">Every class on the next 4 Sundays, and whether it has its teachers.</p>
      {/* Always rendered, so screen readers announce the loading message. */}
      <div role="status">{isLoading && <p className="mt-6">Loading the schedule…</p>}</div>
      <ErrorMessage message={errorMessage} className="mt-6" />
      {!isLoading && schedule?.length === 0 && (
        <p className="mt-6">There are no classes on the next 4 Sundays.</p>
      )}
      {!isLoading &&
        schedule &&
        bySunday(schedule).map(([date, classes]) => (
          <Sunday key={date} date={date} classes={classes} />
        ))}
    </main>
  );
}

function Sunday({ date, classes }: { date: string; classes: ScheduledClass[] }) {
  const id = useId();
  return (
    <section aria-labelledby={id} className="mt-8">
      <h2 id={id} className="text-xl font-semibold">
        <time dateTime={date}>{formatDate(date)}</time>
      </h2>
      <ul aria-labelledby={id} className="mt-3 space-y-3">
        {classes.map((scheduled) => (
          <ClassCard key={scheduled.classId} scheduled={scheduled} />
        ))}
      </ul>
    </section>
  );
}

// A class, its coverage, each teacher's answer, and how many more teachers it
// needs. A class can have more teachers than numTeachers, which needs none.
function ClassCard({ scheduled }: { scheduled: ScheduledClass }) {
  const id = useId();
  const openSlots = Math.max(0, scheduled.numTeachers - scheduled.teachers.length);
  return (
    <li className="rounded-lg border border-gray-300 p-4 dark:border-gray-700">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 id={id} className="font-semibold break-words">
          {scheduled.name}
        </h3>
        <CoverageBadge coverage={scheduled.coverage} />
      </div>
      {scheduled.teachers.length > 0 && (
        <ul aria-labelledby={id} className="mt-3 space-y-2">
          {scheduled.teachers.map((teacher) => (
            <li key={teacher.personId} className="flex flex-wrap items-center gap-2">
              <span className="break-words">{teacher.personName}</span>
              <StatusBadge status={teacher.status} />
            </li>
          ))}
        </ul>
      )}
      {openSlots > 0 && (
        <p className="mt-3">
          Needs {openSlots} more {openSlots === 1 ? "teacher" : "teachers"}
        </p>
      )}
    </li>
  );
}
