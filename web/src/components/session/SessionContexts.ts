import { createContext } from "react";

// localStorage shares the token across tabs and keeps it until it expires or
// the user signs out.
export const TOKEN_KEY = "accessToken";

export interface Session {
  // The signed-in user's access token, or null when nobody is signed in.
  token: string | null;
}

export interface SessionActions {
  setSession: (token: string) => void;
  clearSession: () => void;
}

export const SessionContext = createContext<Session>({ token: null });

export const SessionActionsContext = createContext<SessionActions>({
  setSession: () => {},
  clearSession: () => {},
});
