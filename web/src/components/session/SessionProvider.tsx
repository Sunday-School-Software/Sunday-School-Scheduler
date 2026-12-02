import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { SessionActionsContext, SessionContext, TOKEN_KEY } from "./SessionContexts.ts";

export default function SessionProvider({ children }: { children: ReactNode }) {
  const [token, setToken] = useState(() => localStorage.getItem(TOKEN_KEY));

  useEffect(() => {
    const syncSession = (event: StorageEvent) => {
      if (event.key === TOKEN_KEY || event.key === null) {
        setToken(event.key === null ? null : event.newValue);
      }
    };

    window.addEventListener("storage", syncSession);
    return () => window.removeEventListener("storage", syncSession);
  }, []);

  const setSession = useCallback((newToken: string) => {
    localStorage.setItem(TOKEN_KEY, newToken);
    setToken(newToken);
  }, []);

  const clearSession = useCallback(() => {
    localStorage.removeItem(TOKEN_KEY);
    setToken(null);
  }, []);

  const session = useMemo(() => ({ token }), [token]);
  const actions = useMemo(() => ({ setSession, clearSession }), [setSession, clearSession]);

  return (
    <SessionContext.Provider value={session}>
      <SessionActionsContext.Provider value={actions}>{children}</SessionActionsContext.Provider>
    </SessionContext.Provider>
  );
}
