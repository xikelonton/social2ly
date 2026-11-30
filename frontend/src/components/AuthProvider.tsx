import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import * as client from '../api/client';
import { api } from '../api/endpoints';
import type { User } from '../types/api';

type Status = 'loading' | 'authenticated' | 'anonymous';

interface AuthCtx {
  status: Status;
  user: User | null;
  /** Message shown on the login page after an expired session. */
  notice: string | null;
  login: (email: string, password: string) => Promise<void>;
  logout: () => Promise<void>;
  refreshMe: () => Promise<void>;
}

const Ctx = createContext<AuthCtx | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<Status>('loading');
  const [user, setUser] = useState<User | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    client.onAuthFailure(() => {
      setUser(null);
      setStatus('anonymous');
      setNotice('Phiên đăng nhập đã hết hạn, vui lòng đăng nhập lại.');
    });
    let cancelled = false;
    // Silent refresh on load: the refresh cookie (HttpOnly) may still be valid.
    (async () => {
      const ok = await client.refreshAccessToken();
      if (!ok) {
        if (!cancelled) setStatus('anonymous');
        return;
      }
      try {
        const me = await api.me();
        if (!cancelled) {
          setUser(me);
          setStatus('authenticated');
        }
      } catch {
        if (!cancelled) setStatus('anonymous');
      }
    })();
    return () => {
      cancelled = true;
      client.onAuthFailure(null);
    };
  }, []);

  const login = useCallback(async (email: string, password: string) => {
    await client.login(email, password);
    const me = await api.me();
    setUser(me);
    setNotice(null);
    setStatus('authenticated');
  }, []);

  const logout = useCallback(async () => {
    await client.logout();
    setUser(null);
    setNotice(null);
    setStatus('anonymous');
  }, []);

  const refreshMe = useCallback(async () => {
    setUser(await api.me());
  }, []);

  const value = useMemo(
    () => ({ status, user, notice, login, logout, refreshMe }),
    [status, user, notice, login, logout, refreshMe],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useAuth(): AuthCtx {
  const v = useContext(Ctx);
  if (!v) throw new Error('useAuth must be used inside <AuthProvider>');
  return v;
}
