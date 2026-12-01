import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from "react";
import { useNavigate } from "react-router";
import { formatLongDate } from "../../dates.ts";
import { STATUS_LABELS, type ResponseStatus } from "../../model/Assignment.ts";
import type { Person } from "../../model/Person.ts";
import type { ScheduledClass, ScheduledTeacher } from "../../model/Schedule.ts";
import { AssignTeacherPresenter, type AssignTeacherView } from "../../presenter/AssignTeacherPresenter.ts";
import ErrorMessage from "../error/ErrorMessage.tsx";
import { useErrorMessage } from "../error/ErrorMessageHooks.ts";
import { useSession, useSessionActions } from "../session/SessionHooks.ts";

interface Props {
  // Updated after each save, when the schedule is reloaded.
  scheduled: ScheduledClass;
  onSaved: (message: string) => void;
  onClose: () => void;
  presenter?: AssignTeacherPresenter;
}

const selectClass = "w-full min-w-0 rounded-md border border-gray-400 bg-white px-2 py-1 dark:bg-gray-900";
const actionButtonClass =
  "rounded-md bg-blue-700 px-3 py-1 font-semibold text-white hover:bg-blue-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700 aria-disabled:opacity-60";
const closeButtonClass =
  "rounded-md border border-gray-400 px-3 py-1 font-medium hover:bg-gray-100 dark:hover:bg-gray-800";
const responseButtonClass =
  "rounded-md border border-gray-400 px-3 py-1 font-medium hover:bg-gray-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700 aria-disabled:opacity-60 dark:hover:bg-gray-800";

// A modal for one class's teachers: record any teacher's answer for them,
// reassign any of them, or assign someone to an open slot. It gets everyone
// from GET /api/people when it opens, and leaves out the people already on
// the class, since the API would refuse them. It stays open after a save, so
// a leader can make several changes; the schedule reloads and hands it the
// class again. The native <dialog> keeps focus inside it and closes on
// Escape; a click outside it closes it too.
export default function EditTeachersDialog(props: Props) {
  const [people, setPeople] = useState<Person[] | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const { errorMessage, displayErrorMessage, clearErrorMessage } = useErrorMessage();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const id = useId();
  const errorId = `${id}-error`;

  const navigate = useNavigate();
  const { token } = useSession();
  const { clearSession } = useSessionActions();

  const listener: AssignTeacherView = {
    setPeople,
    setIsSaving,
    teacherSaved: (message) => {
      setSuccessMessage(message);
      props.onSaved(message);
    },
    displayErrorMessage,
    clearSession,
    navigateToLogin: () => void navigate("/login"),
  };

  const presenterRef = useRef<AssignTeacherPresenter | null>(null);
  if (presenterRef.current == null) {
    presenterRef.current = props.presenter ?? new AssignTeacherPresenter(listener);
  }

  // No cleanup that closes the dialog: StrictMode runs effects twice, and
  // closing would tell the schedule to unmount it.
  useEffect(() => {
    const dialog = dialogRef.current!;
    if (!dialog.open) {
      dialog.showModal();
    }
    void presenterRef.current!.loadPeople(token!);
  }, [token]);

  // After a save, the row that was saved can disappear when the schedule
  // reloads, so focus moves to the heading rather than out of the dialog.
  useEffect(() => {
    if (successMessage) {
      headingRef.current?.focus();
    }
  }, [successMessage]);

  const { scheduled } = props;
  const assigned = new Set(scheduled.teachers.map((teacher) => teacher.personId));
  const choices = people?.filter((person) => !assigned.has(person.personId)) ?? [];
  const openSlots = Math.max(0, scheduled.numTeachers - scheduled.teachers.length);
  const canPick = choices.length > 0;

  const startSave = (save: () => Promise<void>) => {
    if (isSaving) {
      return;
    }
    clearErrorMessage();
    setSuccessMessage(null);
    void save();
  };

  const rowProps = {
    choices,
    canPick,
    isSaving,
    describedBy: errorMessage ? errorId : undefined,
    onMissingChoice: () => displayErrorMessage("Choose a person."),
  };

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={`${id}-heading`}
      onClose={props.onClose}
      // The content fills the dialog, so a click on the dialog itself is on
      // the backdrop around it.
      onClick={(event) => {
        if (event.target === event.currentTarget) {
          event.currentTarget.close();
        }
      }}
      className="m-auto w-full max-w-md rounded-lg p-0 text-base text-gray-900 backdrop:bg-black/50 dark:bg-gray-900 dark:text-gray-100"
    >
      <div className="p-6">
        <h2 id={`${id}-heading`} ref={headingRef} tabIndex={-1} className="text-xl font-bold">
          {scheduled.name}
        </h2>
        <p className="mt-1">{formatLongDate(scheduled.date)}</p>

        {/* Always rendered, so screen readers announce its messages. */}
        <div role="status" className="mt-4 empty:hidden">
          {people === null && !errorMessage && <p>Loading people…</p>}
          {successMessage && <p className="text-green-800 dark:text-green-300">{successMessage}</p>}
        </div>
        <ErrorMessage id={errorId} message={errorMessage} className="mt-4" />
        {people !== null && !canPick && <p className="mt-4">Everyone is already teaching this class.</p>}

        <ul className="mt-4 space-y-5">
          {scheduled.teachers.map((teacher) => (
            <li key={teacher.personId}>
              <PersonRow
                {...rowProps}
                title={`${teacher.personName} · ${STATUS_LABELS[teacher.status]}`}
                label={`Reassign ${teacher.personName} to`}
                action="Reassign"
                actionName={`Reassign ${teacher.personName}`}
                onSave={(person) =>
                  startSave(() => presenterRef.current!.reassign(token!, scheduled, teacher, person))
                }
              >
                <ResponseButtons
                  teacher={teacher}
                  isSaving={isSaving}
                  onRespond={(status) =>
                    startSave(() => presenterRef.current!.recordResponse(token!, scheduled, teacher, status))
                  }
                />
              </PersonRow>
            </li>
          ))}
          {openSlots > 0 && (
            // Keyed by the number of teachers, so the row starts empty again
            // after each assignment.
            <li key={`open-${scheduled.teachers.length}`}>
              <PersonRow
                {...rowProps}
                title={`Needs ${openSlots} more ${openSlots === 1 ? "teacher" : "teachers"}`}
                label="Teacher to assign"
                action="Assign"
                onSave={(person) => startSave(() => presenterRef.current!.assign(token!, scheduled, person))}
              />
            </li>
          )}
        </ul>

        <div className="mt-6 flex justify-end">
          <button type="button" onClick={() => dialogRef.current?.close()} className={closeButtonClass}>
            Close
          </button>
        </div>
      </div>
    </dialog>
  );
}

// A leader recording a teacher's answer for them, as the teacher would on
// their dashboard: it offers whichever answers differ from the current status.
// While a save is in flight the buttons stay focusable, and startSave()
// ignores them.
function ResponseButtons(props: {
  teacher: ScheduledTeacher;
  isSaving: boolean;
  onRespond: (status: ResponseStatus) => void;
}) {
  const { teacher, isSaving, onRespond } = props;
  return (
    <div className="mt-1 flex flex-wrap gap-2">
      {teacher.status !== "confirmed" && (
        <button
          type="button"
          aria-label={`Confirm ${teacher.personName}`}
          aria-disabled={isSaving}
          onClick={() => onRespond("confirmed")}
          className={responseButtonClass}
        >
          Confirm
        </button>
      )}
      {teacher.status !== "substitute requested" && (
        <button
          type="button"
          aria-label={`Request a substitute for ${teacher.personName}`}
          aria-disabled={isSaving}
          onClick={() => onRespond("substitute requested")}
          className={responseButtonClass}
        >
          Request a substitute
        </button>
      )}
    </div>
  );
}

// One teacher or open slot: what it is, anything else to do with it
// (children), and a person to put there. actionName names the button for
// screen readers when `action` alone could mean any row's.
function PersonRow(props: {
  children?: ReactNode;
  title: string;
  label: string;
  action: string;
  actionName?: string;
  choices: Person[];
  canPick: boolean;
  isSaving: boolean;
  describedBy?: string;
  onMissingChoice: () => void;
  onSave: (person: Person) => void;
}) {
  const [personId, setPersonId] = useState("");
  const id = useId();

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const person = props.choices.find((choice) => choice.personId === personId);
    if (person) {
      props.onSave(person);
    } else if (!props.isSaving) {
      props.onMissingChoice();
    }
  };

  return (
    <form onSubmit={submit}>
      <p className="font-semibold">{props.title}</p>
      {props.children}
      {props.canPick && (
        <div className="mt-1">
          <label htmlFor={`${id}-person`} className="block text-sm">
            {props.label}
          </label>
          <div className="mt-1 flex items-center gap-2">
            <select
              id={`${id}-person`}
              value={personId}
              onChange={(event) => setPersonId(event.target.value)}
              aria-describedby={props.describedBy}
              className={selectClass}
            >
              <option value="">Choose a person</option>
              {props.choices.map((person) => (
                <option key={person.personId} value={person.personId}>
                  {person.name}
                </option>
              ))}
            </select>
            <button
              type="submit"
              aria-label={props.actionName}
              aria-disabled={props.isSaving}
              className={actionButtonClass}
            >
              {props.action}
            </button>
          </div>
        </div>
      )}
    </form>
  );
}
