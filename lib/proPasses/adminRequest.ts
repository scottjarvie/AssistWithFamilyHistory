/**
 * The admin Pro pass card's requests, checked before they reach Convex.
 *
 * Shapes only. Who may act is decided by Convex on every call (the shared kit's
 * admin guard); the route also refuses anyone outside the operator allowlist.
 */
import { z } from "zod";
import { PRO_PASS_MAX_SEARCH_LENGTH } from "../../convex/lib/usageLimits/proPassAdmin";

export const PRO_PASS_PAGE_DEFAULT = 50;
export const PRO_PASS_PAGE_MAX = 200;
const MAX_CURSOR = 4096;

const FILTERS = ["all", "live", "active", "expiring_soon", "expired", "revoked"] as const;
export type ProPassListFilter = (typeof FILTERS)[number];

const text = (max: number) => z.string().max(max);
const optionalText = z.union([z.string().max(2000), z.null()]).optional();
const operationId = text(128);
const rowArgs = { passId: text(128), operationId, expectedRevision: text(512) };

/** POST body: one admin action and exactly the Convex mutation's arguments. */
export const ProPassActionSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("grant"),
    args: z.object({
      email: optionalText,
      userId: optionalText,
      durationDays: z.number().int().optional(),
      note: optionalText,
      operationId,
    }).strict(),
  }),
  z.object({ action: z.literal("extend"), args: z.object({ ...rowArgs, extraDays: z.number().int().optional() }).strict() }),
  z.object({ action: z.literal("revoke"), args: z.object({ ...rowArgs, reason: optionalText }).strict() }),
  z.object({ action: z.literal("regrant"), args: z.object({ ...rowArgs, durationDays: z.number().int().optional(), note: optionalText }).strict() }),
]);
export type ProPassActionRequest = z.infer<typeof ProPassActionSchema>;

export type ProPassListQuery = {
  kind: "list";
  status: ProPassListFilter;
  search: string;
  paginationOpts: { numItems: number; cursor: string | null };
};
export type ProPassCountQuery = { kind: "count"; status: ProPassListFilter; search: string };

/**
 * GET search params: a list page (from `cursor`) or the counts. An `endCursor`
 * (a range read that could pass the server's row and byte budgets) is refused.
 */
export function parseProPassQuery(params: URLSearchParams): ProPassListQuery | ProPassCountQuery | null {
  const statusText = params.get("status") ?? "all";
  if (!(FILTERS as readonly string[]).includes(statusText)) return null;
  const status = statusText as ProPassListFilter;
  const search = params.get("search") ?? "";
  if (search.length > PRO_PASS_MAX_SEARCH_LENGTH) return null;
  if (params.get("kind") === "count") return { kind: "count", status, search };
  const numText = params.get("numItems");
  const numItems = numText === null ? PRO_PASS_PAGE_DEFAULT : Number(numText);
  if (!Number.isInteger(numItems) || numItems < 1 || numItems > PRO_PASS_PAGE_MAX) return null;
  if (params.has("endCursor")) return null;
  const cursor = params.get("cursor");
  if (cursor !== null && (cursor === "" || cursor.length > MAX_CURSOR)) return null;
  return { kind: "list", status, search, paginationOpts: { numItems, cursor } };
}

/** The plain refusal a Convex error carries (`{ code, message }`), or a generic one. Never a stack. */
export function proPassRefusal(error: unknown): { code: string; message: string } {
  const data = error && typeof error === "object" ? (error as { data?: unknown }).data : undefined;
  if (data && typeof data === "object") {
    const { code, message } = data as { code?: unknown; message?: unknown };
    if (typeof code === "string" && typeof message === "string") return { code: code.slice(0, 64), message: message.slice(0, 300) };
  }
  return { code: "unavailable", message: "That did not work. Try again." };
}
