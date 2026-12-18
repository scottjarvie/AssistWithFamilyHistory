"use client";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { usePathname } from "next/navigation";

export type QueueCounts = { suggestions: number; needsInput: number } | null;
const QueueCountsContext = createContext({
  counts: undefined as QueueCounts | undefined,
  publish: (_counts: QueueCounts) => {},
});

export function QueueNavCountsProvider({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const [counts, setCounts] = useState<QueueCounts | undefined>(undefined);
  const received = useRef(false);
  const inFlight = useRef<AbortController | null>(null);
  const publish = useCallback((next: QueueCounts) => {
    inFlight.current?.abort();
    inFlight.current = null;
    received.current = true;
    setCounts(next);
  }, []);
  const refresh = useCallback(() => {
    if (inFlight.current) return;
    const request = new AbortController();
    inFlight.current = request;
    void fetch("/api/queue?counts=true", { cache: "no-store", signal: request.signal })
      .then(response => response.json())
      .then(payload => {
        if (!request.signal.aborted) publish(payload.success && payload.counts?.available ? payload.counts : null);
      })
      .catch(() => { if (!request.signal.aborted) publish(null); });
  }, [publish]);
  useEffect(() => {
    if (pathname !== "/app/queue" && !received.current) refresh();
  }, [pathname, refresh]);
  useEffect(() => {
    window.addEventListener("focus", refresh);
    return () => {
      window.removeEventListener("focus", refresh);
      inFlight.current?.abort();
      inFlight.current = null;
    };
  }, [refresh]);
  const value = useMemo(() => ({ counts, publish }), [counts, publish]);
  return <QueueCountsContext.Provider value={value}>{children}</QueueCountsContext.Provider>;
}

export function useQueueNavCounts() {
  return useContext(QueueCountsContext);
}

export function QueueNavCounts(){
 const { counts } = useContext(QueueCountsContext);
 if(!counts)return null;
 // Scope: Queue requests only. Evidence decisions on the Queue page are counted there, not here.
 return <span className="ml-auto inline-flex gap-1.5">{counts.needsInput>0&&<span aria-label={`${counts.needsInput} ${counts.needsInput===1?"request needs":"requests need"} your input`} title="Queue requests that need your input" className="rounded-full bg-primary px-2 text-xs font-semibold text-primary-foreground">{counts.needsInput}</span>}{counts.suggestions>0&&<span aria-label={`${counts.suggestions} AI ${counts.suggestions===1?"suggestion":"suggestions"} to review`} title="AI suggestions waiting for you to accept or dismiss" className="rounded-full border border-current px-1.5 text-xs font-semibold">{counts.suggestions}</span>}</span>;
}
