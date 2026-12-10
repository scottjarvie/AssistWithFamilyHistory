"use client";
import { AdminNotAvailable } from "@/components/admin/commandCenter/AdminCommandCenter";
import { AdminLink } from "@/components/admin/AdminChrome";

/** What a page shows when its guarded data is refused: the same plain "Not available". */
export function AdminUnavailable() {
  return <AdminNotAvailable LinkComponent={AdminLink} />;
}
