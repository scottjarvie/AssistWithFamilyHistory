"use client";

import { useEffect, useState } from "react";
import { AdminUsersView } from "./commandCenter/AdminCommandCenter";
import type { AdminUserRow } from "./commandCenter/contract";
import { withRealUserQuotas } from "./adminDisplay";

export function AdminUsersReport({ users, generatedAt }: { users: AdminUserRow[]; generatedAt: number }) {
  const [clock, setClock] = useState<number | null>(null);
  useEffect(() => {
    const tick = () => setClock(Date.now());
    const initial = window.setTimeout(tick, 0);
    const timer = window.setInterval(tick, 60_000);
    return () => {
      window.clearTimeout(initial);
      window.clearInterval(timer);
    };
  }, []);

  return (
    <>
      <AdminUsersView users={withRealUserQuotas(users)} now={Math.max(generatedAt, clock ?? generatedAt)} generatedAt={generatedAt} />
      <p className="acc-footnote">Last seen is the latest activity recorded in the account snapshot.</p>
    </>
  );
}
