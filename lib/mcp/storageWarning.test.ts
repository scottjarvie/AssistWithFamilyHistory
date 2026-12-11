import { expect, test } from "vitest";
import { ADMIN_UNBOUNDED_BYTES } from "../../convex/lib/usageLimits/proGates";
import { compactStorage, storageWarningFor } from "./storageWarning";

test("an unbounded vault gets an advisory without a synthetic percentage", () => {
  const usedBytes = 501 * 1024 * 1024;
  const storage = { ready: true, plan: "admin", line: "", usedBytes, capBytes: ADMIN_UNBOUNDED_BYTES,
    remainingBytes: ADMIN_UNBOUNDED_BYTES - usedBytes };
  expect(compactStorage(storage)).toMatchObject({ percentUsed: null, remainingBytes: null });
  expect(storageWarningFor(storage)).toMatchObject({ level: "advisory", percentUsed: null, limitBytes: null, usedBytes });
});
