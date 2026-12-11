import type { NextRequest } from "next/server";
import { api } from "@/convex/_generated/api";
import { QUEUE2_PULSE_CACHE_CONTROL } from "@/convex/lib/queue2Kit/contract";
import { isConvexConfigured } from "@/lib/convex/server";
import {
  queuePulseBody, queuePulseFailure, settleQueuePulseReply, QUEUE_PULSE_HTTP_STATUS, type QueuePulseReply,
} from "@/lib/queue/pulseWire";
import { activeQueueWebsiteSession } from "@/lib/queue/websiteSession";

export const dynamic = "force-dynamic";

function reply(raw: QueuePulseReply, status?: number): Response {
  const result = settleQueuePulseReply(raw);
  return new Response(queuePulseBody(result), {
    status: status ?? (result.ok ? 200 : QUEUE_PULSE_HTTP_STATUS[result.error]),
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": QUEUE2_PULSE_CACHE_CONTROL,
      "X-Content-Type-Options": "nosniff",
    },
  });
}

/** Zero-write Queue pulse for the signed-in person: one action over one internal query. */
export async function GET(request: NextRequest): Promise<Response> {
  const session = await activeQueueWebsiteSession();
  if (!session) return reply(queuePulseFailure("unauthorized"));
  if (!isConvexConfigured()) return reply(queuePulseFailure("not_ready"), 503);
  const handle = request.nextUrl.searchParams.get("handle");
  try {
    return reply(await session.client.action(api.queuePulse.readForWebsite, {
      vaultOwnerId: session.vaultOwnerId, ...(handle === null ? {} : { handle }),
    }));
  } catch {
    return reply(queuePulseFailure("not_ready"), 503);
  }
}
