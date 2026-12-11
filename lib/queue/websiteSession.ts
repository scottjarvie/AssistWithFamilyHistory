import type { ConvexHttpClient } from "convex/browser";
import { cookies } from "next/headers";
import { auth } from "@clerk/nextjs/server";
import { getAuthedConvexClient } from "@/lib/convex/server";
import { isClerkEnabled } from "@/lib/clerk/config";
import { localPublicAuthEnabled, verifyLocalSession } from "@/lib/localLiveAuth";

export type QueueWebsiteSession = { client: ConvexHttpClient; vaultOwnerId: string };

/**
 * The person's own, active, un-impersonated website session, or null.
 * Pending sessions, impersonation (`actor` or an `act` claim), any
 * non-active status and every throw from auth()/getToken() count as signed
 * out, never as a partial identity.
 */
export async function activeQueueWebsiteSession(): Promise<QueueWebsiteSession | null> {
  try {
    let vaultOwnerId: string;
    if (localPublicAuthEnabled()) {
      const session = await verifyLocalSession((await cookies()).get("__session")?.value);
      if (!session) return null;
      vaultOwnerId = session.userId;
    } else {
      if (!isClerkEnabled()) return null;
      const session = await auth({ treatPendingAsSignedOut: false });
      if (!session.userId || !session.sessionId) return null;
      if (session.actor) return null;
      const claims = (session.sessionClaims ?? {}) as Record<string, unknown>;
      if (claims.act !== undefined && claims.act !== null) return null;
      if (session.sessionStatus !== "active") return null;
      if (claims.sts === "pending") return null;
      vaultOwnerId = session.userId;
    }
    // Mints the audience-specific Convex token; throws when it cannot.
    const client = await getAuthedConvexClient({ requireAuthentication: true });
    return { client, vaultOwnerId };
  } catch {
    return null;
  }
}
