import {readFileSync} from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { sha256Hex } from "./evidenceB2";
import { finalizeEvidenceFile, type EvidenceVerificationStore } from "./evidenceFinalize";
import {
  assertEvidenceUploadShape,
  evidenceUploadParts,
  isMultipartEvidenceUpload,
  sniffEvidenceFile,
} from "./evidenceStandard";

const text = (value: string) => new TextEncoder().encode(value);
const pdf = text("%PDF-1.7\n1 0 obj\n<<>>\nendobj\ntrailer\n%%EOF\n");
const tiff = new Uint8Array([0x49, 0x49, 0x2a, 0x00, 8, 0, 0, 0]);
const heic = new Uint8Array([0, 0, 0, 24, ...text("ftypheic"), 0, 0, 0, 0, ...text("mif1heic")]);
const wav = new Uint8Array(readFileSync("lib/media/fixtures/audio/tone.wav"));
const mp3 = new Uint8Array(readFileSync("lib/media/fixtures/audio/tone.mp3"));

function storeFor(bytes: Uint8Array, contentType: string) {
  const store: EvidenceVerificationStore = {
    config: { bucket: "family-private", bucketClass: "private", environment: "development" },
    async head() { return { versionId: "original-v1", sizeBytes: bytes.byteLength, contentType }; },
    async read() { return bytes; },
    put: vi.fn(async () => { throw new Error("files get no display copies"); }),
    deleteVersion: vi.fn(async () => undefined),
  };
  return store;
}

describe("non-image evidence originals", () => {
  it("recognizes each admitted file type from its bytes", () => {
    expect(sniffEvidenceFile(pdf)).toBe("application/pdf");
    expect(sniffEvidenceFile(tiff)).toBe("image/tiff");
    expect(sniffEvidenceFile(heic)).toBe("image/heic");
    expect(sniffEvidenceFile(wav)).toBe("audio/wav");
    expect(sniffEvidenceFile(mp3)).toBe("audio/mpeg");
    expect(sniffEvidenceFile(text("Born 3rd March 1871 at Millbrook.\nBaptised 12th."))).toBe("text/plain");
    expect(sniffEvidenceFile(new Uint8Array([0x00, 0x01, 0x02, 0x03]))).toBeNull();
  });

  it("admits exact-kept files up to 512 MiB, photos up to 20 MiB, and refuses unlisted ones", () => {
    expect(() => assertEvidenceUploadShape("application/pdf", 512 * 1024 * 1024)).not.toThrow();
    expect(() => assertEvidenceUploadShape("application/pdf", 512 * 1024 * 1024 + 1)).toThrow();
    expect(() => assertEvidenceUploadShape("image/jpeg", 20 * 1024 * 1024)).not.toThrow();
    expect(() => assertEvidenceUploadShape("image/jpeg", 20 * 1024 * 1024 + 1)).toThrow(/21 MB/);
    expect(() => assertEvidenceUploadShape("application/zip", 10)).toThrow();
  });

  it("splits a large original into 16 MiB parts with a shorter last part", () => {
    const mib = 1024 * 1024;
    expect(isMultipartEvidenceUpload(20 * mib)).toBe(false);
    expect(isMultipartEvidenceUpload(20 * mib + 1)).toBe(true);
    const parts = evidenceUploadParts(40 * mib);
    expect(parts).toEqual([
      { partNumber: 1, offset: 0, sizeBytes: 16 * mib },
      { partNumber: 2, offset: 16 * mib, sizeBytes: 16 * mib },
      { partNumber: 3, offset: 32 * mib, sizeBytes: 8 * mib },
    ]);
    expect(evidenceUploadParts(512 * mib)).toHaveLength(32);
  });

  it("verifies a streamed digest without holding the whole file", async () => {
    const store = storeFor(pdf, "application/pdf");
    store.read = vi.fn(async () => { throw new Error("a streamed original is never read whole"); });
    store.digest = vi.fn(async () => ({ sha256: sha256Hex(pdf), sizeBytes: pdf.byteLength, head: pdf.subarray(0, 8) }));
    const result = await finalizeEvidenceFile({
      store,
      objectKey: "private/v1/development/family-evidence/ref/original",
      declaredContentType: "application/pdf",
      declaredSizeBytes: pdf.byteLength,
      expectedSha256: sha256Hex(pdf),
    });
    expect(result.original.sizeBytes).toBe(pdf.byteLength);
    expect(store.read).not.toHaveBeenCalled();
  });

  it("keeps a PDF byte-exact with no display copies", async () => {
    const store = storeFor(pdf, "application/pdf");
    const result = await finalizeEvidenceFile({
      store,
      objectKey: "private/v1/development/family-evidence/ref/original",
      declaredContentType: "application/pdf",
      declaredSizeBytes: pdf.byteLength,
      expectedSha256: sha256Hex(pdf),
      scanTime: "2026-10-01T00:00:00.000Z",
      now: "2026-10-13T00:00:00.000Z",
    });
    expect(result.original).toMatchObject({ contentType: "application/pdf", sizeBytes: pdf.byteLength, sha256: sha256Hex(pdf), versionId: "original-v1" });
    expect(result.metadataProposal.temporal).toEqual({ uploadTime: "2026-10-13T00:00:00.000Z", scanTime: "2026-10-01T00:00:00.000Z" });
    expect(store.put).not.toHaveBeenCalled();
  });

  it("refuses bytes that are not what was declared, or that changed", async () => {
    await expect(finalizeEvidenceFile({
      store: storeFor(mp3, "application/pdf"),
      objectKey: "k",
      declaredContentType: "application/pdf",
      declaredSizeBytes: mp3.byteLength,
      expectedSha256: sha256Hex(mp3),
    })).rejects.toThrow(/declared file type/);
    await expect(finalizeEvidenceFile({
      store: storeFor(pdf, "application/pdf"),
      objectKey: "k",
      declaredContentType: "application/pdf",
      declaredSizeBytes: pdf.byteLength,
      expectedSha256: "0".repeat(64),
    })).rejects.toThrow(/SHA-256/);
  });
});

describe("text evidence", () => {
  it("streams Markdown through a split code point and truncates on a valid boundary", async () => {
    const prefix = "# Transcript\n" + "a".repeat(99_986);
    expect(prefix).toHaveLength(99_999);
    const bytes = text(prefix + "𐐀 end");
    const store = storeFor(bytes, "text/markdown");
    store.digest = async (_key, _version, onChunk) => {
      onChunk?.(bytes.subarray(0, 100_001));
      onChunk?.(bytes.subarray(100_001));
      return { sha256: sha256Hex(bytes), sizeBytes: bytes.length, head: bytes.subarray(0, 64 * 1024) };
    };
    store.read = vi.fn(async () => { throw new Error("Text should stream with the hash"); });
    const result = await finalizeEvidenceFile({
      store, objectKey: "k", declaredContentType: "text/markdown",
      declaredSizeBytes: bytes.length, expectedSha256: sha256Hex(bytes),
    });
    expect(result.decodedText).toEqual({ text: prefix, truncated: true });
    expect(result.original).toMatchObject({ contentType: "text/markdown", sizeBytes: bytes.length });
    expect(store.read).not.toHaveBeenCalled();
  });

  it("reads text beyond a digest-only sample and rejects invalid UTF-8 in the full file", async () => {
    const original = "x".repeat(70_000) + " exact final line\r\n";
    const bytes = text(original);
    const store = storeFor(bytes, "text/plain");
    store.digest = async () => ({ sha256: sha256Hex(bytes), sizeBytes: bytes.length, head: bytes.subarray(0, 64 * 1024) });
    const args = { store, objectKey: "k", declaredContentType: "text/plain", declaredSizeBytes: bytes.length, expectedSha256: sha256Hex(bytes) };
    expect((await finalizeEvidenceFile(args)).decodedText).toEqual({ text: original, truncated: false });
    bytes[bytes.length - 1] = 255;
    await expect(finalizeEvidenceFile({ ...args, expectedSha256: sha256Hex(bytes) })).rejects.toThrow();
  });
});
