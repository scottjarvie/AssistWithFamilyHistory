import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { parseProPassQuery, proPassRefusal, ProPassActionSchema, PRO_PASS_PAGE_MAX } from "../lib/proPasses/adminRequest";
import {
  flattenProPassPages, initialProPassPages, proPassPagesReducer, rereadFromStart, type ProPassPagesAction, type ProPassPagesState,
} from "../components/v2/admin/proPassPages";
import { PRO_PASS_CLAIM_RETRY_MS, shouldClaimProPass } from "../lib/proPasses/claimGate";

const params = (entries: Record<string, string>) => new URLSearchParams(entries);

test("list queries carry only numItems and cursor and refuse bad input", () => {
  assert.deepEqual(parseProPassQuery(params({})), { kind: "list", status: "all", search: "", paginationOpts: { numItems: 50, cursor: null } });
  assert.deepEqual(parseProPassQuery(params({ status: "live", search: "jo", numItems: "3", cursor: "abc" })), {
    kind: "list", status: "live", search: "jo", paginationOpts: { numItems: 3, cursor: "abc" },
  });
  // An endCursor range could read past the server's budgets: refused outright, never dropped silently.
  assert.equal(parseProPassQuery(params({ cursor: "abc", endCursor: "def" })), null);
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
    "components/v2/admin/FriendProPasses.tsx", "components/v2/admin/proPassPages.ts", "components/layout/ProPassClaimGate.tsx",
    "app/app/api/admin/pro-passes/page.tsx", "convex/httpRoutes/clerkWebhook.ts", "lib/proPasses/claimGate.ts",
  ]) {
    assert.doesNotMatch(readFileSync(file, "utf8"), /from\s+["'][^"']*(?:stripe|billing|checkout|payment)[^"']*["']|\bstripe\.|["']\/[^"']*checkout|setTimeout\(|setInterval\(/i, file);
  }
});

const row = (id: string) => ({ id }) as never;
const serverPage = (ids: string[], continueCursor: string, isDone = false) => ({ page: ids.map(row), continueCursor, isDone });
const run = (state: ProPassPagesState, ...actions: ProPassPagesAction[]) => actions.reduce(proPassPagesReducer, state);
const ids = (state: ProPassPagesState) => flattenProPassPages(state.pages ?? []).map((r: { id: string }) => r.id);

test("changing the filter during Show more never leaves loading stuck or mixes old rows in", () => {
  let state = run(initialProPassPages(), { type: "reset", gen: 1, filter: "all", search: "" }, { type: "first", gen: 1, page: serverPage(["a", "b"], "c1") });
  state = run(state, { type: "more_start", gen: 1, from: "c1" });
  assert.equal(state.loadingFrom, "c1");
  // The admin picks "Revoked" while the next page is still loading.
  state = run(state, { type: "reset", gen: 2, filter: "revoked", search: "" });
  assert.equal(state.loadingFrom, null);
  assert.equal(state.pages, undefined);
  // The old page lands late, then the old failure: both ignored.
  state = run(state, { type: "more_done", gen: 1, from: "c1", page: serverPage(["old"], "c2") }, { type: "more_failed", gen: 1, from: "c1", message: "x" });
  state = run(state, { type: "first", gen: 2, page: serverPage(["r1"], "r-c1") });
  assert.deepEqual(ids(state), ["r1"]);
  assert.equal(state.error, null);
  // Show more works again in the new view.
  state = run(state, { type: "more_start", gen: 2, from: "r-c1" }, { type: "more_done", gen: 2, from: "r-c1", page: serverPage(["r2"], "r-c2", true) });
  assert.deepEqual(ids(state), ["r1", "r2"]);
  assert.equal(state.loadingFrom, null);
});

test("a refresh started for an older filter never overwrites the new view", () => {
  let state = run(initialProPassPages(), { type: "reset", gen: 1, filter: "all", search: "" }, { type: "first", gen: 1, page: serverPage(["a"], "c1") });
  state = run(state, { type: "refresh_start", gen: 1, seq: 1 }, { type: "reset", gen: 2, filter: "live", search: "" }, { type: "first", gen: 2, page: serverPage(["live1"], "l1") });
  state = run(state, { type: "refresh_done", gen: 1, seq: 1, snapshotLength: 1, pages: [{ cursor: null, endCursor: "c1", rows: [row("a"), row("z")], isDone: true }] });
  state = run(state, { type: "counts", gen: 1, seq: 2, counts: { counts: { all: 9, live: 9, active: 9, expiring_soon: 0, expired: 0, revoked: 0 }, exact: true } });
  assert.deepEqual(ids(state), ["live1"]);
  assert.equal(state.counts, undefined);
});

test("only the newest refresh applies, and a page appended meanwhile is kept", () => {
  let state = run(initialProPassPages(), { type: "reset", gen: 1, filter: "all", search: "" }, { type: "first", gen: 1, page: serverPage(["a", "b"], "c1") });
  state = run(state, { type: "refresh_start", gen: 1, seq: 1 }, { type: "refresh_start", gen: 1, seq: 2 });
  state = run(state, { type: "more_start", gen: 1, from: "c1" }, { type: "more_done", gen: 1, from: "c1", page: serverPage(["c"], "c2", true) });
  const reread = [{ cursor: null, endCursor: "c1", rows: [row("new"), row("a")], isDone: false }];
  state = run(state, { type: "refresh_done", gen: 1, seq: 2, snapshotLength: 1, pages: reread });
  // The older refresh lands last and is ignored.
  state = run(state, { type: "refresh_done", gen: 1, seq: 1, snapshotLength: 1, pages: [{ cursor: null, endCursor: "c1", rows: [row("stale")], isDone: true }] });
  assert.deepEqual(ids(state), ["new", "a", "c"]);
  assert.equal(state.pages?.at(-1)?.isDone, true);
  assert.equal(state.pages?.[0].isDone, false);
});

test("a page appended during a refresh is dropped when it does not continue from the refreshed end", () => {
  let state = run(initialProPassPages(), { type: "reset", gen: 1, filter: "all", search: "" }, { type: "first", gen: 1, page: serverPage(["a", "b"], "c1") });
  state = run(state, { type: "refresh_start", gen: 1, seq: 1 });
  state = run(state, { type: "more_start", gen: 1, from: "c1" }, { type: "more_done", gen: 1, from: "c1", page: serverPage(["c"], "c2", true) });
  // A pass was added at the top, so the refreshed first page now ends on a different cursor.
  state = run(state, { type: "refresh_done", gen: 1, seq: 1, snapshotLength: 1, pages: [{ cursor: null, endCursor: "c1b", rows: [row("new"), row("a")], isDone: false }] });
  assert.deepEqual(ids(state), ["new", "a"]);
  assert.equal(state.pages?.at(-1)?.endCursor, "c1b");
  // Show more continues from the refreshed end, so "b" and "c" are read next, not skipped.
  state = run(state, { type: "more_start", gen: 1, from: "c1b" });
  assert.equal(state.loadingFrom, "c1b");
});

test("a refresh re-reads from the newest grant, chaining each continueCursor, never a range", async () => {
  const calls: (string | null)[] = [];
  const server: Record<string, { page: never[]; continueCursor: string; isDone: boolean }> = {
    start: serverPage(["n", "a"], "k1"), k1: serverPage(["b", "c"], "k2"), k2: serverPage(["d"], "k3", true),
  };
  const read = async (cursor: string | null) => {
    calls.push(cursor);
    return server[cursor ?? "start"];
  };
  const pages = await rereadFromStart(read, 2);
  assert.deepEqual(calls, [null, "k1"]);
  assert.deepEqual(pages.map((p) => [p.cursor, p.endCursor, p.isDone]), [[null, "k1", false], ["k1", "k2", false]]);
  // It stops at the end even when more pages were loaded before.
  calls.length = 0;
  assert.equal((await rereadFromStart(read, 9)).length, 3);
  assert.deepEqual(calls, [null, "k1", "k2"]);
});

test("the claim gate retries on navigation or return at most once a minute per account, never while in flight", () => {
  const now = 1_000_000;
  assert.equal(shouldClaimProPass({ accountId: "user_a", last: null, inFlight: false, now }), true);
  assert.equal(shouldClaimProPass({ accountId: "", last: null, inFlight: false, now }), false);
  assert.equal(shouldClaimProPass({ accountId: "user_a", last: null, inFlight: true, now }), false);
  const last = { accountId: "user_a", at: now };
  assert.equal(shouldClaimProPass({ accountId: "user_a", last, inFlight: false, now: now + PRO_PASS_CLAIM_RETRY_MS - 1 }), false);
  // A pass given after the first check is picked up on the next navigation a minute later, no reload.
  assert.equal(shouldClaimProPass({ accountId: "user_a", last, inFlight: false, now: now + PRO_PASS_CLAIM_RETRY_MS }), true);
  // Signing in as someone else checks right away.
  assert.equal(shouldClaimProPass({ accountId: "user_b", last, inFlight: false, now: now + 1 }), true);
});

test("the claim gate listens for navigation and returning to the tab, with no timers", () => {
  const source = readFileSync("components/layout/ProPassClaimGate.tsx", "utf8");
  assert.match(source, /usePathname\(\)/);
  assert.match(source, /\[accountId, pathname\]/);
  assert.match(source, /visibilitychange/);
  assert.doesNotMatch(source, /setTimeout\(|setInterval\(|requestAnimationFrame\(/);
});
