// assist-admin-command-center-site-story v1.1.0 sha256:6e9ad7ed4b370d6f6fe5964ffdef984092f5e01100c6812ad93b629bf3430a68
// Synced from assistwithlife shared/admin-command-center/site-story.ts. Do not edit here; change it upstream and re-sync.
/**
 * Assist family Admin Command Center — the Site Story reader. Canonical copy lives in
 * assistwithlife; scripts/sync-admin-command-center.mjs copies it beside AdminCommandCenter.tsx.
 * Never edit a copy.
 *
 * scripts/generate-site-story.mjs writes a site's `siteStory.json` at build time from its git
 * history, changelog, routes and MCP tool list. `normalizeSiteStory` reads that file (or anything
 * else) back into a safe `AdminSiteStory`: wrong types become empty, lists are capped, and nothing
 * on the prototype is read. Normalizing the generator's own output changes nothing.
 */
import { ADMIN_SITE_MIN_EXTRAS, type AdminImportExport, type AdminMcpTool, type AdminMetricFormat, type AdminProGate, type AdminShippedItem, type AdminSiteExtraStat, type AdminSiteStory } from "./contract";

export const SITE_STORY_VERSION = "1.1.0";

const hasOwn: (o: object, key: PropertyKey) => boolean =
  (Object as unknown as { hasOwn: (o: object, key: PropertyKey) => boolean }).hasOwn;

/** The full normalized history stays available behind the Shipped disclosure. */
export const SHIPPED_PREVIEW_COUNT = 15;

export const SITE_STORY_LIMITS = Object.freeze({
  shipped: 60,
  pages: 300,
  mcpTools: 200,
  proGates: 60,
  importExport: 40,
  zeroComingFiles: 20,
  extras: 48,
  text: 200,
});

const get = (value: unknown, key: string): unknown =>
  value !== null && typeof value === "object" && !Array.isArray(value) && hasOwn(value, key) ? (value as Record<string, unknown>)[key] : undefined;
const list = (value: unknown, max: number): unknown[] => (Array.isArray(value) ? value.slice(0, max) : []);
const text = (value: unknown, max: number = SITE_STORY_LIMITS.text): string | null =>
  typeof value === "string" && value.trim() ? value.trim().slice(0, max) : null;
const count = (value: unknown): number => (typeof value === "number" && Number.isFinite(value) && value >= 0 ? Math.floor(value) : 0);
const isoOrNull = (value: unknown): string | null => {
  if (typeof value !== "string") return null;
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
};
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const FORMATS: readonly AdminMetricFormat[] = ["number", "bytes", "percent", "ms"];

export function emptySiteStory(): AdminSiteStory {
  return {
    storyVersion: 1,
    generatedAt: null,
    site: { name: null, repo: null },
    git: { firstCommitAt: null, lastCommitAt: null, totalCommits: 0, commits30d: 0, commits90d: 0 },
    shipped: [],
    pages: [],
    mcpTools: [],
    proGates: [],
    importExport: [],
    zeroComing: { clean: true, hits: 0, files: [] },
    extras: [],
  };
}

/** Read any value as an AdminSiteStory. See the file comment. */
export function normalizeSiteStory(input: unknown): AdminSiteStory {
  const story = emptySiteStory();
  if (!input || typeof input !== "object" || Array.isArray(input)) return story;
  const site = get(input, "site");
  const git = get(input, "git");
  const zero = get(input, "zeroComing");

  const shipped: AdminShippedItem[] = [];
  for (const item of list(get(input, "shipped"), SITE_STORY_LIMITS.shipped)) {
    const date = text(get(item, "date"), 10);
    const title = text(get(item, "title"));
    if (!date || !DAY.test(date) || !title) continue;
    const detail = text(get(item, "detail"));
    const ref = text(get(item, "ref"), 80);
    shipped.push({ date, title, ...(detail ? { detail } : {}), source: get(item, "source") === "changelog" ? "changelog" : "commit", ...(ref ? { ref } : {}) });
  }

  const pages: string[] = [];
  for (const page of list(get(input, "pages"), SITE_STORY_LIMITS.pages)) {
    const path = text(page);
    if (path && path.startsWith("/") && !pages.includes(path)) pages.push(path);
  }

  const mcpTools: AdminMcpTool[] = [];
  for (const tool of list(get(input, "mcpTools"), SITE_STORY_LIMITS.mcpTools)) {
    const name = typeof tool === "string" ? text(tool, 80) : text(get(tool, "name"), 80);
    if (!name || mcpTools.some((t) => t.name === name)) continue;
    const calls = get(tool, "calls");
    mcpTools.push(typeof calls === "number" && Number.isFinite(calls) && calls >= 0 ? { name, calls: Math.floor(calls) } : { name });
  }

  const proGates: AdminProGate[] = [];
  for (const gate of list(get(input, "proGates"), SITE_STORY_LIMITS.proGates)) {
    const key = text(get(gate, "key"), 80);
    const label = text(get(gate, "label"));
    if (!key || !label) continue;
    const free = text(get(gate, "free"), 80);
    const pro = text(get(gate, "pro"), 80);
    proGates.push({ key, label, ...(free ? { free } : {}), ...(pro ? { pro } : {}) });
  }

  const importExport: AdminImportExport[] = [];
  for (const entry of list(get(input, "importExport"), SITE_STORY_LIMITS.importExport)) {
    const direction = get(entry, "direction");
    const format = text(get(entry, "format"), 40);
    if ((direction !== "import" && direction !== "export") || !format) continue;
    const detail = text(get(entry, "detail"));
    importExport.push({ direction, format, ...(detail ? { detail } : {}) });
  }

  const extras: AdminSiteExtraStat[] = [];
  for (const extra of list(get(input, "extras"), SITE_STORY_LIMITS.extras)) {
    const key = text(get(extra, "key"), 80);
    const label = text(get(extra, "label"), 80);
    const raw = get(extra, "value");
    const value = typeof raw === "number" ? (Number.isFinite(raw) ? raw : null) : text(raw, 80);
    if (!key || !label || value === null) continue;
    const format = get(extra, "format");
    const hint = text(get(extra, "hint"));
    const series = get(extra, "series");
    extras.push({
      key, label, value,
      ...(typeof format === "string" && (FORMATS as readonly string[]).includes(format) ? { format: format as AdminMetricFormat } : {}),
      ...(hint ? { hint } : {}),
      ...(Array.isArray(series) ? { series: series.slice(-90).map((n) => (typeof n === "number" && Number.isFinite(n) ? n : 0)) } : {}),
    });
  }

  const files = list(get(zero, "files"), SITE_STORY_LIMITS.zeroComingFiles).map((f) => text(f, 300)).filter((f): f is string => Boolean(f));
  const hits = count(get(zero, "hits"));

  return {
    storyVersion: 1,
    generatedAt: isoOrNull(get(input, "generatedAt")),
    site: { name: text(get(site, "name"), 80), repo: text(get(site, "repo"), 200) },
    git: {
      firstCommitAt: isoOrNull(get(git, "firstCommitAt")),
      lastCommitAt: isoOrNull(get(git, "lastCommitAt")),
      totalCommits: count(get(git, "totalCommits")),
      commits30d: count(get(git, "commits30d")),
      commits90d: count(get(git, "commits90d")),
    },
    shipped: shipped.sort((a, b) => b.date.localeCompare(a.date)),
    pages,
    mcpTools,
    proGates,
    importExport,
    zeroComing: { clean: hits === 0, hits, files },
    extras,
  };
}

export type McpToolChip = { name: string; calls: number | null; size: 1 | 2 | 3 | 4 | 5 };

/**
 * Chips for the capability wall, busiest first. Size 1–5 grows with the square root of calls
 * relative to the busiest tool, so one hot tool never shrinks the rest to nothing. Tools with no
 * recorded calls are size 1, after the rest, by name.
 */
export function mcpToolChips(tools: readonly AdminMcpTool[], callsByTool?: Readonly<Record<string, number>>): McpToolChip[] {
  const callsFor = (tool: AdminMcpTool): number | null => {
    const live = callsByTool && hasOwn(callsByTool, tool.name) ? callsByTool[tool.name] : undefined;
    const value = typeof live === "number" ? live : tool.calls;
    return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : null;
  };
  const rows = tools.map((tool) => ({ name: tool.name, calls: callsFor(tool) }));
  const max = rows.reduce((m, r) => Math.max(m, r.calls ?? 0), 0);
  return rows
    .map((row) => {
      const ratio = max > 0 && row.calls ? Math.sqrt(row.calls / max) : 0;
      const size = (ratio <= 0 ? 1 : Math.min(5, 1 + Math.ceil(ratio * 4))) as McpToolChip["size"];
      return { ...row, size };
    })
    .sort((a, b) => (b.calls ?? -1) - (a.calls ?? -1) || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
}

/** Commits per week over the last 30 and 90 days, one decimal. */
export function siteStoryVelocity(story: Pick<AdminSiteStory, "git">): { perWeek30d: number; perWeek90d: number } {
  const round = (n: number) => Math.round(n * 10) / 10;
  return { perWeek30d: round((count(story.git.commits30d) / 30) * 7), perWeek90d: round((count(story.git.commits90d) / 90) * 7) };
}

/** A note for the site's own test when it lists fewer than the six required extra stats; null when it has enough. */
export function siteStoryExtrasProblem(extras: readonly AdminSiteExtraStat[] | null | undefined): string | null {
  const n = Array.isArray(extras) ? extras.length : 0;
  return n >= ADMIN_SITE_MIN_EXTRAS ? null : `The Site Story lists ${n} site-specific stat${n === 1 ? "" : "s"}; every site supplies at least ${ADMIN_SITE_MIN_EXTRAS}.`;
}
