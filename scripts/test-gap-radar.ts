import assert from "node:assert/strict";
import test from "node:test";
import { GAP_RADAR_MAX_BYTES } from "../lib/mcp/contract";
import { activeDeadEnd, GAP_FACETS, jsonUtf8Bytes, packGapRadar, unverifiedFacets } from "../lib/mcp/gapRadar";

const noisy = '🧬漢字é"\\\n\u0001'.repeat(1_000);

test("person radar stays under 2,048 UTF-8 bytes with multibyte and escaped data", () => {
  const person = {
    subject: { kind: "person" as const, id: "person-synthetic", name: noisy, living: false },
    proofLevel: "audited" as const, provenance: { actorKind: "ai" as const, model: noisy, clientName: noisy, recordedAt: 42 },
    facets: { ...unverifiedFacets(), birth: "contested" as const },
    gaps: ["census" as const], awaitingReview: [...GAP_FACETS], conflicts: ["birth" as const],
    spellingVariants: Array.from({ length: 20 }, () => ({ variant: noisy })),
    activeDeadEnds: Array.from({ length: 20 }, (_, i) => ({ researchLogId: `rl-${i}-${noisy}`, resultKind: "not_found" as const, retryAfter: "2030-01-01" })),
  };
  const packed = packGapRadar(person);
  assert.ok(jsonUtf8Bytes(packed) <= GAP_RADAR_MAX_BYTES);
  assert.equal(packed.truncated, true);
  assert.deepEqual(packed, packGapRadar(person));
  assert.ok("facets" in packed && "id" in packed.subject);
  assert.equal(packed.facets.birth, "contested");
  assert.equal(packed.subject.id, "person-synthetic");
  assert.ok("activeDeadEnds" in packed && packed.activeDeadEnds.length > 0);
  assert.ok("spellingVariants" in packed && packed.spellingVariants.length > 0);
  // Free-text note / searchedTarget / queryUsed never appear in packed output even if passed on input.
  const polluted = packGapRadar({
    ...person,
    spellingVariants: [{ variant: "Jarvey", note: "PRIVATE-LIVING-NOTE" } as never],
    activeDeadEnds: [{ researchLogId: "rl-1", resultKind: "not_found", searchedTarget: "PRIVATE-TARGET", queryUsed: "PRIVATE-QUERY" } as never],
  });
  const json = JSON.stringify(polluted);
  assert.ok(!json.includes("PRIVATE-LIVING-NOTE") && !json.includes("PRIVATE-TARGET") && !json.includes("PRIVATE-QUERY"));
});

test("vault radar sheds the lowest-ranked priorities first", () => {
  const data = packGapRadar({
    subject: { kind: "vault" },
    priorities: Array.from({ length: 30 }, (_, index) => ({
      id: String(index), name: noisy, proofLevel: null, gaps: [...GAP_FACETS], conflicts: [],
    })),
  });
  assert.ok("priorities" in data);
  assert.ok(jsonUtf8Bytes(data) <= GAP_RADAR_MAX_BYTES);
  assert.ok(data.truncated);
  assert.deepEqual(data.priorities.map(row => row.id), data.priorities.map((_, index) => String(index)));
});

test("dead-end reminders expire at retry time and keep open-ended searches", () => {
  const search = { resultKind: "paywalled" as const };
  const now = Date.parse("2025-05-15T12:00:00Z");
  assert.equal(activeDeadEnd(search, now), true);
  assert.equal(activeDeadEnd({ ...search, retryAfter: "2025-05-16" }, now), true);
  assert.equal(activeDeadEnd({ ...search, retryAfter: "2025-05-15T12:00:00Z" }, now), false);
  assert.equal(activeDeadEnd({ ...search, retryAfter: "broken" }, now), false);
});
