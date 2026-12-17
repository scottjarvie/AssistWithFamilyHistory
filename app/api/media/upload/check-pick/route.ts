import { NextResponse } from "next/server";
import { z } from "zod";
import { api } from "@/convex/_generated/api";
import { getAuthedConvexClient } from "@/lib/convex/server";

const Pick = z.strictObject({ count: z.number().int().positive() });
const headers = { "Cache-Control": "private, no-store" };

function refuse(error: string, status: number) {
  return NextResponse.json({ error }, { status, headers });
}

export async function POST(request: Request) {
  const pick = Pick.safeParse(await request.json().catch(() => null));
  if (!pick.success) return refuse("The file selection could not be checked.", 400);

  try {
    const client = await getAuthedConvexClient({ requireAuthentication: true });
    const storage = await client.action(api.usageLimits.ownerStorage, {});
    const plan = storage?.plan;
    if (plan === "free" || plan === "pro") {
      const limit = plan === "free" ? 50 : 200;
      if (pick.data.count > limit) {
        const name = plan === "free" ? "Free" : "Pro";
        return refuse(`Your ${name} plan allows up to ${limit} files per selection. Choose fewer files and try again.`, 413);
      }
      return NextResponse.json({ approved: true }, { headers });
    }
  } catch {
    // Fail closed when the signed-in plan cannot be resolved.
  }
  return refuse("Your plan could not be verified. Try selecting the files again.", 503);
}
