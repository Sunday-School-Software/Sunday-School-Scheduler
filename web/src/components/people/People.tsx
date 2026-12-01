import { useEffect, useId, useRef, useState } from "react";
import { useNavigate } from "react-router";
import { ROLE_LABELS } from "../../model/Caller.ts";
import type { Person } from "../../model/Person.ts";
import { PeoplePresenter, type PeopleView } from "../../presenter/PeoplePresenter.ts";
import ErrorMessage from "../error/ErrorMessage.tsx";
import { useErrorMessage } from "../error/ErrorMessageHooks.ts";
import { useSession, useSessionActions } from "../session/SessionHooks.ts";
import AddPersonForm from "./AddPersonForm.tsx";

interface Props {
  presenter?: PeoplePresenter;
}

// The leaders' list of everyone who can be assigned to teach, sorted by name
// as the API sends it, with a form to add someone who has no account.
export default function People(props: Props) {
  const [isLoading, setIsLoading] = useState(true);
  const [people, setPeople] = useState<Person[] | null>(null);
  const { errorMessage, displayErrorMessage, clearErrorMessage } = useErrorMessage();
  const headingId = useId();

  const navigate = useNavigate();
  const { token } = useSession();
  const { clearSession } = useSessionActions();

  const listener: PeopleView = {
    setIsLoading,
    setPeople,
    displayErrorMessage,
    clearSession,
    navigateToLogin: () => void navigate("/login"),
  };

  const presenterRef = useRef<PeoplePresenter | null>(null);
  if (presenterRef.current == null) {
    presenterRef.current = props.presenter ?? new PeoplePresenter(listener);
  }

  // StrictMode runs this twice in development, which only repeats a read.
  useEffect(() => {
    void presenterRef.current!.loadPeople(token!);
  }, [token]);

  // Reloads rather than adding to the list itself, so the list stays the
  // API's, sorted the API's way.
  const personAdded = () => {
    clearErrorMessage();
    void presenterRef.current!.reloadPeople(token!);
  };

  return (
    <main className="mx-auto max-w-2xl px-4 py-8">
      <h1 id={headingId} className="text-2xl font-bold">
        People
      </h1>
      <p className="mt-2">Everyone who can be assigned to teach.</p>
      {/* Always rendered, so screen readers announce its message. */}
      <div role="status">{isLoading && <p className="mt-6">Loading people…</p>}</div>
      <ErrorMessage message={errorMessage} className="mt-6" />
      {!isLoading && people?.length === 0 && <p className="mt-6">There's no one here yet.</p>}
      {!isLoading && people && people.length > 0 && (
        <ul aria-labelledby={headingId} className="mt-6 divide-y divide-gray-300 dark:divide-gray-700">
          {people.map((person) => (
            <li key={person.personId} className="flex justify-between gap-4 py-2">
              <span className="font-medium break-words">{person.name}</span>
              <span className="text-gray-700 dark:text-gray-300">{ROLE_LABELS[person.role]}</span>
            </li>
          ))}
        </ul>
      )}
      <AddPersonForm onAdded={personAdded} />
    </main>
  );
}
