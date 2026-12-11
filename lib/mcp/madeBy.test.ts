import { expect, test } from "vitest";
import { madeBySchema, normalizeMadeBy } from "./madeBy";

test("accepts stored and shorthand attribution and omits empty names", () => {
  expect(normalizeMadeBy(madeBySchema.parse("indexer"))).toEqual({ kind: "indexer" });
  expect(normalizeMadeBy(madeBySchema.parse({ kind: "person", name: "  Archive volunteer  " })))
    .toEqual({ kind: "person", name: "Archive volunteer" });
  expect(normalizeMadeBy(madeBySchema.parse({ kind: "indexer", name: " " }))).toEqual({ kind: "indexer" });
  expect(normalizeMadeBy()).toEqual({ kind: "other" });
  expect(madeBySchema.safeParse({ kind: "unknown" }).success).toBe(false);
});
