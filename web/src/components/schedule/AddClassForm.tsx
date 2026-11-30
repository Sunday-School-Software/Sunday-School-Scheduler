import { useId, useRef, useState, type FormEvent } from "react";
import { useNavigate } from "react-router";
import { formatLongDate } from "../../dates.ts";
import type { Class } from "../../model/Schedule.ts";
import { AddClassPresenter, type AddClassView } from "../../presenter/AddClassPresenter.ts";
import ErrorMessage from "../error/ErrorMessage.tsx";
import { useErrorMessage } from "../error/ErrorMessageHooks.ts";
import { inputClass, primaryButtonClass } from "../form/formStyles.ts";
import { useSession, useSessionActions } from "../session/SessionHooks.ts";

interface Props {
  // The Sundays a class can go on, as YYYY-MM-DD, soonest first.
  sundays: string[];
  // Names to suggest, such as the classes already on the schedule.
  classNames: string[];
  // Called after the API saves a class, so the schedule can show it.
  onAdded: (added: Class) => void;
  presenter?: AddClassPresenter;
}

// Adds one class on one Sunday. The name suggests the schedule's classes but
// takes any new name, and the Sunday is picked from a list, so it's always a
// Sunday. The API checks the details, such as a class already on that Sunday,
// and its message shows under the fields. After a class is added the name
// clears, and the Sunday and number of teachers stay, ready for the next class.
export default function AddClassForm(props: Props) {
  const [name, setName] = useState("");
  const [date, setDate] = useState(props.sundays[0] ?? "");
  const [numTeachers, setNumTeachers] = useState("1");
  const [isSaving, setIsSaving] = useState(false);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const { errorMessage, displayErrorMessage, clearErrorMessage } = useErrorMessage();
  const id = useId();
  const errorId = `${id}-error`;

  const navigate = useNavigate();
  const { token } = useSession();
  const { clearSession } = useSessionActions();

  const listener: AddClassView = {
    setIsSaving,
    displaySuccessMessage: setSuccessMessage,
    classAdded: (added) => {
      setName("");
      props.onAdded(added);
    },
    displayErrorMessage,
    clearSession,
    navigateToLogin: () => void navigate("/login"),
  };

  const presenterRef = useRef<AddClassPresenter | null>(null);
  if (presenterRef.current == null) {
    presenterRef.current = props.presenter ?? new AddClassPresenter(listener);
  }

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (isSaving) {
      return;
    }
    clearErrorMessage();
    setSuccessMessage(null);
    void presenterRef.current!.addClass(token!, name, date, Number(numTeachers));
  };

  const describedBy = errorMessage ? errorId : undefined;

  return (
    <section aria-labelledby={`${id}-heading`} className="mt-10">
      <h2 id={`${id}-heading`} className="text-xl font-bold">
        Add a class
      </h2>
      <form className="mt-4 max-w-sm space-y-4" onSubmit={submit}>
        <div>
          <label htmlFor={`${id}-name`} className="block font-medium">
            Name
          </label>
          <input
            id={`${id}-name`}
            name="name"
            type="text"
            required
            autoComplete="off"
            list={`${id}-names`}
            value={name}
            onChange={(event) => setName(event.target.value)}
            aria-describedby={describedBy}
            className={inputClass}
          />
          <datalist id={`${id}-names`}>
            {props.classNames.map((className) => (
              <option key={className} value={className} />
            ))}
          </datalist>
        </div>
        <div>
          <label htmlFor={`${id}-date`} className="block font-medium">
            Sunday
          </label>
          <select
            id={`${id}-date`}
            name="date"
            required
            value={date}
            onChange={(event) => setDate(event.target.value)}
            aria-describedby={describedBy}
            className={inputClass}
          >
            {props.sundays.map((sunday) => (
              <option key={sunday} value={sunday}>
                {formatLongDate(sunday)}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor={`${id}-teachers`} className="block font-medium">
            Number of teachers
          </label>
          <input
            id={`${id}-teachers`}
            name="numTeachers"
            type="number"
            required
            min={1}
            step={1}
            value={numTeachers}
            onChange={(event) => setNumTeachers(event.target.value)}
            aria-describedby={describedBy}
            className={inputClass}
          />
        </div>
        <ErrorMessage id={errorId} message={errorMessage} />
        {/* Always rendered, so screen readers announce the message when it appears. */}
        <div role="status">
          {successMessage && <p className="text-green-800 dark:text-green-300">{successMessage}</p>}
        </div>
        <button type="submit" aria-disabled={isSaving} className={primaryButtonClass}>
          {isSaving ? "Adding the class…" : "Add class"}
        </button>
      </form>
    </section>
  );
}
