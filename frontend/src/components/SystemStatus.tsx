import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { api } from '../api/endpoints';
import type { GlobalStop, SystemInfo } from '../types/api';

interface SystemStatusCtx {
  info: SystemInfo | null;
  globalStop: GlobalStop | null;
  reload: () => void;
  setGlobalStop: (g: GlobalStop) => void;
}

const Ctx = createContext<SystemStatusCtx | null>(null);
const POLL_MS = 60_000;

export function SystemStatusProvider({ children }: { children: ReactNode }) {
  const [info, setInfo] = useState<SystemInfo | null>(null);
  const [globalStop, setGlobalStop] = useState<GlobalStop | null>(null);
  const [tick, setTick] = useState(0);

  useEffect(() => {
    let cancelled = false;
    api.systemInfo().then((i) => !cancelled && setInfo(i), () => undefined);
    api.globalStop().then((g) => !cancelled && setGlobalStop(g), () => undefined);
    const t = window.setInterval(() => {
      api.globalStop().then((g) => !cancelled && setGlobalStop(g), () => undefined);
    }, POLL_MS);
    return () => {
      cancelled = true;
      window.clearInterval(t);
    };
  }, [tick]);

  const reload = useCallback(() => setTick((x) => x + 1), []);
  const value = useMemo(() => ({ info, globalStop, reload, setGlobalStop }), [info, globalStop, reload]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useSystemStatus(): SystemStatusCtx {
  const v = useContext(Ctx);
  if (!v) throw new Error('useSystemStatus must be used inside <SystemStatusProvider>');
  return v;
}
