import { useId, useRef, useState, type FormEvent } from "react";
import { useNavigate } from "react-router";
import { AddPersonPresenter, type AddPersonView } from "../../presenter/AddPersonPresenter.ts";
import ErrorMessage from "../error/ErrorMessage.tsx";
import { useErrorMessage } from "../error/ErrorMessageHooks.ts";
import { inputClass, primaryButtonClass } from "../form/formStyles.ts";
import { useSession, useSessionActions } from "../session/SessionHooks.ts";

interface Props {
  // Called after the API saves a person, so the page can list them.
  onAdded: () => void;
  presenter?: AddPersonPresenter;
}

// Adds someone who can teach but has no account yet, so a leader can assign
// them. The email is optional: leaders tell people without one in person. The
// API checks the details, such as an email someone already has, and its
// message shows under the fields. The schedule's assign modal gets everyone
// when it opens, so a person added here shows up in its picker. After a person
// is added the fields clear, ready for the next.
export default function AddPersonForm(props: Props) {
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [isSaving, setIsSaving] = useState(false);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const { errorMessage, displayErrorMessage, clearErrorMessage } = useErrorMessage();
  const id = useId();
  const errorId = `${id}-error`;

  const navigate = useNavigate();
  const { token } = useSession();
  const { clearSession } = useSessionActions();

  const listener: AddPersonView = {
    setIsSaving,
    displaySuccessMessage: setSuccessMessage,
    personAdded: () => {
      setName("");
      setEmail("");
      props.onAdded();
    },
    displayErrorMessage,
    clearSession,
    navigateToLogin: () => void navigate("/login"),
  };

  const presenterRef = useRef<AddPersonPresenter | null>(null);
  if (presenterRef.current == null) {
    presenterRef.current = props.presenter ?? new AddPersonPresenter(listener);
  }

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (isSaving) {
      return;
    }
    clearErrorMessage();
    setSuccessMessage(null);
    void presenterRef.current!.addPerson(token!, name, email);
  };

  const describedBy = errorMessage ? errorId : undefined;

  return (
    <section aria-labelledby={`${id}-heading`} className="mt-10">
      <h2 id={`${id}-heading`} className="text-xl font-bold">
        Add a person
      </h2>
      <p className="mt-2">For a teacher who doesn't have an account yet. Their email is optional.</p>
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
            value={name}
            onChange={(event) => setName(event.target.value)}
            aria-describedby={describedBy}
            className={inputClass}
          />
        </div>
        <div>
          <label htmlFor={`${id}-email`} className="block font-medium">
            Email (optional)
          </label>
          <input
            id={`${id}-email`}
            name="email"
            type="email"
            autoComplete="off"
            value={email}
            onChange={(event) => setEmail(event.target.value)}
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
          {isSaving ? "Adding the person…" : "Add person"}
        </button>
      </form>
    </section>
  );
}
