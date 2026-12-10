import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import { getAuthedConvexClient, getConvexRuntimeIssue } from "@/lib/convex/server";
import { getVaultAccessContext } from "@/lib/vault/server";

const recordId = z.string().min(1).max(100);
const command = z.discriminatedUnion("action", [
  z.object({ action: z.literal("undo"), decisionId: recordId }),
  z.object({
    action: z.enum(["accept", "reject", "dismiss"]),
    decisionId: recordId,
    expectedUpdatedAt: z.number(),
    choiceId: recordId.optional(),
    versions: z.array(z.object({ id: recordId, updatedAt: z.number() })).max(41),
  }),
]);

function failure(error: unknown) {
  const issue = getConvexRuntimeIssue(error);
  return NextResponse.json({ error: issue.description }, { status: issue.statusCode });
}

export async function GET(req: NextRequest) {
  try {
    const { vaultOwnerId } = await getVaultAccessContext();
    const client = await getAuthedConvexClient();
    const requested = req.nextUrl.searchParams.get("view");
    const view = requested === "ledger" || requested === "resolved" ? requested : "open";
    return NextResponse.json(await client.mutation(api.queue.listEvidenceDecisions, {
      vaultOwnerId, view,
      paginationOpts: { numItems: 12, cursor: req.nextUrl.searchParams.get("cursor") },
    }), { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    return failure(error);
  }
}

export async function POST(req: NextRequest) {
  try {
    const parsed = command.safeParse(await req.json());
    if (!parsed.success) return NextResponse.json({ error: "Invalid decision." }, { status: 400 });
    const { vaultOwnerId } = await getVaultAccessContext();
    const client = await getAuthedConvexClient();
    const decisionId = parsed.data.decisionId as Id<"evidenceDecisions">;
    if (parsed.data.action === "undo") {
      await client.mutation(api.queue.undoAutoAccept, { vaultOwnerId, decisionId });
    } else {
      await client.mutation(api.queue.resolveEvidenceDecision, { ...parsed.data, vaultOwnerId, decisionId });
    }
    return NextResponse.json({ success: true });
  } catch (error) {
    return failure(error);
  }
}
