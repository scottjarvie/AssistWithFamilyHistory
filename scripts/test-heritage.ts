import { test } from "node:test";
import assert from "node:assert/strict";
import { captureDrop, captureUrl, retainCapture } from "../lib/queue/captureControls";
import {
  clockTime,
  galleryIndex,
  pdfSource,
  playable,
  seekTime,
  speeds,
  swipeStep,
} from "../lib/media/viewerControls";
import { inferUploadMimeType } from "../lib/media/browserUploadClient";
import { periodStart } from "../lib/activity/periods";
import { collectionFilterHref } from "../components/collections/filterHref";

const base = { _id: "photo/a", type: "photo", title: "Family album", url: "https://example.org/original" };
test("lightbox only embeds held media and uses the clean viewing copy", () => {
  assert.equal(playable(base), null);
  const item = playable({
    ...base,
    b2Renditions: { medium: { contentType: "image/webp", sizeBytes: 1402, metadataClean: true } },
  });
  assert.equal(item?.kind, "image");
  assert.equal(item?.viewUrl, "/api/media/photo%2Fa/file?rendition=medium");
  assert.equal(item?.isMetadataCleanDisplay, true);
  assert.equal(item?.downloadUrl, "/api/media/photo%2Fa/file?rendition=medium&download=1");
});
test("swipes respect vertical scrolling and wrap both gallery ends", () => {
  assert.equal(swipeStep(60, 100), 0);
  assert.equal(swipeStep(12, 2), 0);
  assert.equal(galleryIndex(0, swipeStep(75, 1), 3), 2);
  assert.equal(galleryIndex(2, swipeStep(-90, 1), 3), 0);
});
test("PDF reader rejects HTML, redirects to sign-in pages and non-success responses", async () => {
  const item = playable({ ...base, storageId: "held", mimeType: "application/pdf" });
  assert.equal(item?.kind, "pdf");
  assert.equal(item?.downloadUrl, "/api/media/photo%2Fa/file?rendition=original&download=1");
  const headers = { "Content-Type": "application/pdf" };
  await assert.rejects(pdfSource(new Response("sign in", { headers: { "Content-Type": "text/html" } })));
  await assert.rejects(pdfSource(new Response("", { status: 404, headers })));
  assert.equal((await pdfSource(new Response("%PDF", { headers }))).type, "application/pdf");
});
test("oral history supports byte ranges, finite seeks, long timestamps and all five speeds", () => {
  const item = playable({ ...base, storageId: "held", mimeType: "audio/mpeg" });
  assert.equal(item?.kind, "audio");
  assert.ok(item?.supportsByteRanges);
  assert.equal(seekTime(-15, 60), 0);
  assert.equal(seekTime(72, 60), 60);
  assert.equal(seekTime(15, Infinity), 0);
  assert.equal(clockTime(3901.9), "65:01");
  assert.deepEqual(speeds, [0.75, 1, 1.25, 1.5, 2]);
});
test("capture collapses only outside and stays present while recording or saving", () => {
  assert.ok(retainCapture(true, false, false));
  assert.ok(retainCapture(false, true, false));
  assert.ok(retainCapture(false, false, true));
  assert.equal(retainCapture(false, false, false), false);
});
test("capture preserves native text drops, prioritizes files and accepts web links only", () => {
  assert.equal(captureDrop(["text/plain"]), "native");
  assert.equal(captureDrop(["text/uri-list", "Files"]), "file");
  assert.equal(captureDrop(["text/plain", "text/uri-list"]), "url");
  assert.equal(captureUrl("# link\r\nhttps://example.org/story"), "https://example.org/story");
  assert.equal(captureUrl("javascript:alert(1)"), "");
  for (const [name, type] of [
    ["x.HEIC", "image/heic"],
    ["x.heif", "image/heif"],
    ["x.mp3", "audio/mpeg"],
    ["x.pdf", "application/pdf"],
  ]) {
    assert.equal(inferUploadMimeType({ name, type: "" }), type);
  }
});
test("clearing a typed query retains other facets", () => {
  assert.equal(
    collectionFilterHref(
      "/app/stories",
      "Rose",
      { status: "review", workflow: "published" },
      { workflow: "" },
      "",
    ),
    "/app/stories?status=review",
  );
});
test("activity buckets align to Monday UTC and cross leap year boundaries", () => {
  assert.equal(periodStart(Date.UTC(2025, 0, 1), "Week"), Date.UTC(2024, 11, 30));
  assert.equal(periodStart(Date.UTC(2024, 2, 1), "Day", -1), Date.UTC(2024, 1, 29));
  assert.equal(periodStart(Date.UTC(2024, 2, 31), "Month", -1), Date.UTC(2024, 1, 1));
  assert.equal(periodStart(Date.UTC(2024, 1, 29), "Year", -1), Date.UTC(2023, 0, 1));
});
