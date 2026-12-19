import { test, expect } from "vitest";
import { previewBatch, memoryLinks, confidenceReason } from "./decisionPreview";
import { readAttempt } from "../proPasses/claimGate";

test("preview covers exactly the next acceptance batch and follows its cursor", async () => {
  const seen: (string | null)[] = [];
  const result = await previewBatch("start", 2, async cursor => {
    seen.push(cursor);
    return { promotableProposedCount: 3, hasMore: true, nextCursor: "next" };
  });
  expect(seen).toEqual(["start","next"]);
  expect(result).toEqual({count:6,hasMore:true});
  expect(await previewBatch(null, 25, async () => ({promotableProposedCount:0,hasMore:false,nextCursor:null})))
    .toEqual({count:0,hasMore:false});
});

test("a memory thumbnail never requests a remote origin or a large original", () => {
  const photo = {_id:"m1",type:"photo",storageId:"local",sizeBytes:42};
  expect(memoryLinks(photo)).toEqual({memoryHref:"/api/media/m1/file",thumbnail:"/api/media/m1/file?rendition=tiny"});
  expect(memoryLinks({...photo,sizeBytes:9000000}).thumbnail).toBeUndefined();
  expect(memoryLinks({...photo,mediaState:"deleted"})).toEqual({});
  expect(memoryLinks({_id:"m2",type:"photo",url:"https://www.familysearch.org/memories/memory/123"}))
    .toEqual({memoryHref:"https://www.familysearch.org/memories/memory/123"});
  expect(memoryLinks({_id:"m4",type:"photo",familySearchUrl:"https://www.familysearch.org/memories/memory/456"}))
    .toEqual({memoryHref:"https://www.familysearch.org/memories/memory/456"});
  expect(memoryLinks({_id:"m3",type:"photo",url:"https://familysearch.org.example.com/test"})).toEqual({});
});

test("explain a low score or a missing assessment without inventing a score", () => {
  expect(confidenceReason({confidenceScore:4,confidenceBasis:"Blurry"})).toContain("4/10");
  expect(confidenceReason({confidenceScore:4,confidenceBasis:"Blurry"})).toContain("Blurry");
  expect(confidenceReason({})).toContain("No confidence score");
});

test("a reload can reuse the tab's last claim time without trusting invalid clocks", () => {
  expect(readAttempt("100", "a", 150)).toEqual({accountId:"a",at:100});
  for (const time of [null,"bad","300","-1"]) expect(readAttempt(time,"a",150)).toBeNull();
});
