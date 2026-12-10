/**
 * /api/usage-limits/pro-passes — the operator's friend and tester Pro pass card.
 *
 *   GET  ?kind=count&status&search                  → per-status counts
 *   GET  ?status&search&numItems[&cursor]            → one page, newest grant first
 *   POST { action, args }                            → grant, extend, revoke or regrant
 *
 * No billing: a pass is complimentary Pro storage for a set time. Two gates, both
 * server-side: the operator allowlist here (ADMIN_USER_IDS, same as the admin
 * page) and the Convex control-plane admin check on every function call, made
 * with the signed-in person's own Convex token. Nothing from the browser decides
 * who is an admin.
 */
import { NextRequest, NextResponse } from "next/server";
import { api } from "@/convex/_generated/api";
import { proPassSearchProblem } from "@/convex/lib/usageLimits/proPassAdmin";
import { getAuthedConvexClient, isConvexConfigured } from "@/lib/convex/server";
import { getVaultAccessContext } from "@/lib/vault/server";
import { isAdminUser } from "@/lib/auth/admin";
import { parseProPassQuery, proPassRefusal, ProPassActionSchema } from "@/lib/proPasses/adminRequest";

export const dynamic = "force-dynamic";

const noStore = { "Cache-Control": "no-store" };
const refuse = (status: number, code: string, message: string) =>
  NextResponse.json({ error: { code, message } }, { status, headers: noStore });

/** The signed-in operator's Convex client, or null for everyone else. */
async function operatorClient() {
  if (!isConvexConfigured()) return null;
  try {
    const { userId } = await getVaultAccessContext();
    if (!isAdminUser(userId)) return null;
    return await getAuthedConvexClient({ requireAuthentication: true });
  } catch {
    return null;
  }
}

export async function GET(request: NextRequest) {
  const client = await operatorClient();
  if (!client) return refuse(403, "not_admin", "Only an admin can manage Pro passes");
  const searchProblem = proPassSearchProblem(request.nextUrl.searchParams.get("search") ?? "");
  if (searchProblem) return refuse(400, "invalid_search", searchProblem);
  const query = parseProPassQuery(request.nextUrl.searchParams);
  if (!query) return refuse(400, "invalid_request", "That request is not valid");
  try {
    const result = query.kind === "count"
      ? await client.query(api.proPasses.countProPasses, { status: query.status, search: query.search })
      : await client.query(api.proPasses.listProPasses, {
        status: query.status,
        search: query.search,
        paginationOpts: query.paginationOpts,
      });
    return NextResponse.json(result, { headers: noStore });
  } catch (error) {
    const refusal = proPassRefusal(error);
    return refuse(refusal.code === "not_admin" ? 403 : 400, refusal.code, refusal.message);
  }
}

export async function POST(request: NextRequest) {
  const client = await operatorClient();
  if (!client) return refuse(403, "not_admin", "Only an admin can manage Pro passes");
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return refuse(400, "invalid_request", "That request is not valid");
  }
  const parsed = ProPassActionSchema.safeParse(body);
  if (!parsed.success) return refuse(400, "invalid_request", "That request is not valid");
  try {
    const { action, args } = parsed.data;
    const result = action === "grant"
      ? await client.mutation(api.proPasses.grantFriendProPass, args)
      : action === "extend"
        ? await client.mutation(api.proPasses.extendFriendProPass, args)
        : action === "revoke"
          ? await client.mutation(api.proPasses.revokeFriendProPass, args)
          : await client.mutation(api.proPasses.regrantFriendProPass, args);
    return NextResponse.json(result, { headers: noStore });
  } catch (error) {
    const refusal = proPassRefusal(error);
    return refuse(refusal.code === "not_admin" ? 403 : 400, refusal.code, refusal.message);
  }
}
