import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import { activeQueueWebsiteSession } from "@/lib/queue/websiteSession";

export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" } as const;
/** Each prepare call builds one bounded page; a larger Queue continues on the next press. */
const PREPARE_PAGES = 40;

const StartSchema = z.object({
  minutes: z.union([z.literal(15), z.literal(30)]),
  opKey: z.string().regex(/^[A-Za-z0-9_-]{8,100}$/),
  expectedGeneration: z.number().int().min(0),
  grantId: z.string().min(1).max(64).optional(),
  renewHandle: z.string().min(1).max(100).optional(),
}).strict();
const StopSchema = z.object({ handle: z.string().min(1).max(100).optional() }).strict();

function json(body: unknown, status = 200) {
  return NextResponse.json(body, { status, headers: NO_STORE });
}

/** The person's watch state and the connections that can carry a watch. */
export async function GET() {
  const session = await activeQueueWebsiteSession();
  if (!session) return json({ error: "unauthorized" }, 401);
  try {
    return json(await session.client.action(api.queuePulse.watchOptions, { vaultOwnerId: session.vaultOwnerId }));
  } catch {
    return json({ error: "unavailable" }, 503);
  }
}

/** Prepare the pulse counts, then start (or renew) a watch for one connection. */
export async function POST(request: NextRequest) {
  const session = await activeQueueWebsiteSession();
  if (!session) return json({ ok: false, reason: "unauthorized" }, 401);
  const { client, vaultOwnerId } = session;
  const parsed = StartSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return json({ ok: false, reason: "invalid" }, 400);
  try {
    let ready = false;
    for (let page = 0; page < PREPARE_PAGES && !ready; page += 1) {
      ready = (await client.mutation(api.queuePulse.prepare, { vaultOwnerId })).ready;
    }
    if (!ready) return json({ ok: false, reason: "not_ready" }, 409);
    const { grantId, ...rest } = parsed.data;
    const result = await client.mutation(api.queuePulse.startWatch, {
      vaultOwnerId, ...rest, ...(grantId ? { grantId: grantId as Id<"mcpGrants"> } : {}),
    });
    return json(result, result.ok ? 200 : 409);
  } catch {
    return json({ ok: false, reason: "unavailable" }, 503);
  }
}

/** Stop the given watch, or the person's current watch (sign-out). */
export async function DELETE(request: NextRequest) {
  const session = await activeQueueWebsiteSession();
  if (!session) return json({ stopped: false }, 401);
  const parsed = StopSchema.safeParse(await request.json().catch(() => ({})));
  if (!parsed.success) return json({ stopped: false }, 400);
  try {
    return json(await session.client.mutation(api.queuePulse.stopWatch, { vaultOwnerId: session.vaultOwnerId, ...parsed.data }));
  } catch {
    return json({ stopped: false }, 503);
  }
}
