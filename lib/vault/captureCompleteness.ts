export const SOURCE_ORIGINAL_AVAILABILITIES = [
  "attached",
  "pending_upload",
  "external_only",
  "unavailable",
] as const;

export type SourceOriginalAvailability = typeof SOURCE_ORIGINAL_AVAILABILITIES[number];

export const SOURCE_ORIGINAL_AVAILABILITY_LABELS: Record<SourceOriginalAvailability, string> = {
  attached: "Original attached",
  pending_upload: "Upload pending",
  external_only: "External original only",
  unavailable: "Original unavailable",
};

export const CAPTURE_COVERAGE_MAX_COUNT = 50_000;
export const CAPTURE_COVERAGE_MAX_NOTE = 300;

export type CaptureCoverage = {
  expectedSources?: number;
  capturedSources?: number;
  expectedMemories?: number;
  capturedMemories?: number;
  deferredMediaCount?: number;
  knownGapCount?: number;
  note?: string;
  checkedAt?: number;
};

export type CaptureCompletenessSummary = {
  status: "complete" | "partial" | "untracked";
  sources: { imported: number; expected?: number };
  memories: { imported: number; expected?: number };
  deferredMediaCount: number;
  knownGapCount: number;
  externalOnlySources: number;
  pendingUploadSources: number;
  unavailableSources: number;
  segments: string[];
  note?: string;
  checkedAt?: number;
};

const COUNT_KEYS = [
  "expectedSources",
  "capturedSources",
  "expectedMemories",
  "capturedMemories",
  "deferredMediaCount",
  "knownGapCount",
] as const;

export function isFamilySearchHost(rawUrl?: string): boolean {
  if (!rawUrl) return false;
  try {
    const host = new URL(rawUrl).hostname.toLowerCase();
    return host === "familysearch.org" || host.endsWith(".familysearch.org");
  } catch {
    return false;
  }
}

export function isFamilySearchSource(source: {
  fsId?: string;
  url?: string;
  importKey?: string;
}): boolean {
  return Boolean(
    source.fsId?.trim() ||
    isFamilySearchHost(source.url) ||
    source.importKey?.startsWith("fs-source:"),
  );
}

export function isFamilySearchMemory(item: {
  familySearchUrl?: string;
  url?: string;
  importKey?: string;
  sourceId?: string;
}): boolean {
  return Boolean(
    isFamilySearchHost(item.familySearchUrl) ||
    (item.sourceId === undefined && isFamilySearchHost(item.url)) ||
    item.importKey?.startsWith("fs-memory:"),
  );
}

export function redactCaptureCoverageNote(
  coverage: CaptureCoverage | undefined,
): CaptureCoverage | undefined {
  if (!coverage) return undefined;
  const out: CaptureCoverage = {};
  for (const key of COUNT_KEYS) {
    if (coverage[key] !== undefined) out[key] = coverage[key];
  }
  if (coverage.checkedAt !== undefined && Object.keys(out).length > 0) {
    out.checkedAt = coverage.checkedAt;
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

export function normalizeCaptureCoverage(
  input: CaptureCoverage | null | undefined,
  now?: number,
): CaptureCoverage | undefined {
  if (input === undefined || input === null) return undefined;
  const out: CaptureCoverage = {};
  for (const key of COUNT_KEYS) {
    const value = input[key];
    if (value === undefined) continue;
    if (typeof value !== "number" || !Number.isInteger(value) || value < 0 || value > CAPTURE_COVERAGE_MAX_COUNT) {
      throw new Error(`captureCoverage.${key} must be an integer between 0 and ${CAPTURE_COVERAGE_MAX_COUNT}.`);
    }
    out[key] = value;
  }
  if (input.note !== undefined) {
    if (typeof input.note !== "string") {
      throw new Error("captureCoverage.note must be text.");
    }
    const trimmed = input.note.replace(/\r\n/g, "\n").trim();
    if (trimmed.length > CAPTURE_COVERAGE_MAX_NOTE) {
      throw new Error(`captureCoverage.note must be ${CAPTURE_COVERAGE_MAX_NOTE} characters or fewer.`);
    }
    if (trimmed.length > 0) out.note = trimmed;
  }
  const hasPayload = COUNT_KEYS.some((key) => out[key] !== undefined) || out.note !== undefined;
  if (!hasPayload) {
    throw new Error("captureCoverage must include at least one expected/captured/gap/deferred count or a non-blank note.");
  }
  if (input.checkedAt !== undefined) {
    if (typeof input.checkedAt !== "number" || !Number.isFinite(input.checkedAt) || input.checkedAt <= 0) {
      throw new Error("captureCoverage.checkedAt must be a positive timestamp.");
    }
    out.checkedAt = Math.trunc(input.checkedAt);
  } else if (now !== undefined) {
    out.checkedAt = now;
  }
  return out;
}

export function sameCaptureCoverage(
  a: CaptureCoverage | undefined,
  b: CaptureCoverage | undefined,
): boolean {
  if (!a && !b) return true;
  if (!a || !b) return false;
  return (
    a.expectedSources === b.expectedSources &&
    a.capturedSources === b.capturedSources &&
    a.expectedMemories === b.expectedMemories &&
    a.capturedMemories === b.capturedMemories &&
    a.deferredMediaCount === b.deferredMediaCount &&
    a.knownGapCount === b.knownGapCount &&
    (a.note ?? undefined) === (b.note ?? undefined)
  );
}

const plural = (count: number, one: string, many: string) =>
  `${count} ${count === 1 ? one : many}`;

export function summarizeCaptureCompleteness(args: {
  importedSources: number;
  importedMemories: number;
  totalVaultSources?: number;
  totalVaultMemories?: number;
  coverage?: CaptureCoverage;
  sourceAvailabilities?: readonly (SourceOriginalAvailability | undefined)[];
}): CaptureCompletenessSummary {
  const { importedSources, importedMemories, coverage } = args;
  const maxSources = args.totalVaultSources ?? importedSources;
  const maxMemories = args.totalVaultMemories ?? importedMemories;
  const effectiveSources =
    coverage?.capturedSources !== undefined
      ? Math.min(coverage.capturedSources, maxSources)
      : importedSources;
  const effectiveMemories =
    coverage?.capturedMemories !== undefined
      ? Math.min(coverage.capturedMemories, maxMemories)
      : importedMemories;

  let externalOnlySources = 0;
  let pendingUploadSources = 0;
  let unavailableSources = 0;
  for (const state of args.sourceAvailabilities ?? []) {
    if (state === "external_only") externalOnlySources += 1;
    else if (state === "pending_upload") pendingUploadSources += 1;
    else if (state === "unavailable") unavailableSources += 1;
  }
  const deferredMediaCount = coverage?.deferredMediaCount ?? 0;
  const knownGapCount = coverage?.knownGapCount ?? 0;
  const hasExpectedTotals =
    coverage?.expectedSources !== undefined || coverage?.expectedMemories !== undefined;
  const hasAnySignal =
    Boolean(coverage) ||
    externalOnlySources > 0 ||
    pendingUploadSources > 0 ||
    unavailableSources > 0;

  const segments: string[] = [];
  if (coverage?.expectedSources !== undefined) {
    segments.push(`FS sources ${effectiveSources}/${coverage.expectedSources}`);
  }
  if (coverage?.expectedMemories !== undefined) {
    segments.push(`FS memories ${effectiveMemories}/${coverage.expectedMemories}`);
  }
  if (knownGapCount > 0) {
    segments.push(plural(knownGapCount, "known gap", "known gaps"));
  }
  if (deferredMediaCount > 0) {
    segments.push(plural(deferredMediaCount, "deferred upload", "deferred uploads"));
  } else if (pendingUploadSources > 0) {
    segments.push(plural(pendingUploadSources, "source upload pending", "source uploads pending"));
  }
  if (externalOnlySources > 0) {
    segments.push(plural(externalOnlySources, "external-only original", "external-only originals"));
  }
  if (unavailableSources > 0) {
    segments.push(plural(unavailableSources, "unavailable original", "unavailable originals"));
  }

  let status: CaptureCompletenessSummary["status"] = "untracked";
  if (hasAnySignal) {
    const sourcesComplete =
      coverage?.expectedSources === undefined || effectiveSources >= coverage.expectedSources;
    const memoriesComplete =
      coverage?.expectedMemories === undefined || effectiveMemories >= coverage.expectedMemories;
    status =
      hasExpectedTotals &&
      sourcesComplete &&
      memoriesComplete &&
      knownGapCount === 0 &&
      deferredMediaCount === 0 &&
      pendingUploadSources === 0
        ? "complete"
        : "partial";
  }

  return {
    status,
    sources: {
      imported: effectiveSources,
      ...(coverage?.expectedSources !== undefined ? { expected: coverage.expectedSources } : {}),
    },
    memories: {
      imported: effectiveMemories,
      ...(coverage?.expectedMemories !== undefined ? { expected: coverage.expectedMemories } : {}),
    },
    deferredMediaCount,
    knownGapCount,
    externalOnlySources,
    pendingUploadSources,
    unavailableSources,
    segments,
    ...(coverage?.note ? { note: coverage.note } : {}),
    ...(coverage?.checkedAt !== undefined ? { checkedAt: coverage.checkedAt } : {}),
  };
}
