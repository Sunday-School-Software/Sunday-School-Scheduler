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
  const closeButtonRef = useRef<HTMLButtonElement>(null);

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
  const closeMenuAndRefocus = () => {
    closeMenu();
    menuButtonRef.current?.focus();
  };

  const closeMenuOnEscape = (event: KeyboardEvent) => {
    if (event.key === "Escape" && menuOpen) {
      closeMenuAndRefocus();
    }
  };

  // The open menu covers the Menu button, so focus moves into it.
  useEffect(() => {
    if (menuOpen) {
      closeButtonRef.current?.focus();
    }
  }, [menuOpen]);

  // From sm up the links are a row, so a menu left open while the window widens would only leave
  // the page dimmed and unusable.
  useEffect(() => {
    if (!menuOpen || typeof window.matchMedia !== "function") {
      return;
    }
    const wide = window.matchMedia("(min-width: 40rem)");
    const closeIfWide = () => {
      if (wide.matches) {
        closeMenu();
      }
    };
    wide.addEventListener("change", closeIfWide);
    return () => wide.removeEventListener("change", closeIfWide);
  }, [menuOpen]);

  const signOutButton = (
    <button
      type="button"
      onClick={() => void presenterRef.current!.logOut(token!)}
      className={`rounded-md border border-gray-400 px-3 py-1.5 font-medium hover:bg-gray-200 dark:hover:bg-gray-700 ${focusRing}`}
    >
      Sign out
    </button>
  );

  return (
    <>
      <header
        className="border-b border-gray-300 bg-gray-100 dark:border-gray-700 dark:bg-gray-800"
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
          {/* One copy of the links for both widths. Below sm a leader's are a full-height panel that
              slides in from the right over the page while the menu is open; invisible keeps them out
              of the tab order when closed, and transitioning it lets the panel finish sliding out
              first. From sm up they're always a row. */}
          {leader ? (
            // A screen-sized layer that clips the closed panel waiting off the right edge. Without it,
            // phone browsers count the panel as page width and zoom the whole page out to fit it.
            <div className="pointer-events-none fixed inset-0 z-50 overflow-hidden sm:pointer-events-auto sm:static sm:overflow-visible">
              {/* Darkens the page behind the open menu; a tap on it closes the menu. Screen readers
                  and keyboards don't need it: the page is inert and Escape closes the menu. */}
              <div
                aria-hidden="true"
                onClick={closeMenuAndRefocus}
                className={`absolute inset-0 bg-black/50 transition-opacity duration-200 motion-reduce:transition-none sm:hidden ${
                  menuOpen ? "pointer-events-auto opacity-100" : "opacity-0"
                }`}
              />
              <div
                id={menuId}
                className={`${menuOpen ? "visible translate-x-0" : "invisible translate-x-full"} pointer-events-auto absolute inset-y-0 right-0 flex w-64 max-w-[80vw] flex-col items-end gap-2 overflow-y-auto border-l border-gray-300 bg-gray-100 p-4 shadow-xl transition-[translate,visibility] duration-200 ease-out motion-reduce:transition-none dark:border-gray-700 dark:bg-gray-800 sm:visible sm:static sm:w-auto sm:max-w-none sm:translate-x-0 sm:flex-row sm:items-center sm:overflow-visible sm:border-0 sm:bg-transparent sm:p-0 sm:shadow-none sm:transition-none dark:sm:bg-transparent`}
              >
                <button
                  ref={closeButtonRef}
                  type="button"
                  onClick={closeMenuAndRefocus}
                  className={`mb-2 rounded-md p-1.5 hover:bg-gray-200 sm:hidden dark:hover:bg-gray-700 ${focusRing}`}
                >
                  <svg aria-hidden="true" viewBox="0 0 20 20" className="size-5" fill="none" stroke="currentColor">
                    <path d="M5 5l10 10M15 5L5 15" strokeWidth="2" strokeLinecap="round" />
                  </svg>
                  <span className="sr-only">Close menu</span>
                </button>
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
                {signOutButton}
              </div>
            </div>
          ) : (
            signOutButton
          )}
        </div>
      </header>
      {/* Behind the open menu, the page can't be clicked, tabbed to or read out. */}
      <div inert={menuOpen}>
        {caller ? (
          <Outlet context={caller} />
        ) : (
          <main className="mx-auto max-w-2xl px-4 py-8">
            <div role="status">{!errorMessage && <p>Loading…</p>}</div>
            <ErrorMessage message={errorMessage} />
          </main>
        )}
      </div>
    </>
  );
}
