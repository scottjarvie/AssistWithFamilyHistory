// assist-admin-command-center-ui v1.1.0 sha256:88117a9b484ca027bcc9104c754bf256eafe4059cf56b19b7148f57eecaa4662
// Synced from assistwithlife shared/admin-command-center/AdminCommandCenter.tsx. Do not edit here; change it upstream and re-sync.
"use client";
/**
 * Assist family Admin Command Center — the React views. Canonical copy lives in assistwithlife;
 * scripts/sync-admin-command-center.mjs copies it, with contract.ts, site-story.ts and
 * admin-command-center.css, into components/admin/commandCenter/. Never edit a copy.
 * Guide: shared/admin-command-center/README.md.
 *
 * One look on every site: a theme-aware shell with the Health Lights strip, the seven-route rail
 * and the same cards, explorers and drawers. A site supplies only its name, its brand
 * colour, an optional logo mark and its data. Plain React 19 with no framework import: pass your
 * router's link as `LinkComponent` (Next's `Link` works as is) or get a plain `<a>`. Styles are
 * the `.acc-*` classes in admin-command-center.css, so nothing collides with the host's CSS.
 *
 * Read-only. Nothing here changes who is admin, grants Pro or touches billing, and the Users view
 * shows account metadata and counts only, never anything a person wrote or uploaded. Every view
 * takes `now` (or uses its data's `generatedAt`), so server and browser render the same text.
 */
import { useEffect, useId, useReducer, useRef, useState, useTransition, type ComponentType, type CSSProperties, type KeyboardEvent, type ReactNode } from "react";
import {
  ADMIN_EMPTY_COPY,
  ADMIN_ROUTES,
  ADMIN_USAGE_PERIODS,
  ADMIN_USAGE_PERIOD_LABELS,
  ADMIN_USER_PLAN_LABELS,
  ADMIN_USER_SORTS,
  ADMIN_VIEW_MODE_LABELS,
  ADMIN_VIEW_MODES,
  adminExplorerReducer,
  adminHref,
  adminUserFields,
  computeDelta,
  countFilterOptions,
  evaluateAdminRoster,
  filterAndSortRows,
  finiteOr,
  formatBytesCompact,
  formatCompactNumber,
  formatDurationMs,
  formatMetric,
  formatPercent,
  formatPastTime,
  formatShortDate,
  initialAdminExplorerState,
  maskKeyPrefix,
  normalizeSparkline,
  quotaShare,
  recordCountEntries,
  type AdminActivityItem,
  type AdminAiData,
  type AdminDailyPoint,
  type AdminDelta,
  type AdminExplorerConfig,
  type AdminViewMode,
  type AdminExplorerState,
  type AdminExtraTab,
  type AdminHealthData,
  type AdminHealthLight,
  type AdminHeroMetric,
  type AdminLightLevel,
  type AdminMetricFormat,
  type AdminOverviewData,
  type AdminRouteKey,
  type AdminRosterSummary,
  type AdminSiteExtraStat,
  type AdminSiteStory,
  type AdminSortDirection,
  type AdminUsageData,
  type AdminUsageOptions,
  type AdminUsagePeriod,
  type AdminUserRow,
} from "./contract";
import { SHIPPED_PREVIEW_COUNT, mcpToolChips, normalizeSiteStory, siteStoryVelocity } from "./site-story";

export const ADMIN_COMMAND_CENTER_UI_VERSION = "1.1.0";

// ---- Links and branding -------------------------------------------------------------

export type AdminLinkProps = {
  href: string;
  className?: string;
  children?: ReactNode;
  "aria-current"?: "page";
  "aria-label"?: string;
  title?: string;
};
export type AdminLinkComponent = ComponentType<AdminLinkProps>;

function DefaultLink({ href, children, ...rest }: AdminLinkProps) {
  return <a href={href} {...rest}>{children}</a>;
}

/** What a site supplies. Everything else about the look is shared. */
export type AdminSiteBrand = {
  name: string;
  /** The site's accent, e.g. "#3ddc97". Hex, rgb(), hsl() or oklch() only. */
  accent?: string;
  /** A small logo mark (an <svg> or <img>), shown 28px square. */
  logo?: ReactNode;
};

const ACCENT = /^(?:#[0-9a-f]{3,8}|(?:rgb|rgba|hsl|hsla|oklch|oklab)\([0-9a-z.,%\s/+-]{1,64}\))$/i;
/** The accent when it is a plain colour; undefined otherwise, so the shared default applies. */
export function safeAccent(accent: unknown): string | undefined {
  return typeof accent === "string" && ACCENT.test(accent.trim()) ? accent.trim() : undefined;
}

/** Only same-site paths ("/admin/users") or standard route keys become links; anything else does not link. */
function safeHref(target: unknown, basePath: string): string | null {
  if (typeof target !== "string" || !target) return null;
  const route = ADMIN_ROUTES.find((r) => r.key === target);
  if (route) return adminHref(route.key, basePath);
  return target.startsWith("/") && !target.startsWith("//") && !target.includes("\\") ? target : null;
}

const cx = (...parts: (string | false | null | undefined)[]) => parts.filter(Boolean).join(" ");
const LEVEL_WORDS: Record<AdminLightLevel, string> = { green: "Good", amber: "Check", red: "Problem" };
const levelFromShare = (share: number | null): AdminLightLevel => (share === null ? "green" : share >= 0.95 ? "red" : share >= 0.8 ? "amber" : "green");
const MAX_VALID_DATE_MS = 8_640_000_000_000_000;
const isValidDateMs = (ms: unknown): ms is number =>
  typeof ms === "number" && Number.isFinite(ms) && Math.abs(ms) <= MAX_VALID_DATE_MS;
const isoOf = (ms: number | null | undefined) => (isValidDateMs(ms) ? new Date(ms).toISOString() : undefined);

// ---- Gate ---------------------------------------------------------------------------

export type AdminNotAvailableProps = { homeHref?: string; LinkComponent?: AdminLinkComponent };

/**
 * What everyone who is not the admin sees: plain, the same for signed-out, signed-in and
 * misconfigured, with nothing that says an admin area exists.
 */
export function AdminNotAvailable({ homeHref = "/", LinkComponent = DefaultLink }: AdminNotAvailableProps) {
  const Link = LinkComponent;
  return (
    <main className="acc-not-available" data-acc="not-available">
      <h1>Not available</h1>
      <p>This page isn&apos;t available.</p>
      <p><Link href={safeHref(homeHref, "/admin") ?? "/"}>Go to the home page</Link></p>
    </main>
  );
}

export type AdminGateStatus = "loading" | "admin" | "denied";

/**
 * Show the admin pages only once the server has said yes. While the check runs, an empty block of
 * the page's size (no admin chrome, no text) so nothing flashes; then the pages or AdminNotAvailable.
 */
export function AdminGate({ status, children, homeHref, LinkComponent }: { status: AdminGateStatus; children?: ReactNode } & AdminNotAvailableProps) {
  if (status === "admin") return <>{children}</>;
  if (status === "loading") return <div className="acc-gate-pending" aria-busy="true" />;
  return <AdminNotAvailable homeHref={homeHref} LinkComponent={LinkComponent} />;
}

// ---- Shell --------------------------------------------------------------------------

export function AdminHealthStrip({ lights }: { lights: readonly AdminHealthLight[] }) {
  return (
    <ul className="acc-lights" aria-label="Health lights">
      {lights.map((light) => (
        <li key={light.key} className="acc-light" data-level={light.level} data-light={light.key} title={`${light.label}: ${light.detail}`}>
          <span className="acc-led" aria-hidden="true" />
          <span className="acc-light-text">
            <span className="acc-light-label">{light.label}<span className="acc-sr-only">: {LEVEL_WORDS[light.level]}.</span></span>
            <span className="acc-light-detail">{light.detail}</span>
          </span>
        </li>
      ))}
    </ul>
  );
}

export type AdminShellProps = {
  site: AdminSiteBrand;
  /** The current route key, or an extra tab's key. */
  active: AdminRouteKey | string;
  lights: readonly AdminHealthLight[];
  extraTabs?: readonly AdminExtraTab[];
  /** Where the admin lives; "/admin" on every Assist site. */
  basePath?: string;
  LinkComponent?: AdminLinkComponent;
  children?: ReactNode;
};

/** The frame of every admin page: brand, Health Lights, the sticky route rail and the page. */
export function AdminShell({ site, active, lights, extraTabs = [], basePath = "/admin", LinkComponent = DefaultLink, children }: AdminShellProps) {
  const Link = LinkComponent;
  const accent = safeAccent(site.accent);
  const style = (accent ? { "--acc-brand": accent } : {}) as CSSProperties;
  const tabs = [
    ...ADMIN_ROUTES.map((route) => ({ key: route.key as string, href: adminHref(route.key, basePath), label: route.label })),
    ...extraTabs.flatMap((tab) => {
      const href = safeHref(tab.path, basePath);
      return href && tab.label ? [{ key: tab.key, href, label: tab.label }] : [];
    }),
  ];
  const initial = (site.name.trim()[0] ?? "A").toUpperCase();
  return (
    <div className="acc-root" style={style} data-acc-ui={ADMIN_COMMAND_CENTER_UI_VERSION}>
      <header className="acc-top">
        <div className="acc-brand">
          <span className={cx("acc-logo", !site.logo && "acc-logo-letter")} aria-hidden="true">{site.logo ?? initial}</span>
          <span className="acc-brand-text">
            <span className="acc-site-name">{site.name}</span>
            <span className="acc-title">Admin Command Center</span>
          </span>
        </div>
        <AdminHealthStrip lights={lights} />
      </header>
      <div className="acc-frame">
        <nav className="acc-nav" aria-label="Admin sections">
          <ul className="acc-nav-list" data-count={tabs.length}>
            {tabs.map((tab) => (
              <li key={tab.key}>
                <Link href={tab.href} className="acc-tab" aria-current={tab.key === active ? "page" : undefined}>{tab.label}</Link>
              </li>
            ))}
          </ul>
        </nav>
        <main className="acc-main">{children}</main>
      </div>
    </div>
  );
}

// ---- Small pieces -------------------------------------------------------------------

export function AdminPageHeader({ title, description, generatedAt, now }: { title: string; description?: string; generatedAt?: number | null; now?: number }) {
  return (
    <div className="acc-page-head">
      <div>
        <h1 className="acc-h1">{title}</h1>
        {description ? <p className="acc-lede">{description}</p> : null}
      </div>
      {isValidDateMs(generatedAt) ? (
        <p className="acc-updated">Updated <time dateTime={isoOf(generatedAt)}>{formatPastTime(generatedAt, now ?? generatedAt)}</time></p>
      ) : null}
    </div>
  );
}

function routeHeader(key: AdminRouteKey) {
  const route = ADMIN_ROUTES.find((r) => r.key === key) ?? ADMIN_ROUTES[0];
  return { title: route.label, description: route.description };
}

export function AdminSection({ title, aside, children, className }: { title: string; aside?: ReactNode; children: ReactNode; className?: string }) {
  const id = useId();
  return (
    <section className={cx("acc-card acc-section", className)} aria-labelledby={id}>
      <div className="acc-section-head">
        <h2 id={id} className="acc-h2">{title}</h2>
        {aside ? <div className="acc-section-aside">{aside}</div> : null}
      </div>
      {children}
    </section>
  );
}

export function AdminEmpty({ children }: { children: ReactNode }) {
  return <p className="acc-empty">{children}</p>;
}

export function AdminLed({ level, label }: { level: AdminLightLevel; label?: string }) {
  return <span className="acc-led" data-level={level} role={label ? "img" : undefined} aria-label={label} aria-hidden={label ? undefined : true} />;
}

export function AdminSparkline({ values, label, width = 120, height = 36 }: { values: readonly number[] | undefined; label?: string; width?: number; height?: number }) {
  const spark = normalizeSparkline(values ?? [], width, height, 3);
  if (!spark.points) return null;
  const area = `${spark.coords[0].x},${height} ${spark.points} ${spark.coords[spark.coords.length - 1].x},${height}`;
  return (
    <svg className="acc-spark" viewBox={`0 0 ${spark.width} ${spark.height}`} preserveAspectRatio="none" role="img" aria-label={label ?? "Daily trend"} focusable="false">
      <polygon className="acc-spark-area" points={area} />
      <polyline className="acc-spark-line" points={spark.points} vectorEffect="non-scaling-stroke" />
    </svg>
  );
}

export function AdminDeltaChip({ delta, goodDirection = "up", period = "the previous 7 days" }: { delta: AdminDelta; goodDirection?: "up" | "down"; period?: string }) {
  const tone = delta.direction === "flat" ? "flat" : delta.direction === goodDirection ? "good" : "bad";
  const way = delta.direction === "up" ? "Up" : "Down";
  const words = delta.direction === "flat" ? delta.label : `${way} ${delta.pct === null ? "from none" : delta.label.slice(2)} compared with ${period}`;
  return <span className="acc-delta" data-tone={tone} data-direction={delta.direction} aria-label={words}>{delta.label}</span>;
}

export function AdminStatCard({ metric, basePath = "/admin", LinkComponent = DefaultLink }: { metric: AdminHeroMetric; basePath?: string; LinkComponent?: AdminLinkComponent }) {
  const Link = LinkComponent;
  const href = safeHref(metric.href, basePath);
  const hasPrevious = typeof metric.previous === "number";
  const body = (
    <>
      <span className="acc-stat-label">{metric.label}</span>
      <span className="acc-stat-value" data-format={metric.format ?? "number"}>{formatMetric(metric.value, metric.format)}</span>
      <span className="acc-stat-foot">
        {hasPrevious ? <AdminDeltaChip delta={computeDelta(metric.value, metric.previous)} goodDirection={metric.goodDirection} /> : null}
        {metric.hint ? <span className="acc-stat-hint">{metric.hint}</span> : hasPrevious ? <span className="acc-stat-hint">vs previous 7 days</span> : null}
      </span>
      <AdminSparkline values={metric.series} label={`${metric.label}, daily`} />
    </>
  );
  return href ? (
    <Link href={href} className="acc-card acc-stat acc-card-link">{body}</Link>
  ) : (
    <div className="acc-card acc-stat">{body}</div>
  );
}

function Tile({ label, value, level }: { label: string; value: string; level?: AdminLightLevel }) {
  return (
    <div className="acc-tile" data-level={level}>
      <span className="acc-tile-label">{label}</span>
      <span className="acc-tile-value">{value}</span>
    </div>
  );
}

export function AdminQuotaBar({ used, quota, label }: { used: number; quota: number | null; label?: string }) {
  const share = quotaShare(used, quota);
  const text = share === null ? `${formatBytesCompact(used)} stored, no quota` : `${formatBytesCompact(used)} of ${formatBytesCompact(quota)} (${formatPercent(share)})`;
  return (
    <div className="acc-quota" data-level={levelFromShare(share)}>
      <div className="acc-bar" role="img" aria-label={label ? `${label}: ${text}` : text}>
        <span className="acc-bar-fill" style={{ width: `${Math.round((share ?? 0) * 1000) / 10}%` }} />
      </div>
      <span className="acc-quota-text">{text}</span>
    </div>
  );
}

const SHORT_MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const shortDay = (day: string) => {
  const m = /^\d{4}-(\d{2})-(\d{2})$/.exec(day);
  return m ? `${SHORT_MONTHS[Number(m[1]) - 1] ?? ""} ${Number(m[2])}` : day;
};

/** A daily bar chart in plain SVG, with a sentence for screen readers. */
export function AdminDailyBars({ points, label, format = "number" }: { points: readonly AdminDailyPoint[]; label: string; format?: AdminMetricFormat }) {
  const values = points.map((p) => Math.max(0, finiteOr(p.value)));
  if (!values.length) return <AdminEmpty>{ADMIN_EMPTY_COPY.daily}</AdminEmpty>;
  const max = Math.max(...values);
  const total = values.reduce((a, b) => a + b, 0);
  const peak = values.indexOf(max);
  const step = 10;
  const h = 60;
  const summary = `${label}: ${formatMetric(total, format)} over ${values.length} days, peak ${formatMetric(max, format)} on ${shortDay(points[peak].day)}.`;
  return (
    <figure className="acc-bars">
      <svg viewBox={`0 0 ${values.length * step} ${h}`} preserveAspectRatio="none" role="img" aria-label={summary} focusable="false">
        {values.map((v, i) => {
          const bh = max > 0 ? Math.max(v > 0 ? 1.5 : 0, (v / max) * (h - 2)) : 0;
          return <rect key={`${points[i].day}-${i}`} className={cx("acc-bar-rect", i === values.length - 1 && "acc-bar-today")} x={i * step + 1.5} y={h - bh} width={step - 3} height={bh} />;
        })}
      </svg>
      <figcaption className="acc-bars-axis">
        <span>{shortDay(points[0].day)}</span>
        <span>Peak {formatMetric(max, format)}</span>
        <span>{shortDay(points[points.length - 1].day)}</span>
      </figcaption>
    </figure>
  );
}

// ---- Overview -----------------------------------------------------------------------

/** Read-only. Only an empty roster needs attention. */
export function AdminRosterCard({ roster }: { roster: AdminRosterSummary | null | undefined }) {
  const summary = evaluateAdminRoster(roster?.admins, roster?.expectedCount ?? 1);
  const id = useId();
  return (
    <section className="acc-card acc-roster" data-status={summary.status} aria-labelledby={id}>
      <div className="acc-section-head">
        <h2 id={id} className="acc-h2">Admins on this site</h2>
        {summary.count ? <span className="acc-roster-count">{summary.message}</span> : null}
      </div>
      {summary.status === "empty" ? (
        <p className="acc-flag" data-level="amber" role="status">
          <AdminLed level="amber" />
          {summary.message}
        </p>
      ) : null}
      {summary.admins.length ? (
        <ul className="acc-roster-list">
          {summary.admins.map((admin) => (
            <li key={admin.id}>
              <span className="acc-roster-name">{admin.label}</span>
              <span className="acc-roster-meta">
                {[admin.role, admin.source, typeof admin.since === "number" ? `since ${formatShortDate(admin.since)}` : null].filter(Boolean).join(" · ") || admin.id}
              </span>
            </li>
          ))}
        </ul>
      ) : null}
      <p className="acc-footnote">Read-only. Who holds admin is set in the site&apos;s configuration, not here.</p>
    </section>
  );
}

const ACTIVITY_LEVEL: Record<AdminActivityItem["kind"], string> = {
  signup: "accent", upload: "muted", ai: "accent", error: "red", deploy: "green", pro: "amber", admin: "amber", other: "muted",
};

export function AdminActivityTimeline({ items, now }: { items: readonly AdminActivityItem[]; now: number }) {
  if (!items.length) return <AdminEmpty>{ADMIN_EMPTY_COPY.activity}</AdminEmpty>;
  const sorted = [...items].sort((a, b) => finiteOr(b.at) - finiteOr(a.at)).slice(0, 30);
  return (
    <ol className="acc-activity">
      {sorted.map((item) => (
        <li key={item.id} data-kind={item.kind} data-tone={ACTIVITY_LEVEL[item.kind] ?? "muted"}>
          <span className="acc-activity-dot" aria-hidden="true" />
          <span className="acc-activity-body">
            <span className="acc-activity-title">{item.title}</span>
            {item.detail ? <span className="acc-activity-detail">{item.detail}</span> : null}
          </span>
          <time className="acc-activity-time" dateTime={isoOf(item.at)}>{formatPastTime(item.at, now)}</time>
        </li>
      ))}
    </ol>
  );
}

export type AdminViewLinkProps = { basePath?: string; LinkComponent?: AdminLinkComponent };

export function AdminOverviewView({ data, now, basePath = "/admin", LinkComponent }: { data: AdminOverviewData; now?: number } & AdminViewLinkProps) {
  const at = now ?? data.generatedAt;
  return (
    <div className="acc-view" data-view="overview">
      <AdminPageHeader {...routeHeader("overview")} generatedAt={data.generatedAt} now={at} />
      {data.heroes.length ? (
        <div className="acc-bento">
          {data.heroes.map((metric) => <AdminStatCard key={metric.key} metric={metric} basePath={basePath} LinkComponent={LinkComponent} />)}
        </div>
      ) : (
        <div className="acc-card"><AdminEmpty>{ADMIN_EMPTY_COPY.heroes}</AdminEmpty></div>
      )}
      <div className="acc-split">
        <AdminRosterCard roster={data.roster} />
        <AdminSection title="Recent activity">
          <AdminActivityTimeline items={data.activity} now={at} />
        </AdminSection>
      </div>
    </div>
  );
}

// ---- Explorer -----------------------------------------------------------------------

export type AdminExplorerColumn<Row> = { key: string; label: string; render: (row: Row) => ReactNode; numeric?: boolean; sortKey?: string };

export type AdminExplorerProps<Row> = {
  /** Plural noun for the count line: "accounts". */
  noun: string;
  rows: readonly Row[];
  config: AdminExplorerConfig<Row>;
  sorts: readonly { key: string; label: string; direction: AdminSortDirection }[];
  columns: readonly AdminExplorerColumn<Row>[];
  /** One row as a list item or grid card. */
  renderCard: (row: Row) => ReactNode;
  /** The drawer's title and body for the selected row; no drawer without it. */
  detailTitle?: (row: Row) => string;
  renderDetail?: (row: Row) => ReactNode;
  initialState?: Partial<AdminExplorerState>;
  emptyText: string;
  noMatchText: string;
  searchLabel?: string;
};

/** "Plan" → "plan", "Last active" → "last active", but "AI use" stays "AI use". */
function filterNoun(label: string): string {
  return /^[A-Z]{2}/.test(label) ? label : label.charAt(0).toLowerCase() + label.slice(1);
}

/** The small picture beside each Table / List / Grid word. Decorative; the word is the label. */
function ViewModeIcon({ mode }: { mode: AdminViewMode }) {
  const common = { className: "acc-toggle-icon", viewBox: "0 0 16 16", width: 14, height: 14, fill: "none", stroke: "currentColor", strokeWidth: 1.5, "aria-hidden": true, focusable: false } as const;
  if (mode === "table") {
    return (
      <svg {...common}>
        <rect x="1.75" y="2.75" width="12.5" height="10.5" rx="1.5" />
        <path d="M1.75 6.25h12.5M1.75 9.75h12.5M6.25 6.25v7" />
      </svg>
    );
  }
  if (mode === "list") {
    return (
      <svg {...common} strokeLinecap="round">
        <path d="M5.5 4h8.75M5.5 8h8.75M5.5 12h8.75M1.75 4h.5M1.75 8h.5M1.75 12h.5" />
      </svg>
    );
  }
  return (
    <svg {...common}>
      <rect x="1.75" y="1.75" width="5" height="5" rx="1" />
      <rect x="9.25" y="1.75" width="5" height="5" rx="1" />
      <rect x="1.75" y="9.25" width="5" height="5" rx="1" />
      <rect x="9.25" y="9.25" width="5" height="5" rx="1" />
    </svg>
  );
}

/**
 * The fleet-standard explorer: row one is search, sort and the Table / List / Grid toggle; row two
 * is the filter chips with counts. Selecting a row opens the detail drawer.
 */
export function AdminExplorer<Row>({
  noun, rows, config, sorts, columns, renderCard, detailTitle, renderDetail, initialState, emptyText, noMatchText, searchLabel,
}: AdminExplorerProps<Row>) {
  const [state, dispatch] = useReducer(
    adminExplorerReducer,
    { ...(sorts[0] ? { sort: { key: sorts[0].key, direction: sorts[0].direction } } : {}), ...initialState },
    initialAdminExplorerState,
  );
  const ids = useId();
  const result = filterAndSortRows(rows, state, config);
  const filterFields = config.fields.filter((field) => field.filter);
  const selected = state.selectedId ? rows.find((row) => config.id(row) === state.selectedId) ?? null : null;
  const sortValue = `${state.sort.key}:${state.sort.direction}`;
  const filtered = Boolean(state.search || Object.keys(state.filters).length);
  const open = (row: Row) => dispatch({ type: "select", id: config.id(row) });

  return (
    <div className="acc-explorer" data-view-mode={state.view}>
      <div className="acc-explorer-bar" role="search">
        <label className="acc-sr-only" htmlFor={`${ids}-search`}>{searchLabel ?? `Search ${noun}`}</label>
        <input
          id={`${ids}-search`} className="acc-input acc-search" type="search" autoComplete="off" spellCheck={false}
          placeholder={searchLabel ?? `Search ${noun}`} value={state.search}
          onChange={(e) => dispatch({ type: "search", value: e.target.value })}
        />
        <label className="acc-sr-only" htmlFor={`${ids}-sort`}>Sort</label>
        <select
          id={`${ids}-sort`} className="acc-input acc-select" value={sortValue}
          onChange={(e) => {
            const [key, direction] = e.target.value.split(":");
            dispatch({ type: "sort", key, direction: direction === "desc" ? "desc" : "asc" });
          }}
        >
          {sorts.map((sort) => <option key={`${sort.key}:${sort.direction}`} value={`${sort.key}:${sort.direction}`}>{sort.label}</option>)}
          {sorts.some((s) => `${s.key}:${s.direction}` === sortValue) ? null : <option value={sortValue}>{columns.find((c) => (c.sortKey ?? c.key) === state.sort.key)?.label ?? "Custom"} ({state.sort.direction === "asc" ? "ascending" : "descending"})</option>}
        </select>
        <div className="acc-toggle" role="group" aria-label="View">
          {ADMIN_VIEW_MODES.map((mode) => (
            <button key={mode} type="button" className="acc-toggle-button" aria-pressed={state.view === mode} onClick={() => dispatch({ type: "view", view: mode })}>
              <ViewModeIcon mode={mode} />
              {ADMIN_VIEW_MODE_LABELS[mode]}
            </button>
          ))}
        </div>
      </div>
      {filterFields.length ? (
        <div className="acc-explorer-filters">
          {filterFields.map((field) => {
            const counts = countFilterOptions(rows, field);
            const current = Object.keys(state.filters).includes(field.key) ? state.filters[field.key] : "";
            return (
              <div key={field.key} className="acc-chips" role="group" aria-label={field.label}>
                <button type="button" className="acc-chip-button" aria-pressed={!current} onClick={() => dispatch({ type: "filter", key: field.key, value: null })}>
                  All {filterNoun(field.label)}
                </button>
                {field.filter?.options.map((option) => (
                  <button key={option.value} type="button" className="acc-chip-button" aria-pressed={current === option.value} onClick={() => dispatch({ type: "filter", key: field.key, value: current === option.value ? null : option.value })}>
                    {option.label} <span className="acc-chip-count">{formatCompactNumber(counts[option.value] ?? 0)}</span>
                  </button>
                ))}
              </div>
            );
          })}
        </div>
      ) : null}
      <div className="acc-explorer-meta">
        <p className="acc-count" aria-live="polite">
          {result.matched === result.total ? `${formatCompactNumber(result.total)} ${noun}` : `${formatCompactNumber(result.matched)} of ${formatCompactNumber(result.total)} ${noun}`}
        </p>
        {filtered ? <button type="button" className="acc-link-button" onClick={() => dispatch({ type: "clearFilters" })}>Clear search and filters</button> : null}
      </div>

      {!rows.length ? (
        <AdminEmpty>{emptyText}</AdminEmpty>
      ) : !result.rows.length ? (
        <AdminEmpty>{noMatchText}</AdminEmpty>
      ) : state.view === "table" ? (
        <div className="acc-table-wrap">
          <table className="acc-table">
            <thead>
              <tr>
                {columns.map((column) => {
                  const sortKey = column.sortKey ?? column.key;
                  const sortable = config.fields.some((f) => f.key === sortKey && f.sortable);
                  const sorted = state.sort.key === sortKey;
                  return (
                    <th key={column.key} scope="col" className={cx(column.numeric && "acc-num")} aria-sort={sorted ? (state.sort.direction === "asc" ? "ascending" : "descending") : undefined}>
                      {sortable ? (
                        <button type="button" className="acc-th-button" onClick={() => dispatch({ type: "sort", key: sortKey })}>
                          {column.label}{sorted ? <span aria-hidden="true">{state.sort.direction === "asc" ? " ↑" : " ↓"}</span> : null}
                        </button>
                      ) : column.label}
                    </th>
                  );
                })}
              </tr>
            </thead>
            <tbody>
              {result.rows.map((row) => (
                <tr key={config.id(row)} data-selected={state.selectedId === config.id(row) || undefined}>
                  {columns.map((column, index) => (
                    <td key={column.key} data-label={column.label} className={cx(column.numeric && "acc-num")}>
                      {index === 0 && renderDetail ? (
                        <button type="button" className="acc-row-open" onClick={() => open(row)}>{column.render(row)}</button>
                      ) : column.render(row)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <ul className={state.view === "grid" ? "acc-grid" : "acc-list"}>
          {result.rows.map((row) => (
            <li key={config.id(row)}>
              {renderDetail ? (
                <button type="button" className="acc-item" onClick={() => open(row)} aria-pressed={state.selectedId === config.id(row)}>{renderCard(row)}</button>
              ) : <div className="acc-item">{renderCard(row)}</div>}
            </li>
          ))}
        </ul>
      )}
      {result.hasMore ? (
        <button type="button" className="acc-button" onClick={() => dispatch({ type: "more" })}>Show more {noun}</button>
      ) : null}
      {selected && renderDetail ? (
        <AdminDrawer title={detailTitle ? detailTitle(selected) : "Details"} onClose={() => dispatch({ type: "select", id: null })}>
          {renderDetail(selected)}
        </AdminDrawer>
      ) : null}
    </div>
  );
}

/** A slide-over panel. Escape (anywhere on the page) or the backdrop closes it; focus moves in, stays in, and returns. */
export function AdminDrawer({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const id = useId();
  const panelRef = useRef<HTMLElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const previous = typeof document !== "undefined" ? (document.activeElement as HTMLElement | null) : null;
    closeRef.current?.focus();
    return () => previous?.focus?.();
  }, []);
  // Escape closes from anywhere on the page, even when focus has left the panel.
  useEffect(() => {
    const onEscape = (event: globalThis.KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      event.preventDefault();
      onClose();
    };
    document.addEventListener("keydown", onEscape);
    return () => document.removeEventListener("keydown", onEscape);
  }, [onClose]);
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== "Tab" || !panelRef.current) return;
    const focusable = [...panelRef.current.querySelectorAll<HTMLElement>("a[href], button:not([disabled]), input, select, textarea, [tabindex]:not([tabindex='-1'])")];
    if (!focusable.length) return;
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  };
  return (
    <div className="acc-drawer-layer" onKeyDown={onKeyDown}>
      <div className="acc-drawer-backdrop" onClick={onClose} aria-hidden="true" />
      <aside ref={panelRef} className="acc-drawer" role="dialog" aria-modal="true" aria-labelledby={id}>
        <div className="acc-drawer-head">
          <h2 id={id} className="acc-h2">{title}</h2>
          <button ref={closeRef} type="button" className="acc-button" onClick={onClose}>Close</button>
        </div>
        <div className="acc-drawer-body">{children}</div>
      </aside>
    </div>
  );
}

// ---- Users --------------------------------------------------------------------------

export function AdminPlanBadge({ plan }: { plan: AdminUserRow["plan"] }) {
  return <span className="acc-badge" data-plan={plan}>{ADMIN_USER_PLAN_LABELS[plan] ?? "Free"}</span>;
}

/** One account in the drawer: metadata and counts only. */
export function AdminUserDetail({ user, now }: { user: AdminUserRow; now: number }) {
  const types = recordCountEntries(user.recordCounts);
  return (
    <div className="acc-detail">
      <p className="acc-detail-lead"><AdminPlanBadge plan={user.plan} /> <span className="acc-mono">{user.id}</span></p>
      <dl className="acc-dl">
        <dt>Email</dt><dd>{user.email ?? "No email on file"}</dd>
        <dt>Joined</dt><dd>{user.joinedAt === null ? "Unknown" : `${formatShortDate(user.joinedAt)} · ${formatPastTime(user.joinedAt, now)}`}</dd>
        <dt>Last seen</dt><dd>{formatPastTime(user.lastSeenAt, now)}</dd>
        <dt>Records</dt><dd className="acc-num-text">{formatCompactNumber(user.recordCount)}</dd>
        <dt>AI connections</dt><dd className="acc-num-text">{formatCompactNumber(user.aiConnections)}</dd>
      </dl>
      <h3 className="acc-h3">Storage</h3>
      <AdminQuotaBar used={user.storedBytes} quota={user.quotaBytes} label="Storage" />
      <h3 className="acc-h3">Records by type</h3>
      {types.length ? (
        <ul className="acc-kv">
          {types.map(({ type, count }) => <li key={type}><span>{type}</span><span className="acc-num-text">{formatCompactNumber(count)}</span></li>)}
        </ul>
      ) : <AdminEmpty>No records saved yet.</AdminEmpty>}
      <p className="acc-footnote">Metadata and counts only. The admin pages never show what someone wrote or uploaded.</p>
    </div>
  );
}

export function AdminUsersView({ users, now, generatedAt, initialState }: { users: readonly AdminUserRow[] | undefined; now: number; generatedAt?: number; initialState?: Partial<AdminExplorerState> }) {
  const config: AdminExplorerConfig<AdminUserRow> = { fields: adminUserFields(now), id: (row) => row.id };
  const columns: AdminExplorerColumn<AdminUserRow>[] = [
    {
      key: "name", label: "Account", render: (u) => (
        <span className="acc-cell-stack"><span className="acc-strong">{u.displayName}</span><span className="acc-muted">{u.email ?? u.id}</span></span>
      ),
    },
    { key: "plan", label: "Plan", render: (u) => <AdminPlanBadge plan={u.plan} /> },
    { key: "joinedAt", label: "Joined", render: (u) => (u.joinedAt === null ? "Unknown" : formatShortDate(u.joinedAt)) },
    { key: "lastSeenAt", label: "Last seen", render: (u) => formatPastTime(u.lastSeenAt, now) },
    { key: "recordCount", label: "Records", numeric: true, render: (u) => formatCompactNumber(u.recordCount) },
    { key: "storedBytes", label: "Storage", numeric: true, render: (u) => formatBytesCompact(u.storedBytes) },
    { key: "aiConnections", label: "AI", numeric: true, render: (u) => formatCompactNumber(u.aiConnections) },
  ];
  return (
    <div className="acc-view" data-view="users">
      <AdminPageHeader {...routeHeader("users")} generatedAt={generatedAt} now={now} />
      <div className="acc-card">
        {users === undefined ? (
          <p className="acc-empty" aria-busy="true">Loading accounts…</p>
        ) : (
          <AdminExplorer
            noun="accounts"
            rows={users}
            config={config}
            sorts={ADMIN_USER_SORTS}
            columns={columns}
            initialState={initialState}
            emptyText={ADMIN_EMPTY_COPY.users}
            noMatchText={ADMIN_EMPTY_COPY.usersFiltered}
            searchLabel="Search name, email or account id"
            detailTitle={(u) => u.displayName}
            renderDetail={(u) => <AdminUserDetail user={u} now={now} />}
            renderCard={(u) => (
              <span className="acc-item-body">
                <span className="acc-item-top"><span className="acc-strong">{u.displayName}</span><AdminPlanBadge plan={u.plan} /></span>
                <span className="acc-muted">{u.email ?? u.id}</span>
                <span className="acc-item-meta">
                  {formatCompactNumber(u.recordCount)} records · {formatBytesCompact(u.storedBytes)} · seen {formatPastTime(u.lastSeenAt, now)}
                </span>
              </span>
            )}
          />
        )}
      </div>
    </div>
  );
}

// ---- Usage --------------------------------------------------------------------------

type UsageHeaderProps = Omit<AdminUsageOptions, "dataByPeriod"> & {
  generatedAt?: number;
  now?: number;
  periods?: readonly AdminUsagePeriod[];
};

/** Also usable by sites that supply their own usage cards. */
export function AdminUsageHeader({ generatedAt, now, period, periods = ADMIN_USAGE_PERIODS, onPeriodChange, onRefresh }: UsageHeaderProps) {
  const [clock, setClock] = useState<number>();
  const [refreshing, startRefresh] = useTransition();
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (now !== undefined || !isValidDateMs(generatedAt)) return;
    const tick = () => setClock(Date.now());
    const first = window.setTimeout(tick, 0);
    const timer = window.setInterval(tick, 60_000);
    return () => {
      window.clearTimeout(first);
      window.clearInterval(timer);
    };
  }, [now, generatedAt]);

  return (
    <div className="acc-page-head">
      <h1 className="acc-h1">Usage</h1>
      <div className="acc-usage-controls">
        {period && onPeriodChange && periods.length > 1 ? (
          <select className="acc-input" aria-label="Usage period" value={period}
            onChange={(event) => onPeriodChange(event.target.value as AdminUsagePeriod)}>
            {periods.map((value) => <option key={value} value={value}>{ADMIN_USAGE_PERIOD_LABELS[value]}</option>)}
          </select>
        ) : period ? <span className="acc-muted">{ADMIN_USAGE_PERIOD_LABELS[period]}</span> : null}
        {isValidDateMs(generatedAt) ? (
          <p className="acc-updated">Updated <time dateTime={isoOf(generatedAt)}>{formatPastTime(generatedAt, now ?? clock ?? generatedAt)}</time></p>
        ) : null}
        {onRefresh ? (
          <button type="button" className="acc-button" disabled={refreshing} onClick={() => {
            setFailed(false);
            startRefresh(async () => {
              try { await onRefresh(); } catch { setFailed(true); }
            });
          }}>{refreshing ? "Refreshing…" : "Refresh"}</button>
        ) : null}
        {failed ? <span role="status">Refresh failed. Try again.</span> : null}
      </div>
    </div>
  );
}

export type AdminUsageViewProps = AdminUsageOptions & { data: AdminUsageData; now?: number };

export function AdminUsageView({ data: fallback, now, dataByPeriod, period, onPeriodChange, onRefresh }: AdminUsageViewProps) {
  const [selected, setSelected] = useState<AdminUsagePeriod>("30d");
  const available = ADMIN_USAGE_PERIODS.filter((value) => dataByPeriod?.[value]);
  const periods = available.length
    ? ADMIN_USAGE_PERIODS.filter((value) => value === period || available.includes(value))
    : onPeriodChange ? ADMIN_USAGE_PERIODS : [];
  const active = period ?? (periods.includes(selected) ? selected : periods[0]);
  const data = active ? dataByPeriod?.[active] ?? fallback : fallback;
  const at = now ?? data.generatedAt;
  const changePeriod = (value: AdminUsagePeriod) => {
    setSelected(value);
    onPeriodChange?.(value);
  };
  const convex = Math.max(0, finiteOr(data.storage.convexBytes));
  const b2 = Math.max(0, finiteOr(data.storage.b2Bytes));
  const total = convex + b2;
  const saved = Math.max(0, finiteOr(data.storage.dedupeSavedBytes));
  const savedShare = total + saved > 0 ? saved / (total + saved) : null;
  const convexShare = total > 0 ? convex / total : 0;
  return (
    <div className="acc-view" data-view="usage">
      <AdminUsageHeader generatedAt={data.generatedAt} now={now} period={active} periods={periods}
        onPeriodChange={period === undefined || onPeriodChange ? changePeriod : undefined} onRefresh={onRefresh} />
      <div className="acc-split">
        <AdminSection title="Storage">
          <div className="acc-tiles">
            <Tile label="Total stored" value={formatBytesCompact(total)} />
            <Tile label="Convex" value={formatBytesCompact(convex)} />
            <Tile label="B2 files" value={formatBytesCompact(b2)} />
            <Tile label="Saved by dedupe" value={formatBytesCompact(saved)} />
          </div>
          <div className="acc-stack-bar" role="img" aria-label={`Convex ${formatPercent(convexShare)}, B2 ${formatPercent(total > 0 ? 1 - convexShare : 0)} of stored bytes`}>
            <span className="acc-stack-a" style={{ width: `${Math.round(convexShare * 1000) / 10}%` }} />
            <span className="acc-stack-b" />
          </div>
          <p className="acc-legend"><span className="acc-key acc-key-a" /> Convex <span className="acc-key acc-key-b" /> B2</p>
          <AdminQuotaBar used={total} quota={data.storage.quotaBytes} label="Site storage" />
          <p className="acc-footnote">
            {savedShare === null ? "Dedupe savings appear once files are uploaded." : `Dedupe kept ${formatPercent(savedShare)} of uploaded bytes from being stored twice.`}
          </p>
        </AdminSection>
        <AdminSection title="Records by type">
          {data.recordsByType.length ? (
            <table className="acc-table acc-table-compact">
              <thead><tr><th scope="col">Type</th><th scope="col" className="acc-num">Total</th><th scope="col" className="acc-num">7 days</th><th scope="col" className="acc-num">30 days</th></tr></thead>
              <tbody>
                {data.recordsByType.map((r) => {
                  const before = Math.max(0, finiteOr(r.total) - finiteOr(r.added30d));
                  return (
                    <tr key={r.type}>
                      <td data-label="Type">{r.label}</td>
                      <td data-label="Total" className="acc-num">{formatCompactNumber(r.total)}</td>
                      <td data-label="7 days" className="acc-num">+{formatCompactNumber(r.added7d)}</td>
                      <td data-label="30 days" className="acc-num">
                        +{formatCompactNumber(r.added30d)} <AdminDeltaChip delta={computeDelta(finiteOr(r.total), before)} period="30 days ago" />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          ) : <AdminEmpty>{ADMIN_EMPTY_COPY.recordsByType}</AdminEmpty>}
        </AdminSection>
      </div>
      {data.daily.length ? (
        <div className="acc-charts">
          {data.daily.map((series) => (
            <AdminSection key={series.metric} title={series.label}>
              <AdminDailyBars points={series.points} label={series.label} format={series.format} />
            </AdminSection>
          ))}
        </div>
      ) : (
        <AdminSection title="Daily activity"><AdminEmpty>{ADMIN_EMPTY_COPY.daily}</AdminEmpty></AdminSection>
      )}
      <div className="acc-split">
        <AdminSection title="Top accounts by storage">
          {data.topAccounts.length ? (
            <ul className="acc-ranked">
              {data.topAccounts.slice(0, 20).map((a) => (
                <li key={a.id}>
                  <span className="acc-ranked-head"><span className="acc-strong">{a.label}</span><span className="acc-muted">{formatCompactNumber(a.recordCount)} records</span></span>
                  <AdminQuotaBar used={a.storedBytes} quota={a.quotaBytes} label={a.label} />
                </li>
              ))}
            </ul>
          ) : <AdminEmpty>{ADMIN_EMPTY_COPY.topAccounts}</AdminEmpty>}
        </AdminSection>
        <AdminSection title="Failing uploads" aside={data.failingUploads.length ? <span className="acc-count-badge" data-level="amber">{data.failingUploads.length}</span> : null}>
          {data.failingUploads.length ? (
            <ul className="acc-rows">
              {data.failingUploads.map((u) => (
                <li key={u.id}>
                  <AdminLed level={u.state === "failed" ? "red" : "amber"} label={u.state === "failed" ? "Failed" : "Stuck"} />
                  <span className="acc-cell-stack">
                    <span className="acc-strong">{u.accountLabel}</span>
                    <span className="acc-muted">{[u.fileKind, formatBytesCompact(u.bytes), u.state === "failed" ? "failed" : "stuck", u.reason].filter(Boolean).join(" · ")}</span>
                  </span>
                  <time className="acc-muted" dateTime={isoOf(u.startedAt)}>{formatPastTime(u.startedAt, at)}</time>
                </li>
              ))}
            </ul>
          ) : <AdminEmpty>{ADMIN_EMPTY_COPY.failingUploads}</AdminEmpty>}
        </AdminSection>
      </div>
    </div>
  );
}

// ---- AI -----------------------------------------------------------------------------

const rateLevel = (rate: number, amber: number, red: number): AdminLightLevel => (!Number.isFinite(rate) ? "amber" : rate >= red ? "red" : rate >= amber ? "amber" : "green");

export function AdminAiView({ data, now }: { data: AdminAiData; now?: number }) {
  const at = now ?? data.generatedAt;
  const t = data.totals;
  const tools = [...data.byTool].sort((a, b) => finiteOr(b.calls) - finiteOr(a.calls));
  const maxCalls = tools.reduce((m, tool) => Math.max(m, finiteOr(tool.calls)), 0);
  return (
    <div className="acc-view" data-view="ai">
      <AdminPageHeader {...routeHeader("ai")} generatedAt={data.generatedAt} now={at} />
      <div className="acc-tiles acc-tiles-wide">
        <Tile label="Calls, 24 h" value={formatCompactNumber(t.calls24h)} />
        <Tile label="Calls, 7 days" value={formatCompactNumber(t.calls7d)} />
        <Tile label="Error rate, 7 days" value={formatPercent(t.errorRate7d)} level={rateLevel(finiteOr(t.errorRate7d, NaN), 0.05, 0.2)} />
        <Tile label="Refusal rate, 7 days" value={formatPercent(t.refusalRate7d)} level={rateLevel(finiteOr(t.refusalRate7d, NaN), 0.1, 0.3)} />
        <Tile label="Latency p50" value={formatDurationMs(t.p50Ms)} />
        <Tile label="Latency p95" value={formatDurationMs(t.p95Ms)} />
      </div>
      <AdminSection title="Calls by day">
        {data.daily.length ? <AdminDailyBars points={data.daily} label="MCP tool calls" /> : <AdminEmpty>{ADMIN_EMPTY_COPY.daily}</AdminEmpty>}
      </AdminSection>
      <div className="acc-split">
        <AdminSection title="Calls by tool">
          {tools.length ? (
            <ul className="acc-hbars">
              {tools.slice(0, 40).map((tool) => {
                const calls = finiteOr(tool.calls);
                const errorRate = calls > 0 ? finiteOr(tool.errors) / calls : 0;
                return (
                  <li key={tool.tool}>
                    <span className="acc-hbar-head">
                      <span className="acc-mono">{tool.tool}</span>
                      <span className="acc-num-text">{formatCompactNumber(calls)}</span>
                    </span>
                    <span className="acc-bar"><span className="acc-bar-fill" style={{ width: `${maxCalls > 0 ? Math.round((calls / maxCalls) * 1000) / 10 : 0}%` }} /></span>
                    <span className="acc-muted">{formatPercent(errorRate)} errors{typeof tool.p95Ms === "number" ? ` · p95 ${formatDurationMs(tool.p95Ms)}` : ""}</span>
                  </li>
                );
              })}
            </ul>
          ) : <AdminEmpty>{ADMIN_EMPTY_COPY.byTool}</AdminEmpty>}
        </AdminSection>
        <AdminSection title="Calls by client">
          {data.byClient.length ? (
            <table className="acc-table acc-table-compact">
              <thead><tr><th scope="col">Client</th><th scope="col" className="acc-num">Calls</th><th scope="col">Last call</th></tr></thead>
              <tbody>
                {[...data.byClient].sort((a, b) => finiteOr(b.calls) - finiteOr(a.calls)).map((c) => (
                  <tr key={c.client}>
                    <td data-label="Client">{c.client}</td>
                    <td data-label="Calls" className="acc-num">{formatCompactNumber(c.calls)}</td>
                    <td data-label="Last call">{formatPastTime(c.lastSeenAt, at)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : <AdminEmpty>{ADMIN_EMPTY_COPY.byClient}</AdminEmpty>}
        </AdminSection>
      </div>
      <div className="acc-split">
        <AdminSection title="Active keys and grants">
          {data.keys.length ? (
            <ul className="acc-rows">
              {data.keys.map((key) => (
                <li key={key.id}>
                  <span className="acc-cell-stack">
                    <span className="acc-strong">{key.label}</span>
                    <span className="acc-mono acc-key-mask">{maskKeyPrefix(key.prefix)}</span>
                  </span>
                  <span className="acc-cell-stack acc-right">
                    <span className="acc-muted">{key.kind === "oauth_grant" ? "AI grant" : "API key"}</span>
                    <span className="acc-muted">used {formatPastTime(key.lastUsedAt, at)}</span>
                  </span>
                </li>
              ))}
            </ul>
          ) : <AdminEmpty>{ADMIN_EMPTY_COPY.keys}</AdminEmpty>}
        </AdminSection>
        <AdminSection title="Imports and batches">
          {data.imports.length ? (
            <ul className="acc-rows">
              {data.imports.map((job) => (
                <li key={job.id}>
                  <AdminLed level={job.state === "failed" ? "red" : job.state === "running" ? "amber" : "green"} label={job.state === "failed" ? "Failed" : job.state === "running" ? "Running" : "Done"} />
                  <span className="acc-cell-stack">
                    <span className="acc-strong">{job.label}</span>
                    <span className="acc-muted">{formatCompactNumber(job.items)} items · {job.state === "running" ? "running" : job.state}</span>
                  </span>
                  <time className="acc-muted" dateTime={isoOf(job.startedAt)}>{formatPastTime(job.startedAt, at)}</time>
                </li>
              ))}
            </ul>
          ) : <AdminEmpty>{ADMIN_EMPTY_COPY.imports}</AdminEmpty>}
        </AdminSection>
      </div>
    </div>
  );
}

// ---- Health -------------------------------------------------------------------------

const httpsUrl = (url: unknown) => (typeof url === "string" && /^https:\/\/[^\s"'<>]+$/.test(url) ? url : null);

export function AdminHealthView({ data, now }: { data: AdminHealthData; now?: number }) {
  const at = now ?? data.generatedAt;
  const d = data.deployment;
  const commitUrl = httpsUrl(d.commitUrl);
  const errors = [...data.errorsByFunction].sort((a, b) => finiteOr(b.count24h) - finiteOr(a.count24h));
  const deployLevel: AdminLightLevel = d.state === "ready" ? "green" : d.state === "error" ? "red" : "amber";
  return (
    <div className="acc-view" data-view="health">
      <AdminPageHeader {...routeHeader("health")} generatedAt={data.generatedAt} now={at} />
      <div className="acc-split">
        <AdminSection title="Deployment" aside={<AdminLed level={deployLevel} label={`Deploy ${d.state}`} />}>
          <dl className="acc-dl">
            <dt>Environment</dt><dd>{d.environment}</dd>
            <dt>Version</dt><dd className="acc-mono">{d.version ?? "Not reported"}</dd>
            <dt>Commit</dt>
            <dd className="acc-mono">{d.commit ? (commitUrl ? <a href={commitUrl} rel="noreferrer">{d.commit.slice(0, 7)}</a> : d.commit.slice(0, 7)) : "Not reported"}</dd>
            <dt>Deployed</dt><dd>{formatPastTime(d.deployedAt, at)}</dd>
            {d.convexDeployment ? (<><dt>Convex</dt><dd className="acc-mono">{d.convexDeployment}</dd></>) : null}
          </dl>
        </AdminSection>
        <AdminSection title="Uptime">
          {data.uptime.length ? (
            <ul className="acc-uptime">
              {data.uptime.map((check) => (
                <li key={check.path} data-ok={check.ok}>
                  <AdminLed level={check.ok ? "green" : "red"} label={check.ok ? "Up" : "Down"} />
                  <span className="acc-mono acc-strong">{check.path}</span>
                  <span className="acc-muted">{check.status ?? "No answer"}</span>
                  <span className="acc-num-text">{formatDurationMs(check.latencyMs)}</span>
                  <span className="acc-muted">{formatPastTime(check.checkedAt, at)}</span>
                </li>
              ))}
            </ul>
          ) : <AdminEmpty>{ADMIN_EMPTY_COPY.uptime}</AdminEmpty>}
        </AdminSection>
      </div>
      <AdminSection title="Errors by function">
        {errors.length ? (
          <table className="acc-table">
            <thead><tr><th scope="col">Function</th><th scope="col" className="acc-num">24 h</th><th scope="col" className="acc-num">7 days</th><th scope="col">Last</th></tr></thead>
            <tbody>
              {errors.map((e) => (
                <tr key={e.fn}>
                  <td data-label="Function" className="acc-mono">{e.fn}</td>
                  <td data-label="24 h" className="acc-num">{formatCompactNumber(e.count24h)}</td>
                  <td data-label="7 days" className="acc-num">{formatCompactNumber(e.count7d)}</td>
                  <td data-label="Last">{formatPastTime(e.lastAt, at)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : <AdminEmpty>{ADMIN_EMPTY_COPY.errorsByFunction}</AdminEmpty>}
      </AdminSection>
      <div className="acc-split acc-split-3">
        <AdminSection title="Failed and stuck jobs">
          {data.jobs.length ? (
            <ul className="acc-rows">
              {data.jobs.map((job) => (
                <li key={job.id}>
                  <AdminLed level={job.state === "failed" ? "red" : "amber"} label={job.state === "failed" ? "Failed" : "Stuck"} />
                  <span className="acc-cell-stack">
                    <span className="acc-strong acc-mono">{job.name}</span>
                    <span className="acc-muted">{job.state}{typeof job.attempts === "number" ? ` · ${job.attempts} attempts` : ""}</span>
                  </span>
                  <span className="acc-muted">{formatPastTime(job.since, at)}</span>
                </li>
              ))}
            </ul>
          ) : <AdminEmpty>{ADMIN_EMPTY_COPY.jobs}</AdminEmpty>}
        </AdminSection>
        <AdminSection title="Scheduled jobs">
          {data.crons.length ? (
            <ul className="acc-rows">
              {data.crons.map((cron) => (
                <li key={cron.name}>
                  <AdminLed level={cron.lastStatus === "ok" ? "green" : cron.lastStatus === "failed" ? "red" : "amber"} label={cron.lastStatus === "ok" ? "Last run ok" : cron.lastStatus === "failed" ? "Last run failed" : "Not run yet"} />
                  <span className="acc-cell-stack">
                    <span className="acc-strong acc-mono">{cron.name}</span>
                    {cron.schedule ? <span className="acc-muted">{cron.schedule}</span> : null}
                  </span>
                  <span className="acc-muted">{cron.lastRunAt === null ? "Not run yet" : formatPastTime(cron.lastRunAt, at)}</span>
                </li>
              ))}
            </ul>
          ) : <AdminEmpty>{ADMIN_EMPTY_COPY.crons}</AdminEmpty>}
        </AdminSection>
        <AdminSection title="Rate limits hit, 24 h">
          {data.rateLimitHits.some((r) => finiteOr(r.hits24h) > 0) ? (
            <ul className="acc-kv">
              {[...data.rateLimitHits].filter((r) => finiteOr(r.hits24h) > 0).sort((a, b) => finiteOr(b.hits24h) - finiteOr(a.hits24h)).map((r) => (
                <li key={r.bucket}><span className="acc-mono">{r.bucket}</span><span className="acc-num-text">{formatCompactNumber(r.hits24h)}</span></li>
              ))}
            </ul>
          ) : <AdminEmpty>{ADMIN_EMPTY_COPY.rateLimitHits}</AdminEmpty>}
        </AdminSection>
      </div>
    </div>
  );
}

// ---- Site Story ---------------------------------------------------------------------

function ExtraCard({ stat }: { stat: AdminSiteExtraStat }) {
  const value = typeof stat.value === "number" ? formatMetric(stat.value, stat.format) : stat.value;
  return (
    <div className="acc-card acc-stat acc-extra">
      <span className="acc-stat-label">{stat.label}</span>
      <span className="acc-stat-value">{value}</span>
      {stat.hint ? <span className="acc-stat-foot"><span className="acc-stat-hint">{stat.hint}</span></span> : null}
      <AdminSparkline values={stat.series} label={`${stat.label}, trend`} />
    </div>
  );
}

export type AdminSiteStoryViewProps = {
  /** The site's build-time siteStory.json (read through normalizeSiteStory, so any shape is safe). */
  story: AdminSiteStory | unknown;
  /** Live site-specific numbers; they replace the story's own extras with the same key. */
  extras?: readonly AdminSiteExtraStat[];
  /** Live call counts by tool name, for sizing the MCP chips. */
  toolCalls?: Readonly<Record<string, number>>;
  now?: number;
};

export function AdminSiteStoryView({ story: rawStory, extras = [], toolCalls, now }: AdminSiteStoryViewProps) {
  const story = normalizeSiteStory(rawStory);
  const [expanded, setExpanded] = useState(false);
  const shippedId = useId();
  const visible = expanded ? story.shipped : story.shipped.slice(0, SHIPPED_PREVIEW_COUNT);
  const velocity = siteStoryVelocity(story);
  const chips = mcpToolChips(story.mcpTools, toolCalls);
  const liveKeys = new Set(extras.map((e) => e.key));
  const allExtras = [...extras, ...story.extras.filter((e) => !liveKeys.has(e.key))];
  const imports = story.importExport.filter((e) => e.direction === "import");
  const exports = story.importExport.filter((e) => e.direction === "export");
  const first = story.git.firstCommitAt ? Date.parse(story.git.firstCommitAt) : null;
  const generated = story.generatedAt ? Date.parse(story.generatedAt) : null;
  return (
    <div className="acc-view" data-view="site">
      <AdminPageHeader title={story.site.name ? `${story.site.name}: Site Story` : "Site Story"} description={routeHeader("site").description} generatedAt={generated} now={now ?? generated ?? undefined} />
      <div className="acc-tiles acc-tiles-wide acc-story-band">
        <Tile label="First commit" value={first === null ? "Not recorded" : formatShortDate(first)} />
        <Tile label="Total commits" value={formatCompactNumber(story.git.totalCommits)} />
        <Tile label="Shipped commits · last 30 days" value={`${formatCompactNumber(story.git.commits30d)} · ${velocity.perWeek30d}/wk`} />
        <Tile label="Shipped commits · last 90 days" value={`${formatCompactNumber(story.git.commits90d)} · ${velocity.perWeek90d}/wk`} />
        <Tile label="Zero Coming" value={story.zeroComing.clean ? "Clean" : `${story.zeroComing.hits} to fix`} level={story.zeroComing.clean ? "green" : "amber"} />
      </div>
      {!story.zeroComing.clean ? (
        <p className="acc-flag" data-level="amber" role="status">
          <AdminLed level="amber" />
          Pages promise unbuilt features in {story.zeroComing.files.length} file{story.zeroComing.files.length === 1 ? "" : "s"}: {story.zeroComing.files.join(", ")}
        </p>
      ) : null}
      <div className="acc-story">
        <AdminSection title="Shipped" className="acc-shipped-card" aside={story.shipped.length > SHIPPED_PREVIEW_COUNT ? (
          <button type="button" className="acc-button" aria-expanded={expanded} aria-controls={shippedId} onClick={() => setExpanded(!expanded)}>
            {expanded ? "Show less" : `Show all (${story.shipped.length})`}
          </button>
        ) : null}>
          {story.shipped.length ? (
            <ol className="acc-shipped" id={shippedId}>
              {visible.map((item, index) => (
                <li key={`${item.date}-${item.ref ?? item.title}-${index}`} data-source={item.source}>
                  <time className="acc-shipped-date" dateTime={item.date}>{shortDay(item.date)}, {item.date.slice(0, 4)}</time>
                  <span className="acc-shipped-title">{item.title}</span>
                  {item.detail ? <span className="acc-shipped-detail">{item.detail}</span> : null}
                  {item.ref ? <span className="acc-ref acc-mono">{item.ref}</span> : null}
                </li>
              ))}
            </ol>
          ) : <AdminEmpty>{ADMIN_EMPTY_COPY.shipped}</AdminEmpty>}
        </AdminSection>
        <div className="acc-wall">
          <AdminSection title="What this site can do" aside={<span className="acc-muted">{story.pages.length} pages · {chips.length} MCP tools</span>}>
            <h3 className="acc-h3">MCP tools</h3>
            {chips.length ? (
              <ul className="acc-chip-wall" aria-label="MCP tools, sized by calls">
                {chips.map((chip) => (
                  <li key={chip.name} className="acc-chip acc-mono" data-size={chip.size}>
                    {chip.name}{chip.calls !== null ? <span className="acc-chip-count"> {formatCompactNumber(chip.calls)}</span> : null}
                  </li>
                ))}
              </ul>
            ) : <AdminEmpty>{ADMIN_EMPTY_COPY.mcpTools}</AdminEmpty>}
            <h3 className="acc-h3">Pages</h3>
            {story.pages.length ? (
              <ul className="acc-chip-wall">
                {story.pages.map((page) => <li key={page} className="acc-chip acc-mono" data-size={1}>{page}</li>)}
              </ul>
            ) : <AdminEmpty>{ADMIN_EMPTY_COPY.pages}</AdminEmpty>}
          </AdminSection>
          <div className="acc-split">
            <AdminSection title="Pro gates and limits">
              {story.proGates.length ? (
                <table className="acc-table acc-table-compact">
                  <thead><tr><th scope="col">Feature</th><th scope="col">Free</th><th scope="col">Pro</th></tr></thead>
                  <tbody>
                    {story.proGates.map((gate) => (
                      <tr key={gate.key}>
                        <td data-label="Feature">{gate.label}</td>
                        <td data-label="Free">{gate.free ?? "Included"}</td>
                        <td data-label="Pro">{gate.pro ?? "Included"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              ) : <AdminEmpty>{ADMIN_EMPTY_COPY.proGates}</AdminEmpty>}
            </AdminSection>
            <AdminSection title="Import and export">
              {story.importExport.length ? (
                <div className="acc-io">
                  <div>
                    <h3 className="acc-h3">Import</h3>
                    {imports.length ? <ul className="acc-chip-wall">{imports.map((e) => <li key={e.format} className="acc-chip" data-size={2} title={e.detail}>{e.format}</li>)}</ul> : <p className="acc-muted">None</p>}
                  </div>
                  <div>
                    <h3 className="acc-h3">Export</h3>
                    {exports.length ? <ul className="acc-chip-wall">{exports.map((e) => <li key={e.format} className="acc-chip" data-size={2} title={e.detail}>{e.format}</li>)}</ul> : <p className="acc-muted">None</p>}
                  </div>
                </div>
              ) : <AdminEmpty>{ADMIN_EMPTY_COPY.importExport}</AdminEmpty>}
            </AdminSection>
          </div>
        </div>
      </div>
      <h2 className="acc-h2 acc-band-title">This site in numbers</h2>
      {allExtras.length ? (
        <div className="acc-bento acc-bento-extras">{allExtras.map((stat) => <ExtraCard key={stat.key} stat={stat} />)}</div>
      ) : (
        <div className="acc-card"><AdminEmpty>{ADMIN_EMPTY_COPY.extras}</AdminEmpty></div>
      )}
    </div>
  );
}
