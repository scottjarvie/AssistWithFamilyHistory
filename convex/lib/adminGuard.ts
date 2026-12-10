/**
 * The one admin guard for the Admin Command Center (shared kit, see
 * convex/lib/adminCommandCenter/convex-guard.ts). It wraps Family History's
 * existing control-plane admin check: a website person session whose Clerk
 * subject is in TRUST_BOUNDARY_SUPER_ADMIN_IDS and whose account was not
 * deleted (proPassDeletedAccounts), exactly as convex/proPasses.ts checks it.
 *
 * Every refusal is the same: ConvexError { code: "ADMIN_FORBIDDEN", message:
 * "Not available" }, so a caller never learns why. Read-only: nothing here
 * changes who is admin.
 */
import { ConvexError } from "convex/values";
import type { QueryCtx } from "../_generated/server";
import { requireProPassAdmin } from "../proPasses";
import { createAdminGuard } from "./adminCommandCenter/convex-guard";

export type AdminGuardCtx = Pick<QueryCtx, "auth" | "db">;

export const adminGuard = createAdminGuard<AdminGuardCtx, { subject: string }>({
  resolveAdmin: async (ctx) => {
    // Throws for signed out, OAuth/AI identities, non-admins and deleted accounts.
    const subject = await requireProPassAdmin(ctx);
    return { isAdmin: true, admin: { subject } };
  },
  forbidden: () => new ConvexError({ code: "ADMIN_FORBIDDEN", message: "Not available" }),
});

export const { requireAdmin } = adminGuard;
