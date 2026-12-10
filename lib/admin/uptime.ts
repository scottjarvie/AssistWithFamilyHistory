import { headers } from "next/headers";
import { runUptimeChecks, type AdminUptimeCheck } from "@/components/admin/commandCenter/contract";
import { SITE_URL } from "@/lib/site";

/** The origin to check: the canonical site in production, this deployment otherwise. */
async function uptimeOrigin(): Promise<string> {
  if (process.env.VERCEL_ENV === "production") return SITE_URL;
  const h = await headers();
  const host = h.get("x-forwarded-host") ?? h.get("host");
  if (!host) return SITE_URL;
  const proto = h.get("x-forwarded-proto") ?? (host.startsWith("localhost") || host.startsWith("127.0.0.1") ? "http" : "https");
  return `${proto}://${host}`;
}

/**
 * GET /, /mcp and /ai.txt with a 4 s timeout each. Call it only after a guarded
 * admin query succeeded, so only the admin can make the server fetch anything.
 */
export async function checkAdminUptime(): Promise<AdminUptimeCheck[]> {
  return runUptimeChecks((url, init) => fetch(url, { ...init, cache: "no-store" }), await uptimeOrigin(), () => Date.now(), undefined, 4000);
}
