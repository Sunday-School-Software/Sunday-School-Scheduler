import { useEffect, useRef, useState } from "react";
import { NavLink, Outlet, useNavigate } from "react-router";
import { isLeader, type Caller } from "../../model/Caller.ts";
import {
  SignedInLayoutPresenter,
  type SignedInLayoutView,
} from "../../presenter/SignedInLayoutPresenter.ts";
import ErrorMessage from "../error/ErrorMessage.tsx";
import { useErrorMessage } from "../error/ErrorMessageHooks.ts";
import { useSession, useSessionActions } from "../session/SessionHooks.ts";

interface Props {
  presenter?: SignedInLayoutPresenter;
}

// Blue-700 is too dark against the dark navbar for a visible ring, so dark mode uses blue-400.
const focusRing =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700 dark:focus-visible:outline-blue-400";

const navLinkClasses = ({ isActive }: { isActive: boolean }) =>
  `rounded-md px-2 py-1 font-medium hover:bg-gray-200 dark:hover:bg-gray-700 ${focusRing} ${
    isActive ? "underline underline-offset-4" : ""
  }`;

// The header every signed-in page shares, with Sign out, and links between the
// schedule, the people page and the leader's own assignments for leaders. It loads who's signed
// in first, and shows the page once it knows.
export default function SignedInLayout(props: Props) {
  const [caller, setCaller] = useState<Caller | null>(null);
  const { errorMessage, displayErrorMessage } = useErrorMessage();

  const navigate = useNavigate();
  const { token } = useSession();
  const { clearSession } = useSessionActions();

  const listener: SignedInLayoutView = {
    setCaller,
    displayErrorMessage,
    clearSession,
    navigateToLogin: () => void navigate("/login"),
  };

  const presenterRef = useRef<SignedInLayoutPresenter | null>(null);
  if (presenterRef.current == null) {
    presenterRef.current = props.presenter ?? new SignedInLayoutPresenter(listener);
  }

  // StrictMode runs this twice in development, which only repeats a read.
  useEffect(() => {
    void presenterRef.current!.loadCaller(token!);
  }, [token]);

  return (
    <>
      <header className="border-b border-gray-300 bg-gray-100 dark:border-gray-700 dark:bg-gray-800">
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-4 py-3">
          <p className="font-heading text-lg font-bold">Sunday School Scheduler</p>
          <div className="flex flex-wrap items-center gap-2">
            {caller && isLeader(caller) && (
              <nav aria-label="Pages" className="flex gap-1">
                <NavLink to="/schedule" className={navLinkClasses}>
                  Schedule
                </NavLink>
                <NavLink to="/people" className={navLinkClasses}>
                  People
                </NavLink>
                <NavLink to="/assignments" className={navLinkClasses}>
                  Your assignments
                </NavLink>
              </nav>
            )}
            <button
              type="button"
              onClick={() => void presenterRef.current!.logOut(token!)}
              className={`rounded-md border border-gray-400 px-3 py-1.5 font-medium hover:bg-gray-200 dark:hover:bg-gray-700 ${focusRing}`}
            >
              Sign out
            </button>
          </div>
        </div>
      </header>
      {caller ? (
        <Outlet context={caller} />
      ) : (
        <main className="mx-auto max-w-2xl px-4 py-8">
          <div role="status">{!errorMessage && <p>Loading…</p>}</div>
          <ErrorMessage message={errorMessage} />
        </main>
      )}
    </>
  );
}
