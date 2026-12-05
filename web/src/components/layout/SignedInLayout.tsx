import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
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
// in first, and shows the page once it knows. On a phone, a leader's links and Sign out fold into
// a menu button; a teacher has only Sign out, so it stays in view.
export default function SignedInLayout(props: Props) {
  const [caller, setCaller] = useState<Caller | null>(null);
  const { errorMessage, displayErrorMessage } = useErrorMessage();

  const navigate = useNavigate();
  const { token } = useSession();
  const { clearSession } = useSessionActions();

  const [menuOpen, setMenuOpen] = useState(false);
  const menuId = useId();
  const menuButtonRef = useRef<HTMLButtonElement>(null);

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

  const leader = caller != null && isLeader(caller);
  const closeMenu = () => setMenuOpen(false);

  const closeMenuOnEscape = (event: KeyboardEvent) => {
    if (event.key === "Escape" && menuOpen) {
      closeMenu();
      menuButtonRef.current?.focus();
    }
  };

  return (
    <>
      {/* overflow-x-clip hides the closed menu off the right edge without a sideways scrollbar,
          while still letting the open menu hang below the header. */}
      <header
        className="relative overflow-x-clip border-b border-gray-300 bg-gray-100 dark:border-gray-700 dark:bg-gray-800"
        onKeyDown={closeMenuOnEscape}
      >
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-4 py-3">
          <p className="font-heading text-lg font-bold">Sunday School Scheduler</p>
          {leader && (
            <button
              ref={menuButtonRef}
              type="button"
              aria-expanded={menuOpen}
              aria-controls={menuId}
              onClick={() => setMenuOpen(!menuOpen)}
              className={`rounded-md border border-gray-400 p-1.5 hover:bg-gray-200 sm:hidden dark:hover:bg-gray-700 ${focusRing}`}
            >
              {/* Icon only, with the name for screen readers, so it fits beside the app name at 320px. */}
              <svg aria-hidden="true" viewBox="0 0 20 20" className="size-5" fill="none" stroke="currentColor">
                <path d="M3 5h14M3 10h14M3 15h14" strokeWidth="2" strokeLinecap="round" />
              </svg>
              <span className="sr-only">Menu</span>
            </button>
          )}
          {/* One copy of the links for both widths. Below sm a leader's slide in from the right as a
              panel under the header while the menu is open; invisible keeps them out of the tab order
              when closed, and transitioning it lets the panel finish sliding out first. From sm up
              they're always a row. */}
          <div
            id={menuId}
            className={
              leader
                ? `${menuOpen ? "visible translate-x-0" : "invisible translate-x-full"} absolute top-full right-0 z-10 flex w-56 flex-col items-end gap-2 rounded-bl-md border-b border-l border-gray-300 bg-gray-100 p-4 shadow-md transition-[translate,visibility] duration-200 ease-out motion-reduce:transition-none dark:border-gray-700 dark:bg-gray-800 sm:visible sm:static sm:w-auto sm:translate-x-0 sm:flex-row sm:items-center sm:rounded-none sm:border-0 sm:bg-transparent sm:p-0 sm:shadow-none sm:transition-none dark:sm:bg-transparent`
                : "flex items-center gap-2"
            }
          >
            {leader && (
              <nav aria-label="Pages" className="flex flex-col items-end gap-1 sm:flex-row">
                <NavLink to="/schedule" className={navLinkClasses} onClick={closeMenu}>
                  Schedule
                </NavLink>
                <NavLink to="/people" className={navLinkClasses} onClick={closeMenu}>
                  People
                </NavLink>
                <NavLink to="/assignments" className={navLinkClasses} onClick={closeMenu}>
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
