/**
 * Server helpers for the Admin Command Center (/admin).
 *
 * The admin check is Convex's: `adminCommandCenter.viewerStatus` runs the one
 * admin guard (convex/lib/adminGuard.ts) and answers `{ isAdmin }` only. Any
 * failure (signed out, no Convex, no token) is "not admin", so nothing admin
 * renders, not even for a moment. Read-only: nothing here changes who is admin.
 */
import type { FunctionReference } from "convex/server";
import { api } from "@/convex/_generated/api";
import { getAuthedConvexClient, isConvexConfigured } from "@/lib/convex/server";

export async function getAdminViewerStatus(): Promise<boolean> {
  if (!isConvexConfigured()) return false;
  try {
    const client = await getAuthedConvexClient({ requireAuthentication: true });
    const status = await client.query(api.adminCommandCenter.viewerStatus, {});
    return status?.isAdmin === true;
  } catch {
    return false;
  }
}

/** One guarded admin query, or null when the caller is not the admin (or Convex is unreachable). */
export async function adminQuery<Result>(ref: FunctionReference<"query", "public", Record<string, never>, Result>): Promise<Result | null> {
  if (!isConvexConfigured()) return null;
  try {
    const client = await getAuthedConvexClient({ requireAuthentication: true });
    return await client.query(ref, {});
  } catch {
    return null;
  }
}
