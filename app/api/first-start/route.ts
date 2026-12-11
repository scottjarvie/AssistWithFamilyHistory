import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { api } from "@/convex/_generated/api";
import { getAuthedConvexClient, getConvexRuntimeIssue, isConvexConfigured } from "@/lib/convex/server";
import { getVaultAccessContext } from "@/lib/vault/server";
import { classifyConvexWriteFailure } from "@/lib/convex/writeOutcome";

const PersonSchema = z.object({
  given: z.string().trim().max(100),
  surname: z.string().trim().max(100).optional(),
  living: z.boolean(),
}).refine(name => Boolean(name.given || name.surname), { message: "Supply a given name or surname." });

const FirstStartSchema = z.object({
  operationId: z.string().trim().min(1).max(160),
  startingPerson: PersonSchema,
  relatedPerson: PersonSchema,
  relationship: z.enum(["parent", "child", "partner"]),
});

const EMPTY_WORKSPACE_REFUSAL = "only available in an empty private workspace";
const NOT_SAVED_DETAILS = "Nothing was saved. Review the form and try again.";

export async function POST(request: NextRequest) {
  if (!isConvexConfigured()) {
    const issue = getConvexRuntimeIssue();
    return NextResponse.json(
      { success: false, outcome: "not_saved", error: issue.title, details: NOT_SAVED_DETAILS },
      { status: issue.statusCode },
    );
  }

  // Becomes true just before the mutation leaves this server. Until then a
  // failure provably saved nothing; afterwards the outcome may be unknown.
  let sent = false;
  try {
    const parsed = FirstStartSchema.safeParse(await request.json());
    if (!parsed.success) {
      return NextResponse.json(
        { success: false, outcome: "not_saved", error: "Check the names, relationship, and living status before saving." },
        { status: 400 },
      );
    }

    const { vaultOwnerId, mode } = await getVaultAccessContext();
    const client = await getAuthedConvexClient({ requireAuthentication: mode === "user" });
    sent = true;
    const result = await client.mutation(api.vaultMutations.startPrivateWorkspace, {
      vaultOwnerId,
      ...parsed.data,
    });

    return NextResponse.json(
      {
        success: true,
        ...result,
        personPath: `/app/people/${result.startingPersonId}`,
      },
      { status: result.deduplicated ? 200 : 201 },
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    if (message.includes(EMPTY_WORKSPACE_REFUSAL)) {
      return NextResponse.json(
        { success: false, outcome: "not_saved", error: "This workspace already has family-history work. Open People to continue there." },
        { status: 409 },
      );
    }
    const issue = getConvexRuntimeIssue(error);
    if (classifyConvexWriteFailure(error, { sent, knownRefusals: [EMPTY_WORKSPACE_REFUSAL] }) === "unknown") {
      return NextResponse.json(
        {
          success: false,
          outcome: "unknown",
          error: "We could not confirm whether this save finished.",
          details: "Save again with the same request. It cannot create a second copy.",
        },
        { status: 503 },
      );
    }
    return NextResponse.json(
      { success: false, outcome: "not_saved", error: issue.title, details: NOT_SAVED_DETAILS },
      { status: issue.statusCode },
    );
  }
}
