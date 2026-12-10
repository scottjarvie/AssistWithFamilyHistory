import { describe, expect, test } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import {
  isFamilySearchMemory,
  isFamilySearchSource,
  normalizeCaptureCoverage,
  redactCaptureCoverageNote,
  sameCaptureCoverage,
  summarizeCaptureCompleteness,
} from "@/lib/vault/captureCompleteness";
import { CaptureCompletenessBanner } from "@/components/vault/CaptureCompletenessBanner";

describe("capture completeness helpers and banner", () => {
  test("normalizes valid captureCoverage, redacts private notes, and rejects empty or out-of-range inputs", () => {
    const normalized = normalizeCaptureCoverage(
      { expectedSources: 24, capturedSources: 24, expectedMemories: 16, capturedMemories: 15, deferredMediaCount: 4, knownGapCount: 1, note: "  1 private memory  " },
      1_700_000_000_000,
    );
    expect(normalized).toEqual({
      expectedSources: 24,
      capturedSources: 24,
      expectedMemories: 16,
      capturedMemories: 15,
      deferredMediaCount: 4,
      knownGapCount: 1,
      note: "1 private memory",
      checkedAt: 1_700_000_000_000,
    });
    expect(sameCaptureCoverage(normalized, { ...normalized, checkedAt: 1_800_000_000_000 })).toBe(true);
    expect(sameCaptureCoverage(normalized, { ...normalized, knownGapCount: 0 })).toBe(false);
    expect(redactCaptureCoverageNote(normalized)).toEqual({
      expectedSources: 24,
      capturedSources: 24,
      expectedMemories: 16,
      capturedMemories: 15,
      deferredMediaCount: 4,
      knownGapCount: 1,
      checkedAt: 1_700_000_000_000,
    });
    expect(redactCaptureCoverageNote({ note: "Note only", checkedAt: 123 })).toBeUndefined();

    expect(() => normalizeCaptureCoverage({})).toThrow(/at least one/i);
    expect(() => normalizeCaptureCoverage({ note: "   " })).toThrow(/at least one/i);
    expect(() => normalizeCaptureCoverage({ expectedSources: -1 })).toThrow(/integer/i);
    expect(() => normalizeCaptureCoverage({ expectedMemories: 1.5 })).toThrow(/integer/i);
    expect(() => normalizeCaptureCoverage({ expectedSources: 50_001 })).toThrow(/50000/);
    expect(() => normalizeCaptureCoverage({ note: "x".repeat(301) })).toThrow(/300/);
  });

  test("identifies FamilySearch sources and memories strictly and never marks unrelated archive rows Capture complete", () => {
    expect(isFamilySearchSource({ fsId: "RECORD:1" })).toBe(true);
    expect(isFamilySearchSource({ url: "https://www.familysearch.org/ark:/61903/1:1:ABCD" })).toBe(true);
    expect(isFamilySearchSource({ importKey: "fs-source:KWH1-1K7:s1" })).toBe(true);
    expect(isFamilySearchSource({ url: "https://www.findagrave.com/memorial/123", importKey: "fg-1" })).toBe(false);

    expect(isFamilySearchMemory({ familySearchUrl: "https://www.familysearch.org/memories/memory/1" })).toBe(true);
    expect(isFamilySearchMemory({ importKey: "fs-memory:123" })).toBe(true);
    expect(isFamilySearchMemory({ url: "https://www.familysearch.org/ark:/61903/1:1:1", sourceId: "src1" })).toBe(false);
    expect(isFamilySearchMemory({ url: "https://example.org/scan.jpg" })).toBe(false);

    // Unrelated archive citation + evidence scan with expectedSources=1, expectedMemories=1 must stay partial (0/1).
    const unrelatedOnly = summarizeCaptureCompleteness({
      importedSources: 0,
      importedMemories: 0,
      coverage: { expectedSources: 1, expectedMemories: 1 },
    });
    expect(unrelatedOnly.status).toBe("partial");
    expect(unrelatedOnly.segments).toEqual(["FS sources 0/1", "FS memories 0/1"]);

    // Explicit capturedSources/capturedMemories are clamped by active FamilySearch-attributed records (never restored by unrelated archive records).
    const archivedFsWithUnrelated = summarizeCaptureCompleteness({
      importedSources: 0,
      importedMemories: 0,
      coverage: { expectedSources: 1, capturedSources: 1, expectedMemories: 1, capturedMemories: 1 },
    });
    expect(archivedFsWithUnrelated.status).toBe("partial");
    expect(archivedFsWithUnrelated.segments).toEqual(["FS sources 0/1", "FS memories 0/1"]);
    expect(isFamilySearchSource({ url: "https://evil-familysearch.org/ark:/61903/1:1:1" })).toBe(false);
  });

  test("summarizes complete vs partial capture states truthfully without hiding known gaps or deferred uploads", () => {
    expect(summarizeCaptureCompleteness({ importedSources: 5, importedMemories: 2 }).status).toBe("untracked");

    const complete = summarizeCaptureCompleteness({
      importedSources: 30,
      importedMemories: 16,
      coverage: { expectedSources: 30, expectedMemories: 16, deferredMediaCount: 0, knownGapCount: 0 },
      sourceAvailabilities: ["attached", "external_only"],
    });
    expect(complete.status).toBe("complete");
    expect(complete.segments).toEqual(["FS sources 30/30", "FS memories 16/16", "1 external-only original"]);

    const withGap = summarizeCaptureCompleteness({
      importedSources: 30,
      importedMemories: 15,
      coverage: { expectedSources: 30, expectedMemories: 16, deferredMediaCount: 4, knownGapCount: 1, note: "1 private FS memory not visible" },
      sourceAvailabilities: ["attached", "pending_upload", "external_only"],
    });
    expect(withGap.status).toBe("partial");
    expect(withGap.segments).toEqual([
      "FS sources 30/30",
      "FS memories 15/16",
      "1 known gap",
      "4 deferred uploads",
      "1 external-only original",
    ]);

    const pendingSourceOnly = summarizeCaptureCompleteness({
      importedSources: 10,
      importedMemories: 5,
      coverage: { expectedSources: 10, expectedMemories: 5 },
      sourceAvailabilities: ["pending_upload"],
    });
    expect(pendingSourceOnly.status).toBe("partial");
    expect(pendingSourceOnly.segments).toContain("1 source upload pending");
  });

  test("renders CaptureCompletenessBanner cleanly when tracked and renders null when untracked", () => {
    expect(renderToStaticMarkup(CaptureCompletenessBanner({ importedSources: 3, importedMemories: 0 }))).toBe("");

    const html = renderToStaticMarkup(
      CaptureCompletenessBanner({
        importedSources: 18,
        importedMemories: 15,
        coverage: { expectedSources: 18, expectedMemories: 16, knownGapCount: 1, note: "1 private memory on FamilySearch" },
        sourceAvailabilities: ["external_only", "attached"],
      }),
    );
    expect(html).toContain("Capture partial");
    expect(html).toContain("FS sources 18/18");
    expect(html).toContain("FS memories 15/16");
    expect(html).toContain("1 known gap");
    expect(html).toContain("1 external-only original");
    expect(html).toContain("1 private memory on FamilySearch");
  });
});
