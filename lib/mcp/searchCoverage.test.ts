import { describe, expect, test } from "vitest";
import {
  cleanSearchUrl,
  computeCoverageCursorScopeHash,
  computeSearchFingerprint,
  decodeCoverageCursor,
  DEFAULT_MUTABLE_REFRESH_MS,
  encodeCoverageCursor,
  evaluateSearchReuse,
  parseSearchedAtWithOffset,
  redactPrivateThirdParties,
  sanitizeSearchQuery,
  validateAndNormalizeSearchResult,
  type SearchSpecification,
} from "./searchCoverage";

const BASE_SPEC: SearchSpecification = {
  subject: { kind: "person", personId: "person_1" },
  question: "Find 1880-1885 parish baptism entry",
  site: "FamilySearch",
  collectionId: "FS-PARISH-1880",
  url: "https://www.FamilySearch.org/search/record/results?q.surname=Jarvie&utm_source=email&fbclid=abc123",
  query: '"Jarvie" AND bapt*',
  eventYears: { from: 1880, to: 1885 },
  searchMethod: "index_query",
  indexVersion: "2026.1",
};

describe("cleanSearchUrl", () => {
  test("strips tracking parameters and normalizes host, port, and query order", () => {
    const a = cleanSearchUrl("https://WWW.FamilySearch.org:443/search/records/?b=2&utm_medium=social&a=1&gclid=xyz#section");
    const b = cleanSearchUrl("https://www.familysearch.org/search/records?a=1&b=2&ref=nav");
    expect(a).toBe("https://www.familysearch.org/search/records?a=1&b=2");
    expect(a).toBe(b);
  });

  test("rejects embedded credentials, signed URLs, cookies, and non-http protocols", () => {
    expect(() => cleanSearchUrl("https://user:pass@archive.org/book")).toThrow(/credentials/i);
    expect(() => cleanSearchUrl("https://s3.amazonaws.com/bucket/img.jpg?X-Amz-Signature=deadbeef")).toThrow(/signed or credential/i);
    expect(() => cleanSearchUrl("https://example.org/search?access_token=secret123")).toThrow(/signed or credential/i);
    expect(() => cleanSearchUrl("https://example.org/search?cookie=sid%3D1")).toThrow(/signed or credential/i);
    expect(() => cleanSearchUrl("https://example.org/search#id_token=jwt")).toThrow(/signed or credential/i);
    expect(() => cleanSearchUrl("javascript:alert(1)")).toThrow(/http or https/i);
  });
});

describe("sanitizeSearchQuery", () => {
  test("preserves quotes, wildcards, and accent-sensitive spellings", () => {
    expect(sanitizeSearchQuery('  "Müller" OR Jarv* ?e  ')).toBe('"Müller" OR Jarv* ?e');
    expect(sanitizeSearchQuery("Müller")).not.toBe(sanitizeSearchQuery("Muller"));
  });

  test("rejects cookie and authorization headers in query text", () => {
    expect(() => sanitizeSearchQuery("Authorization: Bearer eyJhbGciOi")).toThrow(/cookies|authorization/i);
    expect(() => sanitizeSearchQuery("Cookie: session=abc123")).toThrow(/cookies|authorization/i);
  });
});

describe("computeSearchFingerprint", () => {
  test("is deterministic across tracking params and filter key order", async () => {
    const fp1 = await computeSearchFingerprint({
      ...BASE_SPEC,
      filters: { county: "Lanarkshire", parish: "Glasgow" },
    });
    const fp2 = await computeSearchFingerprint({
      ...BASE_SPEC,
      url: "https://www.familysearch.org/search/record/results?q.surname=Jarvie&utm_campaign=fall",
      filters: { parish: "Glasgow", county: "Lanarkshire" },
    });
    expect(fp1.fingerprint).toBe(fp2.fingerprint);
    expect(fp1.fingerprint).toMatch(/^v1_[0-9a-f]{64}$/);
  });

  test("produces distinct fingerprints for spelling variants, wider year ranges, accent differences, and newer index versions", async () => {
    const base = await computeSearchFingerprint(BASE_SPEC);
    const variantSpelling = await computeSearchFingerprint({ ...BASE_SPEC, query: '"Jarvey" AND bapt*' });
    const widerYears = await computeSearchFingerprint({ ...BASE_SPEC, eventYears: { from: 1875, to: 1890 } });
    const newerIndex = await computeSearchFingerprint({ ...BASE_SPEC, indexVersion: "2026.2" });
    const accented = await computeSearchFingerprint({ ...BASE_SPEC, query: '"Järvie" AND bapt*' });

    expect(variantSpelling.fingerprint).not.toBe(base.fingerprint);
    expect(widerYears.fingerprint).not.toBe(base.fingerprint);
    expect(newerIndex.fingerprint).not.toBe(base.fingerprint);
    expect(accented.fingerprint).not.toBe(base.fingerprint);
  });

  test("infers fixed_edition stability for published books without mutable indexVersion", async () => {
    const book = await computeSearchFingerprint({
      subject: { kind: "person", personId: "person_1" },
      question: "Check printed parish transcript",
      site: "Internet Archive",
      title: "Registers of Glasgow",
      edition: "1st ed.",
      publicationYear: 1904,
      shelfmark: "CS477.G5",
      searchMethod: "book_scan",
    });
    expect(book.sourceStability).toBe("fixed_edition");
  });
});

describe("evaluateSearchReuse", () => {
  const now = Date.parse("2026-12-15T12:00:00Z");

  test("reuses complete fresh mutable index search, expires after 90 days, and allows deliberate repeat", () => {
    const fresh = evaluateSearchReuse({
      now,
      latest: {
        attemptId: "att_1",
        outcome: "not_found",
        completeness: "complete",
        searchedAt: "2026-12-01T12:00:00Z",
        searchedAtMs: now - 14 * 86_400_000,
        sourceStability: "mutable_index",
        coverageConfidence: 9,
      },
    });
    expect(fresh.decision).toBe("reuse");
    expect(fresh.countedAsCoverage).toBe(true);

    const deliberate = evaluateSearchReuse({
      now,
      repeatReason: "New conflicting birth date from census",
      latest: {
        attemptId: "att_1",
        outcome: "not_found",
        completeness: "complete",
        searchedAt: "2026-12-01T12:00:00Z",
        searchedAtMs: now - 14 * 86_400_000,
        sourceStability: "mutable_index",
        coverageConfidence: 9,
      },
    });
    expect(deliberate.decision).toBe("proceed");

    const stale = evaluateSearchReuse({
      now,
      latest: {
        attemptId: "att_1",
        outcome: "not_found",
        completeness: "complete",
        searchedAt: "2026-08-01T12:00:00Z",
        searchedAtMs: now - DEFAULT_MUTABLE_REFRESH_MS - 1_000,
        sourceStability: "mutable_index",
        coverageConfidence: 9,
      },
    });
    expect(stale.decision).toBe("proceed");
    if (stale.decision === "proceed") {
      expect(stale.staleReason).toBe("mutable_index_refresh_window_elapsed");
    }
  });

  test("does not expire fixed book editions merely with time", () => {
    const oldBook = evaluateSearchReuse({
      now,
      latest: {
        attemptId: "att_book",
        outcome: "not_found",
        completeness: "complete",
        searchedAt: "2025-01-01T12:00:00Z",
        searchedAtMs: now - 500 * 86_400_000,
        sourceStability: "fixed_edition",
        coverageConfidence: 10,
      },
    });
    expect(oldBook.decision).toBe("reuse");
    expect(oldBook.countedAsCoverage).toBe(true);
  });

  test("resumes partial scans at nextPage instead of skipping", () => {
    const partial = evaluateSearchReuse({
      now,
      latest: {
        attemptId: "att_partial",
        outcome: "partial",
        completeness: "partial",
        searchedAt: "2026-12-14T12:00:00Z",
        searchedAtMs: now - 86_400_000,
        sourceStability: "fixed_edition",
        coverageConfidence: 4,
        inspectedEnd: 40,
        nextPage: 41,
      },
    });
    expect(partial.decision).toBe("proceed");
    expect(partial.countedAsCoverage).toBe(false);
    if (partial.decision === "proceed") {
      expect(partial.resumeFromPage).toBe(41);
    }
  });

  test("never counts paywalled, unavailable, or error attempts as coverage", () => {
    for (const outcome of ["paywalled", "unavailable", "error"] as const) {
      const blocked = evaluateSearchReuse({
        now,
        latest: {
          attemptId: `att_${outcome}`,
          outcome,
          completeness: "unknown",
          searchedAt: "2026-12-15T11:00:00Z",
          searchedAtMs: now - 3_600_000,
          sourceStability: "mutable_index",
          coverageConfidence: 1,
          retryAfter: "2026-12-16T12:00:00Z",
          retryReason: "Requires subscription or temporary outage",
        },
      });
      expect(blocked.decision).toBe("retry_after");
      expect(blocked.countedAsCoverage).toBe(false);
    }
  });

  test("handles active lease as busy and recovers expired lease as incomplete", () => {
    const busy = evaluateSearchReuse({
      now,
      lease: { status: "active", leaseExpiresAt: now + 60_000 },
    });
    expect(busy.decision).toBe("busy");

    const expired = evaluateSearchReuse({
      now,
      lease: { status: "active", leaseExpiresAt: now - 1_000 },
    });
    expect(expired.decision).toBe("proceed");
    if (expired.decision === "proceed") {
      expect(expired.recoveredExpiredLease).toBe(true);
    }
  });
});

describe("date offset, redaction, and scope-bound cursors", () => {
  test("requires explicit timezone offset on searchedAt", () => {
    const parsed = parseSearchedAtWithOffset("2026-12-15T12:00:00-07:00");
    expect(parsed.timezoneOffset).toBe("-07:00");
    expect(() => parseSearchedAtWithOffset("2026-12-15T12:00:00")).toThrow(/timezone offset/i);
  });

  test("redacts private third-party names", () => {
    expect(redactPrivateThirdParties("Mentioned Jane Living in margin", ["Jane Living"])).toBe(
      "Mentioned [REDACTED_PRIVATE_PERSON] in margin",
    );
  });

  test("enforces exact 90-day refresh boundary for mutable indexes", () => {
    const now = Date.parse("2026-12-15T12:00:00Z");
    const justInside90Days = evaluateSearchReuse({
      now,
      latest: {
        attemptId: "att_edge",
        outcome: "not_found",
        completeness: "complete",
        searchedAt: new Date(now - (DEFAULT_MUTABLE_REFRESH_MS - 1)).toISOString(),
        searchedAtMs: now - (DEFAULT_MUTABLE_REFRESH_MS - 1),
        sourceStability: "mutable_index",
        coverageConfidence: 9,
      },
    });
    expect(justInside90Days.decision).toBe("reuse");

    const exact90Days = evaluateSearchReuse({
      now,
      latest: {
        attemptId: "att_edge",
        outcome: "not_found",
        completeness: "complete",
        searchedAt: new Date(now - DEFAULT_MUTABLE_REFRESH_MS).toISOString(),
        searchedAtMs: now - DEFAULT_MUTABLE_REFRESH_MS,
        sourceStability: "mutable_index",
        coverageConfidence: 9,
      },
    });
    expect(exact90Days.decision).toBe("proceed");
    if (exact90Days.decision === "proceed") {
      expect(exact90Days.staleReason).toBe("mutable_index_refresh_window_elapsed");
    }
  });

  test("binds keyset pagination cursors to query scope and filters", async () => {
    const hashA = await computeCoverageCursorScopeHash({ owner: "u1", personId: "p1", site: "familysearch" });
    const hashB = await computeCoverageCursorScopeHash({ owner: "u1", personId: "p1", site: "ancestry" });
    const pos = { searchedAtMs: 1_765_800_000_000, creationTime: 1_765_800_001_000, rowId: "row_123" };
    const cursor = encodeCoverageCursor(hashA, pos);
    expect(decodeCoverageCursor(cursor, hashA)).toEqual(pos);
    expect(() => decodeCoverageCursor(cursor, hashB)).toThrow(/scope and filters/i);
  });

  test("validates completeness, inspected ranges, nextPage, and uncovered line members", () => {
    // Incomplete scan (images 1-40 of 120 with nextPage 41) on not_found normalizes to partial
    expect(
      validateAndNormalizeSearchResult({
        outcome: "not_found",
        range: { kind: "images", start: 1, end: 120, total: 120 },
        inspectedStart: 1,
        inspectedEnd: 40,
        nextPage: 41,
        coverageConfidence: 4,
      }),
    ).toEqual({ completeness: "partial", nextPage: 41, effectiveInspectedEnd: 40 });

    // Explicitly claiming complete on an incomplete scan is rejected
    expect(() =>
      validateAndNormalizeSearchResult({
        outcome: "not_found",
        completeness: "complete",
        range: { kind: "images", start: 1, end: 120, total: 120 },
        inspectedStart: 1,
        inspectedEnd: 40,
        nextPage: 41,
        coverageConfidence: 4,
      }),
    ).toThrow(/cannot mark completeness "complete"/i);

    // Explicitly claiming complete when line members were left uncovered is rejected
    expect(() =>
      validateAndNormalizeSearchResult({
        outcome: "not_found",
        completeness: "complete",
        coverageConfidence: 5,
        hasUncoveredLineMembers: true,
      }),
    ).toThrow(/cannot mark completeness "complete"/i);

    // Invalid bounds rejected
    expect(() =>
      validateAndNormalizeSearchResult({
        outcome: "partial",
        range: { kind: "images", start: 1, end: 120, total: 120 },
        inspectedStart: 1,
        inspectedEnd: 40,
        nextPage: 40,
        coverageConfidence: 4,
      }),
    ).toThrow(/nextPage.*greater than inspectedEnd/i);

    expect(() =>
      validateAndNormalizeSearchResult({
        outcome: "not_found",
        range: { kind: "images", start: 1, end: 120, total: 120 },
        inspectedEnd: 125,
        coverageConfidence: 8,
      }),
    ).toThrow(/cannot exceed range/i);

    // Resumed scan (41-120 after prior 1-40) can be marked complete cleanly
    expect(
      validateAndNormalizeSearchResult({
        outcome: "not_found",
        completeness: "complete",
        range: { kind: "images", start: 1, end: 120, total: 120 },
        inspectedStart: 41,
        inspectedEnd: 120,
        inspectedCount: 80,
        coverageConfidence: 9,
        priorInspectedEnd: 40,
        priorNextPage: 41,
      }),
    ).toEqual({ completeness: "complete", effectiveInspectedEnd: 120 });

    // Resumed scan that skipped 41-50 (starts at 51 after prior 40) cannot be marked complete
    expect(() =>
      validateAndNormalizeSearchResult({
        outcome: "not_found",
        completeness: "complete",
        range: { kind: "images", start: 1, end: 120, total: 120 },
        inspectedStart: 51,
        inspectedEnd: 120,
        coverageConfidence: 6,
        priorInspectedEnd: 40,
        priorNextPage: 41,
      }),
    ).toThrow(/cannot mark completeness "complete"/i);

    // Missing range.start defaults to 1 when end or total is given ({total:120} and {end:120}),
    // and a detected start gap ALWAYS overrides a caller-supplied nextPage (e.g., 11-40 with nextPage: 41).
    for (const r of [
      { kind: "images" as const, total: 120 },
      { kind: "images" as const, end: 120 },
      { kind: "images" as const, start: 1, end: 120, total: 120 },
    ]) {
      for (const suppliedNextPage of [undefined, 41]) {
        // 11-40 leaves 1-10 unexamined -> partial, nextPage: 1, no contiguous frontier
        const first = validateAndNormalizeSearchResult({
          outcome: "not_found",
          range: r,
          inspectedStart: 11,
          inspectedEnd: 40,
          inspectedCount: 30,
          ...(suppliedNextPage !== undefined ? { nextPage: suppliedNextPage } : {}),
          coverageConfidence: 3,
        });
        expect(first).toEqual({ completeness: "partial", nextPage: 1 });

        // 41-120 after 11-40 with complete MUST be rejected
        expect(() =>
          validateAndNormalizeSearchResult({
            outcome: "not_found",
            completeness: "complete",
            range: r,
            inspectedStart: 41,
            inspectedEnd: 120,
            inspectedCount: 80,
            coverageConfidence: 6,
            priorInspectedEnd: first.effectiveInspectedEnd,
            priorNextPage: first.nextPage,
          }),
        ).toThrow(/cannot mark completeness "complete"/i);

        // 41-120 after 11-40 with completeness omitted normalizes to partial, nextPage: 1
        expect(
          validateAndNormalizeSearchResult({
            outcome: "not_found",
            range: r,
            inspectedStart: 41,
            inspectedEnd: 120,
            inspectedCount: 80,
            coverageConfidence: 6,
            priorInspectedEnd: first.effectiveInspectedEnd,
            priorNextPage: first.nextPage,
          }),
        ).toEqual({ completeness: "partial", nextPage: 1 });
      }

      // Caller cannot skip pages by passing nextPage: 80 after inspecting 1-40
      expect(
        validateAndNormalizeSearchResult({
          outcome: "not_found",
          range: r,
          inspectedStart: 1,
          inspectedEnd: 40,
          inspectedCount: 40,
          nextPage: 80,
          coverageConfidence: 4,
        }),
      ).toEqual({ completeness: "partial", nextPage: 41, effectiveInspectedEnd: 40 });

      // Normal 1-40 -> 41-120 still completes cleanly
      const normalFirst = validateAndNormalizeSearchResult({
        outcome: "not_found",
        range: r,
        inspectedStart: 1,
        inspectedEnd: 40,
        inspectedCount: 40,
        nextPage: 41,
        coverageConfidence: 4,
      });
      expect(normalFirst).toEqual({ completeness: "partial", nextPage: 41, effectiveInspectedEnd: 40 });
      expect(
        validateAndNormalizeSearchResult({
          outcome: "not_found",
          completeness: "complete",
          range: r,
          inspectedStart: 41,
          inspectedEnd: 120,
          inspectedCount: 80,
          coverageConfidence: 9,
          priorInspectedEnd: normalFirst.effectiveInspectedEnd,
          priorNextPage: normalFirst.nextPage,
        }),
      ).toEqual({ completeness: "complete", effectiveInspectedEnd: 120 });
    }

    // evaluateSearchReuse never suggests resuming past rangeEnd/rangeTotal
    const boundedResume = evaluateSearchReuse({
      now: Date.parse("2026-12-15T12:00:00Z"),
      latest: {
        attemptId: "att_end",
        outcome: "partial",
        completeness: "partial",
        searchedAt: "2026-12-15T11:00:00Z",
        searchedAtMs: Date.parse("2026-12-15T11:00:00Z"),
        sourceStability: "fixed_edition",
        coverageConfidence: 8,
        inspectedEnd: 120,
        rangeEnd: 120,
        rangeTotal: 120,
      },
    });
    expect(boundedResume.decision).toBe("proceed");
    if (boundedResume.decision === "proceed") {
      expect(boundedResume.resumeFromPage).toBeUndefined();
    }
  });
});
