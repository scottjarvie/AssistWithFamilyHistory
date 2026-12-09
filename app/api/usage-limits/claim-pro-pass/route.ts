/**
 * /api/usage-limits/claim-pro-pass — bind the signed-in person's own email-only
 * Pro pass to their account, so their AI connection sees it too.
 *
 * Convex decides everything: the person's own website session and verified
 * email, checked against signed Clerk account events showing their account
 * holds that address now, and only a pass no account holds yet. The answer is
 * a boolean; no pass, email or note ever comes back.
 */
import { NextResponse } from "next/server";
import { api } from "@/convex/_generated/api";
import { getAuthedConvexClient, isConvexConfigured } from "@/lib/convex/server";
import { getVaultAccessContext } from "@/lib/vault/server";

export const dynamic = "force-dynamic";

export async function POST() {
  const headers = { "Cache-Control": "no-store" };
  if (!isConvexConfigured()) return NextResponse.json({ claimed: false }, { headers });
  try {
    const { mode } = await getVaultAccessContext();
    if (mode !== "user") return NextResponse.json({ claimed: false }, { headers });
    const client = await getAuthedConvexClient({ requireAuthentication: true });
    const result = await client.mutation(api.proPasses.claimEmailProPass, {});
    return NextResponse.json({ claimed: result.claimed === true }, { headers });
  } catch {
    return NextResponse.json({ claimed: false }, { status: 200, headers });
  }
}
