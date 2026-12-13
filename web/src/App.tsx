import { useEffect } from "react";
import type { ReactNode } from "react";
import { Navigate, Route, Routes, useLocation } from "react-router";
import Dashboard from "./components/dashboard/Dashboard.tsx";
import { useCaller } from "./components/layout/CallerHooks.ts";
import SignedInLayout from "./components/layout/SignedInLayout.tsx";
import Login from "./components/login/Login.tsx";
import People from "./components/people/People.tsx";
import Schedule from "./components/schedule/Schedule.tsx";
import { useSession } from "./components/session/SessionHooks.ts";
import SignUp from "./components/signup/SignUp.tsx";
import VerifyEmail from "./components/verify/VerifyEmail.tsx";
import { isLeader } from "./model/Caller.ts";

// Signed-out visitors can only reach the login, sign-up and verify screens,
// and signed-in users can't reach them. Clearing the session switches the routes, so any page a
// signed-out visitor opens sends them to /login.
export default function App() {
  const { token } = useSession();
  const { pathname } = useLocation();
  useEffect(() => {
    const titles: Record<string, string> = {
      "/assignments": "My assignments",
      "/schedule": "Schedule",
      "/people": "People",
      "/login": "Log in",
      "/signup": "Sign up",
      "/verify": "Verify email",
    };
    const page = titles[pathname];
    document.title = page ? `${page} · Sunday School Scheduler` : "Sunday School Scheduler";
  }, [pathname]);
  return token ? <SignedInRoutes /> : <SignedOutRoutes />;
}

// Leaders land on the schedule and teachers on their assignments. Teachers
// who open /schedule or /people go to their assignments too, since the API
// would refuse them anyway.
function SignedInRoutes() {
  return (
    <Routes>
      <Route element={<SignedInLayout />}>
        <Route index element={<Landing />} />
        <Route path="/assignments" element={<Dashboard />} />
        <Route
          path="/schedule"
          element={
            <LeadersOnly>
              <Schedule />
            </LeadersOnly>
          }
        />
        <Route
          path="/people"
          element={
            <LeadersOnly>
              <People />
            </LeadersOnly>
          }
        />
      </Route>
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}

function Landing() {
  return <Navigate to={isLeader(useCaller()) ? "/schedule" : "/assignments"} replace />;
}

function LeadersOnly({ children }: { children: ReactNode }) {
  return isLeader(useCaller()) ? children : <Navigate to="/assignments" replace />;
}

function SignedOutRoutes() {
  return (
    <Routes>
      <Route path="/login" element={<Login />} />
      <Route path="/signup" element={<SignUp />} />
      <Route path="/verify" element={<VerifyEmail />} />
      <Route path="*" element={<Navigate to="/login" replace />} />
    </Routes>
  );
}
