import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { parseProPassQuery, proPassRefusal, ProPassActionSchema, PRO_PASS_PAGE_MAX } from "../lib/proPasses/adminRequest";
import { flattenProPassPages } from "../components/v2/admin/FriendProPasses";

const params = (entries: Record<string, string>) => new URLSearchParams(entries);

test("list queries carry the cursor range exactly and refuse bad input", () => {
  assert.deepEqual(parseProPassQuery(params({})), { kind: "list", status: "all", search: "", paginationOpts: { numItems: 50, cursor: null } });
  assert.deepEqual(parseProPassQuery(params({ status: "live", search: "jo", numItems: "3", cursor: "abc", endCursor: "def" })), {
    kind: "list", status: "live", search: "jo", paginationOpts: { numItems: 3, cursor: "abc", endCursor: "def" },
  });
  assert.deepEqual(parseProPassQuery(params({ kind: "count", status: "revoked" })), { kind: "count", status: "revoked", search: "" });
  for (const bad of [{ status: "paid" }, { numItems: "0" }, { numItems: String(PRO_PASS_PAGE_MAX + 1) }, { numItems: "2.5" }, { cursor: "" }, { endCursor: "" }, { search: "x".repeat(201) }]) {
    assert.equal(parseProPassQuery(params(bad)), null, JSON.stringify(bad));
  }
});

test("actions accept only the Convex mutation's own arguments", () => {
  assert.equal(ProPassActionSchema.safeParse({ action: "grant", args: { email: "a@example.test", operationId: "pp-12345678" } }).success, true);
  // The browser can never send the verified-email proof or pick who granted it.
  assert.equal(ProPassActionSchema.safeParse({ action: "grant", args: { email: "a@example.test", operationId: "pp-12345678", userEmailVerified: true } }).success, false);
  assert.equal(ProPassActionSchema.safeParse({ action: "grant", args: { email: "a@example.test", operationId: "pp-12345678", grantedBy: "x" } }).success, false);
  assert.equal(ProPassActionSchema.safeParse({ action: "revoke", args: { passId: "p", operationId: "pp-12345678" } }).success, false);
  assert.equal(ProPassActionSchema.safeParse({ action: "purchase", args: {} }).success, false);
});

test("refusals keep the plain message and never a stack", () => {
  assert.deepEqual(proPassRefusal({ data: { code: "stale", message: "This pass changed since you opened it." } }), { code: "stale", message: "This pass changed since you opened it." });
  assert.deepEqual(proPassRefusal(new Error("at secret (file.ts:1)")), { code: "unavailable", message: "That did not work. Try again." });
});

test("loaded pages flatten in server order with each pass once", () => {
  const row = (id: string) => ({ id }) as never;
  assert.deepEqual(
    flattenProPassPages([
      { cursor: null, endCursor: "a", rows: [row("3"), row("2")], isDone: false },
      { cursor: "a", endCursor: "b", rows: [row("2"), row("1")], isDone: true },
    ]).map((r: { id: string }) => r.id),
    ["3", "2", "1"],
  );
});

test("the admin card copies match their synced hash headers", () => {
  for (const [file, label] of [
    ["pro-passes.ts", "assist-usage-limits-pro-passes"],
    ["pro-pass-admin.ts", "assist-usage-limits-pro-pass-admin"],
    ["ProPassAdminPanel.tsx", "assist-pro-pass-admin-panel"],
  ]) {
    const [header, , ...body] = readFileSync(`components/admin/proPasses/${file}`, "utf8").replace(/\r\n/g, "\n").split("\n");
    const hash = createHash("sha256").update(body.join("\n")).digest("hex");
    assert.match(header, new RegExp(`^// ${label} v\\d+\\.\\d+\\.\\d+ sha256:${hash}$`), file);
  }
});

test("no billing, checkout or paid-plan code in the Pro pass wiring", () => {
  for (const file of [
    "convex/proPasses.ts", "convex/lib/proPassAccess.ts", "lib/proPasses/adminRequest.ts",
    "app/api/usage-limits/pro-passes/route.ts", "app/api/usage-limits/claim-pro-pass/route.ts",
    "components/v2/admin/FriendProPasses.tsx", "components/layout/ProPassClaimGate.tsx", "app/app/api/admin/pro-passes/page.tsx",
  ]) {
    assert.doesNotMatch(readFileSync(file, "utf8"), /from\s+["'][^"']*(?:stripe|billing|checkout|payment)[^"']*["']|\bstripe\.|["']\/[^"']*checkout|setTimeout\(|setInterval\(/i, file);
  }
});
