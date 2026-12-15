import { canonicalJson } from "./contract";

export const SEARCH_FINGERPRINT_VERSION = "v1" as const;
export const DEFAULT_MUTABLE_REFRESH_DAYS = 90;
export const DEFAULT_MUTABLE_REFRESH_MS = DEFAULT_MUTABLE_REFRESH_DAYS * 24 * 60 * 60 * 1000;
export const DEFAULT_LEASE_TTL_MS = 10 * 60 * 1000;
export const MIN_LEASE_TTL_MS = 60 * 1000;
export const MAX_LEASE_TTL_MS = 30 * 60 * 1000;
export const SEARCH_COVERAGE_DEFAULT_LIMIT = 20;
export const SEARCH_COVERAGE_MAX_LIMIT = 50;

export const SEARCH_OUTCOMES = [
  "found",
  "not_found",
  "partial",
  "paywalled",
  "unavailable",
  "error",
] as const;
export type SearchOutcome = (typeof SEARCH_OUTCOMES)[number];

export const SEARCH_COMPLETENESS = ["complete", "partial", "unknown"] as const;
export type SearchCompleteness = (typeof SEARCH_COMPLETENESS)[number];

export const SEARCH_METHODS = [
  "index_query",
  "image_browse",
  "catalog_lookup",
  "full_text",
  "book_scan",
  "archive_request",
  "other",
] as const;
export type SearchMethod = (typeof SEARCH_METHODS)[number];

export const SEARCH_RANGE_KINDS = ["pages", "images", "results", "entries"] as const;
export type SearchRangeKind = (typeof SEARCH_RANGE_KINDS)[number];

export const SEARCH_SOURCE_STABILITIES = ["mutable_index", "fixed_edition"] as const;
export type SearchSourceStability = (typeof SEARCH_SOURCE_STABILITIES)[number];

export type SearchSubjectSpec =
  | { kind: "person"; personId: string }
  | { kind: "line"; lineId: string; membershipRevision: number; coveredPersonIds?: string[] };

export type SearchRangeSpec = {
  kind: SearchRangeKind;
  start?: number;
  end?: number;
  total?: number;
};

export type SearchEventYears = {
  from?: number;
  to?: number;
};

export type SearchSpecification = {
  subject: SearchSubjectSpec;
  question: string;
  site: string;
  archive?: string;
  collectionId?: string;
  catalogId?: string;
  title?: string;
  author?: string;
  edition?: string;
  publicationYear?: number;
  volume?: string;
  shelfmark?: string;
  url?: string;
  query?: string;
  variants?: string[];
  filters?: Record<string, string>;
  place?: string;
  eventYears?: SearchEventYears;
  searchMethod?: SearchMethod;
  indexVersion?: string;
  range?: SearchRangeSpec;
  sourceStability?: SearchSourceStability;
};

const TRACKING_PARAM_EXACT = new Set([
  "fbclid",
  "gclid",
  "dclid",
  "gbraid",
  "wbraid",
  "mc_cid",
  "mc_eid",
  "msclkid",
  "yclid",
  "igshid",
  "_ga",
  "_gl",
  "_hsenc",
  "_hsmi",
  "ref",
  "ref_src",
  "referrer",
  "spm",
  "si",
  "ved",
  "ei",
  "oq",
  "gs_lcrp",
  "sxsrf",
  "sca_esv",
]);

const FORBIDDEN_CREDENTIAL_PARAMS = new Set([
  "signature",
  "sig",
  "x-amz-signature",
  "x-amz-credential",
  "x-amz-security-token",
  "x-amz-expires",
  "x-amz-date",
  "x-amz-algorithm",
  "x-goog-signature",
  "x-goog-credential",
  "x-goog-expires",
  "token",
  "access_token",
  "id_token",
  "refresh_token",
  "auth",
  "auth_token",
  "apikey",
  "api_key",
  "session",
  "sessionid",
  "jsessionid",
  "phpsessid",
  "cookie",
  "jwt",
  "bearer",
  "password",
  "passwd",
  "secret",
  "policy",
  "key-pair-id",
]);

const FORBIDDEN_QUERY_TEXT_PATTERNS = [
  /\bauthorization\s*:\s*(?:bearer|basic)\b/i,
  /\bcookie\s*:\s*[^\s;]+=/i,
  /\bx-amz-signature=/i,
  /\bx-goog-signature=/i,
  /\baccess_token=/i,
  /\brefresh_token=/i,
];

function isTrackingParam(name: string): boolean {
  const lower = name.toLowerCase();
  return lower.startsWith("utm_") || TRACKING_PARAM_EXACT.has(lower);
}

function isForbiddenCredentialParam(name: string): boolean {
  const lower = name.toLowerCase();
  return FORBIDDEN_CREDENTIAL_PARAMS.has(lower);
}

/**
 * Clean a search URL for storage and fingerprinting:
 * - Requires http(s)
 * - Rejects embedded userinfo, cookies, credentials, or signed URL parameters
 * - Strips tracking parameters and URL fragments
 * - Normalizes host casing, default ports, and deterministic query param ordering
 */
export function cleanSearchUrl(rawUrl?: string): string | undefined {
  if (rawUrl === undefined) return undefined;
  const trimmed = rawUrl.trim();
  if (!trimmed) return undefined;

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error("Search URL must be a valid http or https URL.");
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error("Search URL must use http or https.");
  }
  if (parsed.username || parsed.password) {
    throw new Error("Search URL must not contain embedded credentials.");
  }

  // Inspect fragment for leaked tokens/credentials before stripping it.
  if (parsed.hash) {
    const hashParams = new URLSearchParams(parsed.hash.slice(1));
    for (const [key] of hashParams.entries()) {
      if (isForbiddenCredentialParam(key)) {
        throw new Error(`Search URL must not contain signed or credential parameter "${key}".`);
      }
    }
  }

  const kept: Array<[string, string]> = [];
  for (const [key, value] of parsed.searchParams.entries()) {
    if (isForbiddenCredentialParam(key)) {
      throw new Error(`Search URL must not contain signed or credential parameter "${key}".`);
    }
    if (isTrackingParam(key)) continue;
    kept.push([key, value]);
  }
  kept.sort(([aKey, aVal], [bKey, bVal]) => aKey.localeCompare(bKey) || aVal.localeCompare(bVal));

  const hostname = parsed.hostname.toLowerCase();
  const port =
    (parsed.protocol === "http:" && parsed.port === "80") ||
    (parsed.protocol === "https:" && parsed.port === "443")
      ? ""
      : parsed.port
        ? `:${parsed.port}`
        : "";
  const pathname = parsed.pathname.length > 1 ? parsed.pathname.replace(/\/+$/, "") : parsed.pathname;
  const search = new URLSearchParams(kept).toString();

  return `${parsed.protocol}//${hostname}${port}${pathname}${search ? `?${search}` : ""}`;
}

/**
 * Validate and normalize exact query semantics:
 * - Preserves quotes, wildcards (*, ?), boolean operators, and accent-sensitive spellings (NFC)
 * - Rejects credential/cookie headers
 * - Collapses only outer whitespace (never alters quoted phrases or diacritics)
 */
export function sanitizeSearchQuery(rawQuery?: string): string | undefined {
  if (rawQuery === undefined) return undefined;
  const normalized = rawQuery.normalize("NFC").replace(/\r\n?/g, " ").trim();
  if (!normalized) return undefined;
  for (const pattern of FORBIDDEN_QUERY_TEXT_PATTERNS) {
    if (pattern.test(normalized)) {
      throw new Error("Search query must not contain cookies, authorization headers, or signed URL tokens.");
    }
  }
  return normalized;
}

export function normalizeSearchLabel(value?: string): string | undefined {
  if (value === undefined) return undefined;
  const normalized = value.normalize("NFC").replace(/\s+/g, " ").trim();
  return normalized ? normalized.toLowerCase() : undefined;
}

function normalizeLabel(value?: string): string | undefined {
  return normalizeSearchLabel(value);
}

function normalizeAccentSensitiveValue(value?: string): string | undefined {
  if (value === undefined) return undefined;
  const normalized = value.normalize("NFC").replace(/\s+/g, " ").trim();
  return normalized || undefined;
}

export function inferSourceStability(spec: Pick<SearchSpecification, "sourceStability" | "edition" | "publicationYear" | "shelfmark" | "indexVersion" | "searchMethod">): SearchSourceStability {
  if (spec.sourceStability) return spec.sourceStability;
  const hasBookMarkers = Boolean(
    spec.edition?.trim() ||
    spec.publicationYear !== undefined ||
    spec.shelfmark?.trim() ||
    spec.searchMethod === "book_scan",
  );
  if (hasBookMarkers && !spec.indexVersion?.trim()) {
    return "fixed_edition";
  }
  return "mutable_index";
}

export type CanonicalSearchPayload = {
  v: typeof SEARCH_FINGERPRINT_VERSION;
  subject: SearchSubjectSpec;
  question: string;
  site: string;
  archive?: string;
  collectionId?: string;
  catalogId?: string;
  title?: string;
  author?: string;
  edition?: string;
  publicationYear?: number;
  volume?: string;
  shelfmark?: string;
  canonicalUrl?: string;
  query?: string;
  variants?: string[];
  filters?: Record<string, string>;
  place?: string;
  eventYears?: SearchEventYears;
  searchMethod: SearchMethod;
  indexVersion?: string;
  range?: SearchRangeSpec;
};

export function canonicalizeSearchSpec(spec: SearchSpecification): {
  canonical: CanonicalSearchPayload;
  canonicalUrl?: string;
  safeQuery?: string;
  sourceStability: SearchSourceStability;
} {
  const question = normalizeLabel(spec.question);
  if (!question) throw new Error("Search question is required.");
  const site = normalizeLabel(spec.site);
  if (!site) throw new Error("Search site/repository is required.");

  const canonicalUrl = cleanSearchUrl(spec.url);
  const safeQuery = sanitizeSearchQuery(spec.query);

  const variants = spec.variants
    ? [...new Set(spec.variants.map((v) => normalizeAccentSensitiveValue(v)).filter((v): v is string => Boolean(v)))].sort()
    : undefined;

  let filters: Record<string, string> | undefined;
  if (spec.filters && Object.keys(spec.filters).length > 0) {
    const sortedEntries = Object.entries(spec.filters)
      .map(([k, v]) => [k.normalize("NFC").trim().toLowerCase(), v.normalize("NFC").trim()] as const)
      .filter(([k, v]) => k.length > 0 && v.length > 0)
      .sort(([a], [b]) => a.localeCompare(b));
    if (sortedEntries.length > 0) {
      filters = Object.fromEntries(sortedEntries);
    }
  }

  const eventYears =
    spec.eventYears && (spec.eventYears.from !== undefined || spec.eventYears.to !== undefined)
      ? {
          ...(spec.eventYears.from !== undefined ? { from: spec.eventYears.from } : {}),
          ...(spec.eventYears.to !== undefined ? { to: spec.eventYears.to } : {}),
        }
      : undefined;

  if (eventYears?.from !== undefined && eventYears?.to !== undefined && eventYears.from > eventYears.to) {
    throw new Error("eventYears.from must not be greater than eventYears.to.");
  }

  const range = spec.range
    ? {
        kind: spec.range.kind,
        ...(spec.range.start !== undefined ? { start: spec.range.start } : {}),
        ...(spec.range.end !== undefined ? { end: spec.range.end } : {}),
        ...(spec.range.total !== undefined ? { total: spec.range.total } : {}),
      }
    : undefined;

  if (range?.start !== undefined && range?.end !== undefined && range.start > range.end) {
    throw new Error("range.start must not be greater than range.end.");
  }
  if (range?.end !== undefined && range?.total !== undefined && range.end > range.total) {
    throw new Error("range.end must not exceed range.total.");
  }
  if (range?.start !== undefined && range?.total !== undefined && range.start > range.total) {
    throw new Error("range.start must not exceed range.total.");
  }

  const subject: SearchSubjectSpec =
    spec.subject.kind === "person"
      ? { kind: "person", personId: spec.subject.personId.trim() }
      : {
          kind: "line",
          lineId: spec.subject.lineId.trim(),
          membershipRevision: spec.subject.membershipRevision,
          ...(spec.subject.coveredPersonIds && spec.subject.coveredPersonIds.length > 0
            ? { coveredPersonIds: [...new Set(spec.subject.coveredPersonIds.map((p) => p.trim()).filter(Boolean))].sort() }
            : {}),
        };

  const canonical: CanonicalSearchPayload = {
    v: SEARCH_FINGERPRINT_VERSION,
    subject,
    question,
    site,
    ...(normalizeLabel(spec.archive) ? { archive: normalizeLabel(spec.archive) } : {}),
    ...(normalizeAccentSensitiveValue(spec.collectionId) ? { collectionId: normalizeAccentSensitiveValue(spec.collectionId) } : {}),
    ...(normalizeAccentSensitiveValue(spec.catalogId) ? { catalogId: normalizeAccentSensitiveValue(spec.catalogId) } : {}),
    ...(normalizeLabel(spec.title) ? { title: normalizeLabel(spec.title) } : {}),
    ...(normalizeLabel(spec.author) ? { author: normalizeLabel(spec.author) } : {}),
    ...(normalizeLabel(spec.edition) ? { edition: normalizeLabel(spec.edition) } : {}),
    ...(spec.publicationYear !== undefined ? { publicationYear: spec.publicationYear } : {}),
    ...(normalizeLabel(spec.volume) ? { volume: normalizeLabel(spec.volume) } : {}),
    ...(normalizeAccentSensitiveValue(spec.shelfmark) ? { shelfmark: normalizeAccentSensitiveValue(spec.shelfmark) } : {}),
    ...(canonicalUrl ? { canonicalUrl } : {}),
    ...(safeQuery ? { query: safeQuery } : {}),
    ...(variants && variants.length > 0 ? { variants } : {}),
    ...(filters ? { filters } : {}),
    ...(normalizeLabel(spec.place) ? { place: normalizeLabel(spec.place) } : {}),
    ...(eventYears ? { eventYears } : {}),
    searchMethod: spec.searchMethod ?? "index_query",
    ...(normalizeAccentSensitiveValue(spec.indexVersion) ? { indexVersion: normalizeAccentSensitiveValue(spec.indexVersion) } : {}),
    ...(range ? { range } : {}),
  };

  return {
    canonical,
    canonicalUrl,
    safeQuery,
    sourceStability: inferSourceStability(spec),
  };
}

export async function computeSearchFingerprint(spec: SearchSpecification): Promise<{
  fingerprint: string;
  fingerprintVersion: typeof SEARCH_FINGERPRINT_VERSION;
  canonical: CanonicalSearchPayload;
  canonicalUrl?: string;
  safeQuery?: string;
  sourceStability: SearchSourceStability;
}> {
  const { canonical, canonicalUrl, safeQuery, sourceStability } = canonicalizeSearchSpec(spec);
  const serialized = `${SEARCH_FINGERPRINT_VERSION}:${canonicalJson(canonical)}`;
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(serialized));
  const hex = [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
  return {
    fingerprint: `${SEARCH_FINGERPRINT_VERSION}_${hex}`,
    fingerprintVersion: SEARCH_FINGERPRINT_VERSION,
    canonical,
    canonicalUrl,
    safeQuery,
    sourceStability,
  };
}

export type LatestAttemptProjection = {
  attemptId: string;
  outcome: SearchOutcome;
  completeness: SearchCompleteness;
  searchedAt: string;
  searchedAtMs: number;
  sourceStability: SearchSourceStability;
  coverageConfidence: number;
  nextPage?: number;
  inspectedEnd?: number;
  rangeEnd?: number;
  rangeTotal?: number;
  retryAfter?: string;
  retryReason?: string;
};

export type ActiveLeaseProjection = {
  status: "active" | "completed" | "expired_incomplete" | "released";
  leaseExpiresAt?: number;
};

export type SearchReuseDecision =
  | {
      decision: "busy";
      countedAsCoverage: false;
      retryAfter: string;
      guidance: string;
    }
  | {
      decision: "reuse";
      countedAsCoverage: true;
      priorAttemptId: string;
      priorOutcome: "found" | "not_found";
      priorSearchedAt: string;
      coverageConfidence: number;
      guidance: string;
    }
  | {
      decision: "retry_after";
      countedAsCoverage: false;
      priorAttemptId: string;
      priorOutcome: "paywalled" | "unavailable" | "error";
      retryAfter: string;
      retryReason?: string;
      guidance: string;
    }
  | {
      decision: "proceed";
      countedAsCoverage: false;
      priorAttemptId?: string;
      priorOutcome?: SearchOutcome;
      resumeFromPage?: number;
      recoveredExpiredLease?: true;
      staleReason?: string;
      guidance: string;
    };

/**
 * Pure reuse/skip policy per F2a Section 2:
 * - Active unexpired lease -> busy
 * - Expired lease -> recoverable as incomplete (proceed, recoveredExpiredLease: true)
 * - Paywalled / unavailable / error -> NEVER counts as searched coverage; return retry_after if backoff active and no repeatReason
 * - Partial -> NEVER skipped; proceed with resumeFromPage (nextPage)
 * - Complete found/not_found -> reuse if fresh (fixed_edition never expires; mutable_index expires after 90 days) unless repeatReason supplied
 */
export function evaluateSearchReuse(params: {
  now: number;
  lease?: ActiveLeaseProjection | null;
  latest?: LatestAttemptProjection | null;
  repeatReason?: string;
  refreshWindowMs?: number;
}): SearchReuseDecision {
  const { now, lease, latest, repeatReason, refreshWindowMs = DEFAULT_MUTABLE_REFRESH_MS } = params;
  const hasRepeatReason = Boolean(repeatReason?.trim());

  let recoveredExpiredLease = false;
  if (lease && lease.status === "active" && typeof lease.leaseExpiresAt === "number") {
    if (lease.leaseExpiresAt > now) {
      return {
        decision: "busy",
        countedAsCoverage: false,
        retryAfter: new Date(lease.leaseExpiresAt).toISOString(),
        guidance: "Another search with the same canonical scope currently holds an active lease. Wait until lease expiry or check coverage again.",
      };
    }
    recoveredExpiredLease = true;
  }

  if (!latest) {
    return {
      decision: "proceed",
      countedAsCoverage: false,
      ...(recoveredExpiredLease ? { recoveredExpiredLease: true as const } : {}),
      guidance: recoveredExpiredLease
        ? "Previous lease expired without a recorded result (incomplete). Proceed to search."
        : "No prior search recorded for this scope. Proceed to search.",
    };
  }

  if (latest.outcome === "paywalled" || latest.outcome === "unavailable" || latest.outcome === "error") {
    const retryMs = latest.retryAfter ? Date.parse(latest.retryAfter) : NaN;
    if (!hasRepeatReason && Number.isFinite(retryMs) && retryMs > now) {
      return {
        decision: "retry_after",
        countedAsCoverage: false,
        priorAttemptId: latest.attemptId,
        priorOutcome: latest.outcome,
        retryAfter: latest.retryAfter!,
        ...(latest.retryReason ? { retryReason: latest.retryReason } : {}),
        guidance: `Prior attempt ended in ${latest.outcome} (not counted as coverage). Retry after ${latest.retryAfter} or supply repeatReason if access/conditions changed.`,
      };
    }
    return {
      decision: "proceed",
      countedAsCoverage: false,
      priorAttemptId: latest.attemptId,
      priorOutcome: latest.outcome,
      ...(recoveredExpiredLease ? { recoveredExpiredLease: true as const } : {}),
      guidance: `Prior attempt ended in ${latest.outcome} and does not count as searched coverage. Proceed to search.`,
    };
  }

  if (latest.outcome === "partial" || latest.completeness !== "complete") {
    const maxRangeBound =
      latest.rangeEnd !== undefined && latest.rangeTotal !== undefined
        ? Math.min(latest.rangeEnd, latest.rangeTotal)
        : (latest.rangeEnd ?? latest.rangeTotal);
    const rawResume =
      latest.nextPage ?? (latest.inspectedEnd !== undefined ? latest.inspectedEnd + 1 : undefined);
    const resumeFromPage =
      rawResume !== undefined && (maxRangeBound === undefined || rawResume <= maxRangeBound)
        ? rawResume
        : undefined;
    return {
      decision: "proceed",
      countedAsCoverage: false,
      priorAttemptId: latest.attemptId,
      priorOutcome: latest.outcome,
      ...(resumeFromPage !== undefined ? { resumeFromPage } : {}),
      ...(recoveredExpiredLease ? { recoveredExpiredLease: true as const } : {}),
      guidance:
        resumeFromPage !== undefined
          ? `Prior search was partial. Resume from page/image ${resumeFromPage} instead of starting from 1.`
          : "Prior search was incomplete. Proceed to complete coverage.",
    };
  }

  // Complete found or not_found
  const isFresh =
    latest.sourceStability === "fixed_edition"
      ? true
      : now - latest.searchedAtMs < refreshWindowMs;

  if (isFresh && !hasRepeatReason) {
    return {
      decision: "reuse",
      countedAsCoverage: true,
      priorAttemptId: latest.attemptId,
      priorOutcome: latest.outcome,
      priorSearchedAt: latest.searchedAt,
      coverageConfidence: latest.coverageConfidence,
      guidance:
        latest.sourceStability === "fixed_edition"
          ? "Complete search of a fixed edition is already recorded. Reuse prior attempt unless you supply an explicit repeatReason."
          : "Complete fresh search is already recorded within the 90-day refresh window. Reuse prior attempt unless you supply an explicit repeatReason.",
    };
  }

  return {
    decision: "proceed",
    countedAsCoverage: false,
    priorAttemptId: latest.attemptId,
    priorOutcome: latest.outcome,
    ...(recoveredExpiredLease ? { recoveredExpiredLease: true as const } : {}),
    ...(!isFresh ? { staleReason: "mutable_index_refresh_window_elapsed" } : {}),
    guidance: hasRepeatReason
      ? "Deliberate repeat requested with explicit repeatReason. Proceed to search."
      : "Prior mutable-index search exceeded the 90-day refresh window. Proceed to refresh.",
  };
}

/**
 * Parse ISO-8601 timestamp with timezone offset (e.g. 2026-12-15T12:00:00-07:00 or ...Z).
 */
export function parseSearchedAtWithOffset(value: string): {
  searchedAt: string;
  searchedAtMs: number;
  timezoneOffset: string;
} {
  const trimmed = value.trim();
  const match = trimmed.match(/(Z|[+-]\d{2}:\d{2})$/);
  if (!match) {
    throw new Error("searchedAt must be an ISO-8601 datetime with an explicit timezone offset (e.g. Z or -07:00).");
  }
  const ms = Date.parse(trimmed);
  if (!Number.isFinite(ms)) {
    throw new Error("searchedAt is not a valid ISO-8601 datetime.");
  }
  return {
    searchedAt: trimmed,
    searchedAtMs: ms,
    timezoneOffset: match[1],
  };
}

/**
 * Redact private third-party names from free text when returning search attempt details.
 */
export function redactPrivateThirdParties(text: string, privateNames?: readonly string[]): string {
  if (!privateNames || privateNames.length === 0) return text;
  let result = text;
  for (const name of privateNames) {
    const trimmed = name.trim();
    if (trimmed.length < 2) continue;
    const escaped = trimmed.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    result = result.replace(new RegExp(escaped, "gi"), "[REDACTED_PRIVATE_PERSON]");
  }
  return result;
}

/**
 * Validate and normalize result completeness, range coverage, confidence, and nextPage.
 * Prevents incomplete or partial scans (e.g., images 1-40 of 120 or nextPage: 41,
 * or line attempts leaving frozen members uninspected) from ever being recorded as complete.
 */
export function validateAndNormalizeSearchResult(params: {
  outcome: SearchOutcome;
  completeness?: SearchCompleteness;
  range?: SearchRangeSpec;
  inspectedCount?: number;
  inspectedStart?: number;
  inspectedEnd?: number;
  nextPage?: number;
  coverageConfidence: number;
  matchConfidence?: number;
  retryAfter?: string;
  hasUncoveredLineMembers?: boolean;
  priorInspectedEnd?: number;
  priorNextPage?: number;
}): {
  completeness: SearchCompleteness;
  nextPage?: number;
  effectiveInspectedEnd?: number;
} {
  const {
    outcome,
    completeness: requestedCompleteness,
    range,
    inspectedCount,
    inspectedStart,
    inspectedEnd,
    nextPage: requestedNextPage,
    coverageConfidence,
    matchConfidence,
    retryAfter,
    hasUncoveredLineMembers = false,
    priorInspectedEnd,
    priorNextPage,
  } = params;

  if (!Number.isInteger(coverageConfidence) || coverageConfidence < 1 || coverageConfidence > 10) {
    throw new Error("coverageConfidence must be an integer between 1 and 10.");
  }
  if (matchConfidence !== undefined && (!Number.isInteger(matchConfidence) || matchConfidence < 1 || matchConfidence > 10)) {
    throw new Error("matchConfidence must be an integer between 1 and 10.");
  }
  if (retryAfter !== undefined && !Number.isFinite(Date.parse(retryAfter))) {
    throw new Error("retryAfter must be a valid ISO date or datetime.");
  }
  if (inspectedCount !== undefined && (!Number.isInteger(inspectedCount) || inspectedCount < 0)) {
    throw new Error("inspectedCount must be a non-negative integer.");
  }
  if (inspectedStart !== undefined && (!Number.isInteger(inspectedStart) || inspectedStart < 0)) {
    throw new Error("inspectedStart must be a non-negative integer.");
  }
  if (inspectedEnd !== undefined && (!Number.isInteger(inspectedEnd) || inspectedEnd < 0)) {
    throw new Error("inspectedEnd must be a non-negative integer.");
  }
  if (requestedNextPage !== undefined && (!Number.isInteger(requestedNextPage) || requestedNextPage < 1)) {
    throw new Error("nextPage must be a positive integer.");
  }
  if (inspectedStart !== undefined && inspectedEnd !== undefined && inspectedStart > inspectedEnd) {
    throw new Error("inspectedStart must not be greater than inspectedEnd.");
  }

  // Default an omitted range.start to 1 whenever range.end or range.total is supplied
  // so 1-based ranges like {total: 120} or {end: 120} still enforce start-gap protection.
  const targetStart =
    range?.start !== undefined
      ? range.start
      : range?.end !== undefined || range?.total !== undefined
        ? 1
        : undefined;
  const targetEnd = range?.end ?? range?.total;
  const maxBound = range?.end !== undefined && range?.total !== undefined
    ? Math.min(range.end, range.total)
    : targetEnd;

  if (targetStart !== undefined && inspectedStart !== undefined && inspectedStart < targetStart) {
    throw new Error(`inspectedStart (${inspectedStart}) cannot be less than range.start (${targetStart}).`);
  }
  if (range?.end !== undefined && inspectedEnd !== undefined && inspectedEnd > range.end) {
    throw new Error(`inspectedEnd (${inspectedEnd}) cannot exceed range.end (${range.end}).`);
  }
  if (range?.total !== undefined && inspectedEnd !== undefined && inspectedEnd > range.total) {
    throw new Error(`inspectedEnd (${inspectedEnd}) cannot exceed range.total (${range.total}).`);
  }
  if (requestedNextPage !== undefined && inspectedEnd !== undefined && requestedNextPage <= inspectedEnd) {
    throw new Error(`nextPage (${requestedNextPage}) must be greater than inspectedEnd (${inspectedEnd}).`);
  }
  if (requestedNextPage !== undefined && maxBound !== undefined && requestedNextPage > maxBound) {
    throw new Error(`nextPage (${requestedNextPage}) cannot exceed range end/total (${maxBound}).`);
  }

  // Account for contiguous prior coverage when resuming a partial scan (e.g., 1-40 then 41-120).
  // When both priorInspectedEnd and priorNextPage exist, take the stricter (minimum) contiguous
  // frontier so an earlier start gap (e.g., 11-40 with nextPage: 1) can never be bypassed.
  const priorEndFromNextPage =
    priorNextPage !== undefined && priorNextPage >= 1 ? priorNextPage - 1 : undefined;
  const rawPriorEnd =
    priorInspectedEnd !== undefined && priorEndFromNextPage !== undefined
      ? Math.min(priorInspectedEnd, priorEndFromNextPage)
      : priorInspectedEnd !== undefined
        ? priorInspectedEnd
        : priorEndFromNextPage;
  const priorContiguousEnd =
    rawPriorEnd !== undefined && (targetStart === undefined || rawPriorEnd >= targetStart)
      ? rawPriorEnd
      : undefined;
  const maxAllowedStart =
    priorContiguousEnd !== undefined
      ? targetStart !== undefined
        ? Math.max(targetStart, priorContiguousEnd + 1)
        : priorContiguousEnd + 1
      : targetStart;

  const hasStartGap =
    maxAllowedStart !== undefined &&
    inspectedStart !== undefined &&
    inspectedStart > maxAllowedStart;

  const hasEndRemaining =
    maxBound !== undefined &&
    inspectedEnd !== undefined &&
    inspectedEnd < maxBound;

  const fullRangeSpan =
    range?.start !== undefined && range?.end !== undefined
      ? range.end - range.start + 1
      : range?.total;
  const sliceSpan =
    inspectedStart !== undefined && inspectedEnd !== undefined
      ? inspectedEnd - inspectedStart + 1
      : undefined;
  const priorCoveredCount =
    priorContiguousEnd !== undefined && targetStart !== undefined && priorContiguousEnd >= targetStart
      ? priorContiguousEnd - targetStart + 1
      : priorContiguousEnd ?? 0;

  const hasCountShortfall =
    inspectedCount !== undefined &&
    (sliceSpan !== undefined
      ? inspectedCount < sliceSpan
      : fullRangeSpan !== undefined && priorCoveredCount + inspectedCount < fullRangeSpan);

  const hasRemainingRange = Boolean(
    requestedNextPage !== undefined ||
    hasStartGap ||
    hasEndRemaining ||
    hasCountShortfall ||
    hasUncoveredLineMembers,
  );

  // Contiguous frontier achieved by combining prior coverage with this slice.
  // Never advance the contiguous frontier past an unexamined start gap or slice count shortfall.
  const effectiveInspectedEnd =
    hasStartGap || hasCountShortfall
      ? priorContiguousEnd
      : inspectedEnd !== undefined
        ? priorContiguousEnd !== undefined
          ? Math.max(priorContiguousEnd, inspectedEnd)
          : inspectedEnd
        : priorContiguousEnd;

  const deriveNextPage = (): number | undefined => {
    // Always prioritize an unexamined start gap or count shortfall over any caller-supplied nextPage!
    if ((hasStartGap || hasCountShortfall) && maxAllowedStart !== undefined && (maxBound === undefined || maxAllowedStart <= maxBound)) {
      return maxAllowedStart;
    }
    const contiguousNext =
      effectiveInspectedEnd !== undefined && (maxBound === undefined || effectiveInspectedEnd < maxBound)
        ? effectiveInspectedEnd + 1
        : undefined;
    if (requestedNextPage !== undefined) {
      return contiguousNext !== undefined ? Math.min(requestedNextPage, contiguousNext) : requestedNextPage;
    }
    return contiguousNext;
  };

  if (outcome === "paywalled" || outcome === "unavailable" || outcome === "error") {
    if (requestedCompleteness === "complete") {
      throw new Error(`Outcome "${outcome}" cannot have completeness "complete"; blocked or failed searches leave coverage unknown.`);
    }
    return {
      completeness: "unknown",
      ...(requestedNextPage !== undefined ? { nextPage: requestedNextPage } : {}),
      ...(priorContiguousEnd !== undefined ? { effectiveInspectedEnd: priorContiguousEnd } : {}),
    };
  }

  if (outcome === "partial") {
    if (requestedCompleteness === "complete") {
      throw new Error('Outcome "partial" cannot have completeness "complete".');
    }
    const nextPage = deriveNextPage();
    return {
      completeness: "partial",
      ...(nextPage !== undefined ? { nextPage } : {}),
      ...(effectiveInspectedEnd !== undefined ? { effectiveInspectedEnd } : {}),
    };
  }

  // outcome === "found" || outcome === "not_found"
  if (hasRemainingRange) {
    if (requestedCompleteness === "complete") {
      throw new Error(
        'Cannot mark completeness "complete" when unexamined pages/images, nextPage, or uncovered line members remain. Use completeness "partial" (or outcome "partial").',
      );
    }
    const nextPage = deriveNextPage();
    return {
      completeness: "partial",
      ...(nextPage !== undefined ? { nextPage } : {}),
      ...(effectiveInspectedEnd !== undefined ? { effectiveInspectedEnd } : {}),
    };
  }

  if (requestedCompleteness === "partial") {
    const nextPage = deriveNextPage();
    return {
      completeness: "partial",
      ...(nextPage !== undefined ? { nextPage } : {}),
      ...(effectiveInspectedEnd !== undefined ? { effectiveInspectedEnd } : {}),
    };
  }

  if (requestedCompleteness === "unknown") {
    return {
      completeness: "unknown",
      ...(effectiveInspectedEnd !== undefined ? { effectiveInspectedEnd } : {}),
    };
  }

  return {
    completeness: "complete",
    ...(effectiveInspectedEnd !== undefined ? { effectiveInspectedEnd } : {}),
  };
}

/**
 * Scope-bound keyset pagination cursor for family_history_search_coverage.
 * Encodes exact index position (searchedAtMs, _creationTime, _id) so paging
 * never scans from offset 0.
 */
export type CoverageCursorPosition = {
  searchedAtMs: number;
  creationTime: number;
  rowId: string;
};

export async function computeCoverageCursorScopeHash(scope: Record<string, unknown>): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(canonicalJson(scope)));
  return [...new Uint8Array(digest)].slice(0, 12).map((b) => b.toString(16).padStart(2, "0")).join("");
}

export function encodeCoverageCursor(scopeHash: string, position: CoverageCursorPosition): string {
  const json = JSON.stringify({
    v: 2,
    s: scopeHash,
    t: position.searchedAtMs,
    c: position.creationTime,
    id: position.rowId,
  });
  const bytes = new TextEncoder().encode(json);
  let binary = "";
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

export function decodeCoverageCursor(cursor: string, expectedScopeHash: string): CoverageCursorPosition {
  let parsed: { v?: unknown; s?: unknown; t?: unknown; c?: unknown; id?: unknown };
  try {
    const padded = cursor.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((cursor.length + 3) % 4);
    const binary = atob(padded);
    const bytes = Uint8Array.from(binary, (c) => c.charCodeAt(0));
    parsed = JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    throw new Error("Invalid coverage pagination cursor.");
  }
  if (
    parsed.v !== 2 ||
    parsed.s !== expectedScopeHash ||
    typeof parsed.t !== "number" ||
    !Number.isFinite(parsed.t) ||
    typeof parsed.c !== "number" ||
    !Number.isFinite(parsed.c) ||
    typeof parsed.id !== "string" ||
    parsed.id.length === 0
  ) {
    throw new Error("Cursor does not match the current query scope and filters.");
  }
  return {
    searchedAtMs: parsed.t,
    creationTime: parsed.c,
    rowId: parsed.id,
  };
}
