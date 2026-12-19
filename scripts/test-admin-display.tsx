import assert from "node:assert/strict";
import { test } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { AppRouterContext, type AppRouterInstance } from "next/dist/shared/lib/app-router-context.shared-runtime";
import { AdminUsageReport } from "../components/admin/AdminUsageReport";
import { AdminHealthReport } from "../components/admin/AdminHealthReport";
import { friendlyAccountLabel, friendlyRoster, healthNotes, withMeasuredRates, withRealQuotas, withRealUserQuotas } from "../components/admin/adminDisplay";
import { UsagePolicyEditor, policyPreview } from "../components/v2/admin/UsagePolicyEditor";
import type { AdminHealthData, AdminUsageData } from "../components/admin/commandCenter/contract";

const now = Date.UTC(2026, 11, 18);
const health: AdminHealthData = {
  generatedAt: now, errorsByFunction: [], jobs: [], crons: [], rateLimitHits: [],
  deployment: { environment: "production", version: "6480ec4", commit: "6480ec4d00000000", deployedAt: null, state: "ready" },
  uptime: [{ path: "/", status: 200, ok: true, latencyMs: 90, checkedAt: now }, { path: "/mcp", status: 405, ok: true, latencyMs: 70, checkedAt: now }],
};

test("admin roster and account labels use plain words, not config names", () => {
  assert.equal(friendlyAccountLabel("Account user_…aUZr"), "Account ending aUZr");
  assert.equal(friendlyAccountLabel("ana@example.com"), "ana@example.com");
  const roster = friendlyRoster({ admins: [{ id: "a", label: "Account user_…aUZr", source: "TRUST_BOUNDARY_SUPER_ADMIN_IDS · ADMIN_USER_IDS" }], count: 1, expectedCount: 1, status: "ok", message: "1 admin" });
  assert.equal(roster.admins[0].source, "Backend admin list · Site admin list");
  assert.doesNotMatch(JSON.stringify(roster), /ADMIN_USER_IDS|TRUST_BOUNDARY/);
});

test("the unlimited allowance reads as no quota everywhere", () => {
  const data: AdminUsageData = {
    generatedAt: now, recordsByType: [], daily: [], failingUploads: [],
    storage: { convexBytes: 0, b2Bytes: 1, quotaBytes: null, dedupeSavedBytes: 0 },
    topAccounts: [{ id: "x", label: "Account user_…aUZr", storedBytes: 1.1e9, quotaBytes: Number.MAX_SAFE_INTEGER, recordCount: 1 }],
  };
  const usage = withRealQuotas(data);
  assert.equal(usage.topAccounts[0].quotaBytes, null);
  const html = renderToStaticMarkup(
    <AppRouterContext.Provider value={{} as AppRouterInstance}>
      <AdminUsageReport data={data} measured={{ storage: true, week: true, month: true }} />
    </AppRouterContext.Provider>,
  );
  assert.match(html, /aria-label="Account ending aUZr: 1\.1 GB stored, no quota"/);
  assert.doesNotMatch(html, /\bPB\b/);
  assert.deepEqual(withRealUserQuotas([{ quotaBytes: Number.MAX_SAFE_INTEGER }, { quotaBytes: 1e9 }]).map((u) => u.quotaBytes), [null, 1e9]);
});

test("rates with no calls are unmeasured, not 0%", () => {
  const quiet = withMeasuredRates({ totals: { calls24h: 0, calls7d: 0, errorRate7d: 0, refusalRate7d: 0, p50Ms: null, p95Ms: null } });
  assert.ok(Number.isNaN(quiet.totals.errorRate7d) && Number.isNaN(quiet.totals.refusalRate7d));
  const busy = { totals: { calls24h: 1, calls7d: 4, errorRate7d: 0.25, refusalRate7d: 0, p50Ms: 1, p95Ms: 2 } };
  assert.equal(withMeasuredRates(busy), busy);
});

test("Health explains the unrecorded deploy time and the /mcp 405", () => {
  assert.deepEqual(healthNotes(health.deployment, health.uptime), { deployedKnown: false, versionRepeatsCommit: true, mcpRefusesGet: true, mcpStatus: 405 });
  const html = renderToStaticMarkup(<AdminHealthReport data={health} now={now} />);
  assert.match(html, /data-deployed-known="false"/);
  assert.match(html, /data-version-repeats="true"/);
  assert.match(html, /Deploy time isn&#x27;t recorded/);
  assert.match(html, /The commit on the Deployment card is the code that is live now/);
  const missing = renderToStaticMarkup(
    <AdminHealthReport data={{ ...health, deployment: { ...health.deployment, commit: null, version: null } }} now={now} />,
  );
  assert.match(missing, /Deploy time isn&#x27;t recorded on this site yet\.<\/li>/);
  assert.doesNotMatch(missing, /commit on the Deployment card/i);
  assert.match(html, /The route answered; GET is\s+refused because the endpoint takes POST/);
  assert.doesNotMatch(html, /below 500|proves it is serving/);
  for (const status of [404, 401, 200, null]) {
    const uptime = [{ path: "/mcp", status, ok: status !== null, latencyMs: 70, checkedAt: now }];
    assert.equal(healthNotes(health.deployment, uptime).mcpRefusesGet, false, String(status));
    assert.doesNotMatch(renderToStaticMarkup(<AdminHealthReport data={{ ...health, uptime }} now={now} />), /expected reply/);
  }
  const known = renderToStaticMarkup(<AdminHealthReport data={{ ...health, deployment: { ...health.deployment, deployedAt: now - 1000, version: "v1" } }} now={now} />);
  assert.doesNotMatch(known, /Deploy time isn/);
  assert.match(known, /data-version-repeats="false"/);
});

test("policy tables read in human units and keep the exact JSON", () => {
  const html = renderToStaticMarkup(<UsagePolicyEditor current={{ planStoredBytes: { free: 1e9, pro: 5e10 }, maxFileBytes: { web: 2e7 } }} />);
  assert.match(html, /free 1 GB · pro 50 GB/);
  assert.match(html, /web 20 MB/);
  assert.match(html, /Exact values \(JSON, bytes\)/);
  assert.match(html, /&quot;free&quot;: 1000000000/);
});

test("the typed-table preview formats only byte counts and removals", () => {
  assert.equal(policyPreview('{"free": 1000000000, "old": null}'), "Will save: free 1 GB · old removed");
  assert.equal(policyPreview('{"free": "1 GB"}'), "Use a number of bytes or null for: free.");
  assert.equal(policyPreview('{"free": -5, "pro": 5e10}'), "Use a number of bytes or null for: free.");
  assert.equal(policyPreview('{"free": 1e999}'), "Use a number of bytes or null for: free.");
  assert.equal(policyPreview("[1]"), 'Not a table yet: use {"name": bytes}.');
  assert.equal(policyPreview("{"), "Not valid JSON yet.");
  assert.equal(policyPreview(""), null);
});
