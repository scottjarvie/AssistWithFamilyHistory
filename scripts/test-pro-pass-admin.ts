import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { parseProPassQuery, proPassRefusal, ProPassActionSchema, PRO_PASS_PAGE_MAX } from "../lib/proPasses/adminRequest";
import {
  flattenProPassPages, initialProPassPages, nextProPassStatusChangeDelay, PRO_PASS_REFRESH_MIN_MS, proPassGrantBody, proPassPagesReducer, proPassSearchSummary,
  rereadFromStart, type ProPassPagesAction, type ProPassPagesState,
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
  assert.equal(parseProPassQuery(params({ search: "x".repeat(254) }))?.search.length, 254);
  for (const bad of [{ status: "paid" }, { numItems: "0" }, { numItems: String(PRO_PASS_PAGE_MAX + 1) }, { numItems: "2.5" }, { cursor: "" }, { endCursor: "" }, { search: "x".repeat(255) }]) {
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
  const billing = /from\s+["'][^"']*(?:stripe|billing|checkout|payment)[^"']*["']|\bstripe\.|["']\/[^"']*checkout/i;
  const timers = /setTimeout\(|setInterval\(/;
  for (const file of [
    "convex/proPasses.ts", "convex/lib/proPassAccess.ts", "lib/proPasses/adminRequest.ts",
    "app/api/usage-limits/pro-passes/route.ts", "app/api/usage-limits/claim-pro-pass/route.ts",
    "components/v2/admin/FriendProPasses.tsx", "components/v2/admin/proPassPages.ts", "components/layout/ProPassClaimGate.tsx",
    "app/app/api/admin/pro-passes/page.tsx", "convex/httpRoutes/clerkWebhook.ts", "lib/proPasses/claimGate.ts",
  ]) {
    const source = readFileSync(file, "utf8");
    assert.doesNotMatch(source, billing, file);
    // The card's single expiry timer is the only timer, checked on its own below.
    if (file !== "components/v2/admin/FriendProPasses.tsx") assert.doesNotMatch(source, timers, file);
  }
});

test("the card's one expiry timer is cleared, never interval-based, and driven by the boundary helper", () => {
  const source = readFileSync("components/v2/admin/FriendProPasses.tsx", "utf8");
  assert.equal(source.match(/setTimeout\(/g)?.length, 1);
  assert.doesNotMatch(source, /setInterval\(|requestAnimationFrame\(/);
  assert.match(source, /nextProPassStatusChangeDelay\(rows, Date\.now\(\), nextStatusChangeAt\)/);
  assert.match(source, /clearTimeout\(timer\)/);
});

test("the expiry refresh waits for the next status change and can never fire instantly", () => {
  const now = Date.UTC(2026, 11, 9);
  const day = 86_400_000;
  const live = (expiresAt: number, status = "active") => ({ status, expiresAt }) as never;
  // Turns "expiring soon" 30 days before its end: that is the next boundary.
  assert.equal(nextProPassStatusChangeDelay([live(now + 40 * day)], now), 10 * day + 1_000);
  // Already expiring soon: the next boundary is the end itself.
  assert.equal(nextProPassStatusChangeDelay([live(now + 5_000, "expiring_soon")], now), 6_000);
  // Revoked, expired or nothing shown: no timer at all.
  assert.equal(nextProPassStatusChangeDelay([live(now + day, "revoked"), live(now - 1, "expired")], now), null);
  assert.equal(nextProPassStatusChangeDelay([], now), null);
  // A boundary already passed (clock skew) is ignored instead of looping; one a moment away still waits the floor.
  assert.equal(nextProPassStatusChangeDelay([live(now - 10, "expiring_soon")], now), null);
  assert.ok((nextProPassStatusChangeDelay([live(now + 1, "expiring_soon")], now) ?? 0) >= PRO_PASS_REFRESH_MIN_MS);
  // Far-off ends stay within what a browser timer accepts.
  assert.ok((nextProPassStatusChangeDelay([live(now + 3650 * day)], now) ?? 0) <= 2_147_483_647);
});

test("an active search says how many passes match and that the chips are for that search", () => {
  const counts = { counts: { all: 0, live: 0, active: 0, expiring_soon: 0, expired: 0, revoked: 0 }, exact: true };
  assert.equal(proPassSearchSummary(counts, "all", "zed"), "0 passes match “zed”. The counts on each filter are for this search.");
  assert.equal(proPassSearchSummary({ ...counts, counts: { ...counts.counts, live: 1 } }, "live", "jo"), "1 pass matches “jo”. The counts on each filter are for this search.");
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

test("the expiry refresh also follows the server's next change, so an Expired view with no live rows updates", () => {
  const now = Date.UTC(2026, 11, 9);
  // Nothing live is shown (say the Expired filter), but a counted pass ends in an hour.
  assert.equal(nextProPassStatusChangeDelay([], now, now + 3_600_000), 3_601_000);
  // The sooner of the shown rows and the server's boundary wins.
  assert.equal(nextProPassStatusChangeDelay([{ status: "expiring_soon", expiresAt: now + 5_000 } as never], now, now + 3_600_000), 6_000);
  // A past server boundary is ignored rather than looping.
  assert.equal(nextProPassStatusChangeDelay([], now, now - 1), null);
});

test("/admin and /admin/pro-passes serve the server-gated Admin Command Center without redirect shadowing", async () => {
  const config = (await import("../next.config")).default;
  const { getPathMatch } = await import("next/dist/shared/lib/router/utils/path-match");
  const redirects = (await config.redirects?.()) ?? [];
  const adminRoutes = [
    "/admin",
    "/admin/users",
    "/admin/usage",
    "/admin/ai",
    "/admin/health",
    "/admin/site",
    "/admin/pro-passes",
    "/admin/api",
  ];
  // Sanity-check the matcher itself catches wildcard patterns like /admin/:path*.
  const wildcardMatch = getPathMatch("/admin/:path*");
  assert.notEqual(wildcardMatch("/admin"), false);
  assert.notEqual(wildcardMatch("/admin/pro-passes"), false);
  // Verify no configured Next.js redirect (literal or wildcard) shadows any Admin Command Center route.
  for (const entry of redirects) {
    const match = getPathMatch(entry.source);
    for (const route of adminRoutes) {
      assert.equal(match(route), false, `redirect ${entry.source} -> ${entry.destination} shadows ${route}`);
    }
  }
  // The Admin Command Center layout gates /admin and /admin/pro-passes on the server.
  assert.match(readFileSync("app/admin/layout.tsx", "utf8"), /getAdminViewerStatus\(/);
  assert.match(readFileSync("app/admin/page.tsx", "utf8"), /OverviewPage/);
  assert.match(readFileSync("app/admin/pro-passes/page.tsx", "utf8"), /FriendProPasses/);
  // The original /app/api/admin operator pages remain reachable and keep their own check.
  for (const file of ["app/app/api/admin/page.tsx", "app/app/api/admin/pro-passes/page.tsx"]) {
    assert.match(readFileSync(file, "utf8"), /isAdminUser\(/, file);
  }
});

test("a failed first load says so (never Loading) and Try again starts the view over", () => {
  let state = run(initialProPassPages(), { type: "reset", gen: 1, filter: "all", search: "" }, { type: "failed", gen: 1, message: "Pro passes could not load." });
  assert.equal(state.loadFailed, true);
  assert.equal(state.error, "Pro passes could not load.");
  // Try again: a new generation for the same view, then the page arrives.
  state = run(state, { type: "reset", gen: 2, filter: "all", search: "" });
  assert.equal(state.loadFailed, false);
  assert.equal(state.error, null);
  state = run(state, { type: "first", gen: 2, page: serverPage(["a"], "c1", true) });
  assert.deepEqual(ids(state), ["a"]);
  // A failure after rows are shown never hides them.
  assert.equal(run(state, { type: "failed", gen: 2, message: "x" }).loadFailed, false);
});

test("a failed refresh after a change marks the rows out of date until a refresh succeeds", () => {
  let state = run(initialProPassPages(), { type: "reset", gen: 1, filter: "all", search: "" }, { type: "first", gen: 1, page: serverPage(["a"], "c1", true) });
  state = run(state, { type: "refresh_start", gen: 1, seq: 1 }, { type: "refresh_failed", gen: 1, seq: 1, message: "The list could not refresh." });
  assert.equal(state.stale, true);
  assert.equal(state.error, "The list could not refresh.");
  assert.deepEqual(ids(state), ["a"]);
  // An older refresh's failure is ignored once a newer one started.
  state = run(state, { type: "refresh_start", gen: 1, seq: 2 }, { type: "refresh_failed", gen: 1, seq: 1, message: "old" });
  assert.equal(state.error, "The list could not refresh.");
  state = run(state, { type: "refresh_done", gen: 1, seq: 2, snapshotLength: 1, pages: [{ cursor: null, endCursor: "c1", rows: [row("b"), row("a")], isDone: true }] });
  assert.equal(state.stale, false);
  assert.equal(state.error, null);
  assert.deepEqual(ids(state), ["b", "a"]);
});

test("a blank note box sends no note, so a grant that renews a pass keeps its note", () => {
  const base = { email: "friend@example.test", userId: null, durationDays: 365, operationId: "op" };
  assert.deepEqual(proPassGrantBody({ ...base, note: null }), base);
  assert.deepEqual(proPassGrantBody({ ...base, note: "   " }), base);
  assert.deepEqual(proPassGrantBody({ ...base, note: "Beta tester" }), { ...base, note: "Beta tester" });
  assert.deepEqual(proPassGrantBody(base), base);
  // The card sends grants through it; row actions are untouched.
  const card = readFileSync("components/v2/admin/FriendProPasses.tsx", "utf8");
  assert.match(card, /action === "grant" \? proPassGrantBody\(args\) : args/);
});
