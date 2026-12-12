import { FAMILY_HISTORY_MCP_LIMITS } from "../mcp/contract";
import { ConvexError } from "convex/values";
import { normalizeAudioMime, validateAudioContainer, audioContainerError, checkVoiceNoteDuration, voiceNoteTooLongError } from "../../convex/lib/media/audio";
import sharp, { type Raw } from "sharp";
import type { EvidenceB2Head } from "./evidenceB2";
import { sha256Hex } from "./evidenceB2";
import { extractEvidenceMetadata } from "./evidenceMetadata";
import { WEBSITE_IMAGE_FORMATS, WEBSITE_PHOTO_COPY_BYTES } from "./evidenceWebsite";
import {
  EVIDENCE_VIEWING_COPIES,
  hasEmbeddedImageMetadata,
  inspectWebmTracks,
  privateEvidenceObjectKey,
  sniffEvidenceFile,
  sniffEvidenceImage,
  sniffWebsiteExtraFile,
  type EvidenceMetadataProposal,

  type ExactEvidenceObject,
} from "./evidenceStandard";

export type EvidenceVerificationStore = {
  config: {
    bucket: string;
    bucketClass: "private" | "public";
    environment: "development" | "preview" | "production";
  };
  head(objectKey: string, versionId?: string): Promise<EvidenceB2Head>;
  readRange?(objectKey: string, versionId: string, offset: number, length: number): Promise<Uint8Array>;
  read(objectKey: string, versionId: string): Promise<Uint8Array>;
  /** Streaming hash for originals too large to hold in memory. */
  digest?(objectKey: string, versionId: string, onChunk?: (bytes: Uint8Array) => void): Promise<{ sha256: string; sizeBytes: number; head: Uint8Array }>;
  put(input: { objectKey: string; bytes: Uint8Array; contentType: string }): Promise<{
    versionId: string;
    sha256: string;
  }>;
  deleteVersion(objectKey: string, versionId: string): Promise<void>;
};

type ViewingSlot = keyof typeof EVIDENCE_VIEWING_COPIES;

export type FinalizedEvidenceImage = {
  original: ExactEvidenceObject;
  renditions: Record<ViewingSlot, ExactEvidenceObject>;
  metadataProposal: EvidenceMetadataProposal;
};

async function cleanRendition(
  original: Uint8Array,
  slot: ViewingSlot,
  cap: number,
  edge: number,
  raw?: Raw,
): Promise<{ bytes: Uint8Array; width: number; height: number }> {
  const contentType = raw ? "image/jpeg" : "image/webp";
  // Prefer the full viewing size. Dense or noisy scans can need a smaller
  // image even at the last quality step to meet the reply/storage ceiling.
  const sizes = raw ? [edge] : [edge, Math.floor(edge * 0.75), Math.floor(edge * 0.56)];
  for (const longEdge of sizes) {
    for (const quality of raw ? [84, 72, 60, 48] : EVIDENCE_VIEWING_COPIES[slot].quality) {
      const image = sharp(Buffer.from(original), { failOn: "warning", raw })
        .rotate()
        .resize({
          width: longEdge,
          height: longEdge,
          fit: "inside",
          withoutEnlargement: true,
        })
        .flatten({ background: "#ffffff" });
      const encoded = await (raw ? image.jpeg({ quality, mozjpeg: true }) : image.webp({ quality }))
        .toBuffer({ resolveWithObject: true });
      const bytes = new Uint8Array(encoded.data);
      if (bytes.byteLength > cap) continue;
      if (hasEmbeddedImageMetadata(bytes, contentType)) {
        throw new Error(`${slot} evidence rendition retained embedded metadata.`);
      }
      return { bytes, width: encoded.info.width, height: encoded.info.height };
    }
  }
  throw new Error(`${slot} evidence rendition exceeded its byte ceiling.`);
}

export async function makeWebsiteEvidenceCopies(
  original: Uint8Array,
  mimeType: string,
  maxEdge: number,
) {
  const limitInputPixels = 32_000_000;
  const source = sharp(Buffer.from(original), { failOn: "warning", limitInputPixels });
  const metadata = await source.metadata();
  if (metadata.format !== WEBSITE_IMAGE_FORMATS.get(mimeType) || (metadata.pages ?? 1) !== 1 ||
      !metadata.width || !metadata.height || metadata.width * metadata.height > limitInputPixels ||
      (metadata.format === "heif" && metadata.compression !== "hevc")) {
    throw new Error("Unsupported or invalid evidence image.");
  }
  // Decode the compressed source once. Quality retries work from the bounded,
  // orientation-corrected pixels, with no access to original metadata.
  const { data, info } = await source
    .rotate()
    .resize({ width: maxEdge, height: maxEdge, fit: "inside", withoutEnlargement: true })
    .flatten({ background: "#ffffff" })
    .toColourspace("srgb")
    .raw()
    .toBuffer({ resolveWithObject: true });
  const raw = { width: info.width, height: info.height, channels: info.channels };
  const tiny = await cleanRendition(data, "tiny", WEBSITE_PHOTO_COPY_BYTES.tiny, 192, raw);
  // A difficult image can fit after downscaling even when it did not fit at
  // the preferred size.
  const medium = await cleanRendition(data, "medium", WEBSITE_PHOTO_COPY_BYTES.medium, maxEdge, raw)
    .catch(() => tiny);
  return { medium: Uint8Array.from(medium.bytes).buffer, tiny: Uint8Array.from(tiny.bytes).buffer };
}

/**
 * Verify the provider's exact version, hash, length and decoded image before
 * any pooled lookup or provider write.
 */
type ImageInput = {
  store: EvidenceVerificationStore;
  uploadRef: string;
  maxRenditionBytes?:number;
  objectKey: string;
  declaredContentType: string;
  declaredSizeBytes: number;
  expectedSha256: string;
  fileModifiedTime?: string;
  scanTime?: string;
  inferredHistoricalEventDate?: string;
  now?: string;
};

export async function verifyEvidenceImage(input: ImageInput) {
  const verifiedAt = input.now ?? new Date().toISOString();
  const head = await input.store.head(input.objectKey);
  if (head.sizeBytes !== input.declaredSizeBytes) throw new Error("Evidence byte length changed.");
  if (head.contentType.toLowerCase() !== input.declaredContentType.toLowerCase()) {
    throw new Error("Evidence stored content type changed.");
  }
  const originalBytes = await input.store.read(input.objectKey, head.versionId);
  if (originalBytes.byteLength !== head.sizeBytes) throw new Error("Evidence downloaded length changed.");
  const sha256 = sha256Hex(originalBytes);
  if (sha256 !== input.expectedSha256) throw new Error("Evidence SHA-256 did not match the declared original.");
  const sniffed = sniffEvidenceImage(originalBytes);
  if (!sniffed || sniffed.contentType !== input.declaredContentType.toLowerCase()) {
    throw new Error("Evidence bytes do not match the declared image type.");
  }

  // A successful pixel decode is separate from header sniffing.
  await sharp(Buffer.from(originalBytes), { failOn: "warning" }).raw().toBuffer();

  const original: ExactEvidenceObject = {
    bucketClass: input.store.config.bucketClass,
    bucketName: input.store.config.bucket,
    objectKey: input.objectKey,
    versionId: head.versionId,
    sha256,
    contentType: sniffed.contentType,
    sizeBytes: originalBytes.byteLength,
    width: sniffed.width,
    height: sniffed.height,
    metadataClean: false,
    verifiedAt,
  };

  const metadataProposal = await extractEvidenceMetadata(originalBytes, sha256, verifiedAt, {
    fileModifiedTime: input.fileModifiedTime,
    scanTime: input.scanTime,
    inferredHistoricalEventDate: input.inferredHistoricalEventDate,
  });
  return { original, originalBytes, metadataProposal };
}

export async function prepareEvidenceRenditions(input: ImageInput, originalBytes: Uint8Array) {
  const prepare = (slot: ViewingSlot) => {
    const profile = EVIDENCE_VIEWING_COPIES[slot];
    return cleanRendition(originalBytes, slot, Math.min(input.maxRenditionBytes ?? Infinity, profile.bytes), profile.edge);
  };
  const [tiny, medium] = await Promise.all([prepare("tiny"), prepare("medium")]);
  return { tiny, medium };
}

export async function writeEvidenceRenditions(
  input: ImageInput,
  original: ExactEvidenceObject,
  renditions: Awaited<ReturnType<typeof prepareEvidenceRenditions>>,
  keyForSlot = (slot: ViewingSlot) => privateEvidenceObjectKey(input.store.config.environment, input.uploadRef, slot),
): Promise<FinalizedEvidenceImage["renditions"]> {
  const { verifiedAt, sha256 } = original;
  const written: Array<{ objectKey: string; versionId: string; sizeBytes:number }> = [];
  let uncertainBytes=0;
  try {
    const prepared = (["tiny", "medium"] as const).map(slot => ({
      slot, rendition: renditions[slot], objectKey: keyForSlot(slot),
    }));
    const settled = await Promise.allSettled(prepared.map(async ({ slot, rendition, objectKey }) => {
      const stored = await input.store.put({ objectKey, bytes: rendition.bytes, contentType: "image/webp" });
      return { slot, rendition, objectKey, stored };
    }));
    for (const result of settled) {
      if (result.status === "fulfilled") {
        written.push({ objectKey: result.value.objectKey, versionId: result.value.stored.versionId, sizeBytes:result.value.rendition.bytes.byteLength });
      }
    }
    uncertainBytes=settled.reduce((bytes,result,index)=>bytes+(result.status==="rejected"?prepared[index].rendition.bytes.byteLength:0),0);
    const failed = settled.find((result) => result.status === "rejected");
    if (failed?.status === "rejected") throw failed.reason;
    const entries = settled.map((result) => {
      if (result.status !== "fulfilled") throw new Error("Evidence rendition write failed.");
      const { slot, rendition, objectKey, stored } = result.value;
      return [slot, {
        bucketClass: input.store.config.bucketClass,
        bucketName: input.store.config.bucket,
        objectKey,
        versionId: stored.versionId,
        sha256: stored.sha256,
        contentType: "image/webp",
        sizeBytes: rendition.bytes.byteLength,
        width: rendition.width,
        height: rendition.height,
        metadataClean: true,
        verifiedAt,
        transformation: `decoded, auto-oriented, resized within ${EVIDENCE_VIEWING_COPIES[slot].edge}px, flattened, WebP re-encoded without metadata`,
        sourceSha256: sha256,
      } satisfies ExactEvidenceObject] as const;
    });

    return Object.fromEntries(entries) as FinalizedEvidenceImage["renditions"];
  } catch (error) {
    let orphanedBytes=uncertainBytes;
    await Promise.all(written.map(async (part) => {
      try { await input.store.deleteVersion(part.objectKey, part.versionId); }
      catch { orphanedBytes+=part.sizeBytes; }
    }));
    if(orphanedBytes) {
      const failure=new Error(`${error instanceof Error ? error.message : "Evidence finalization failed."} Evidence cleanup requires a retry.`);
      Object.defineProperty(failure,"cause",{value:error,writable:true,configurable:true});
      Object.assign(failure,{orphanedBytes});
      throw failure;
    }
    throw error;
  }
}

export async function finalizeEvidenceImage(input: ImageInput): Promise<FinalizedEvidenceImage> {
  const verified = await verifyEvidenceImage(input);
  return {
    original: verified.original,
    metadataProposal: verified.metadataProposal,
    renditions: await writeEvidenceRenditions(input, verified.original,
      await prepareEvidenceRenditions(input, verified.originalBytes)),
  };
}

export type FinalizedEvidenceFile = {
  original: ExactEvidenceObject;
  decodedText?: { text: string; truncated: boolean };
  metadataProposal: EvidenceMetadataProposal;
};

/** Validate every UTF-8 byte while retaining only the shared source-text limit. */
function evidenceTextDecoder() {
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let text = "";
  let truncated = false;
  let bytesRead = 0;
  const append = (decoded: string) => {
    if (/[\u0000-\u0008\u000E-\u001F]/.test(decoded)) throw new Error("Evidence text contains invalid control characters.");
    if (truncated) return;
    let take = Math.min(decoded.length, FAMILY_HISTORY_MCP_LIMITS.sourceContentText - text.length);
    if (take < decoded.length) {
      truncated = true;
      // Storage and MCP count UTF-16 code units. Leave room for a complete code point.
      if (take > 0 && /[\uD800-\uDBFF]/.test(decoded[take - 1])) take--;
    }
    text += decoded.slice(0, take);
  };
  return {
    get bytesRead() { return bytesRead; },
    push(bytes: Uint8Array) {
      bytesRead += bytes.byteLength;
      append(decoder.decode(bytes, { stream: true }));
    },
    finish() {
      append(decoder.decode());
      return { text, truncated };
    },
  };
}

/**
 * Verify a non-rendered original (PDF, TIFF, HEIC, audio, text) exactly as the
 * image path does, then keep it untouched. No display copy is made, so nothing
 * here can leak or strip the file's own metadata; the person reviews it before
 * any AI may read it.
 */
export async function finalizeEvidenceFile(input: {
  store: EvidenceVerificationStore;
  objectKey: string;
  declaredContentType: string;
  declaredSizeBytes: number;
  expectedSha256: string;
  fileModifiedTime?: string;
  scanTime?: string;
  inferredHistoricalEventDate?: string;
  now?: string;
  audioKind?: "audio" | "voicenote";
  maxVoiceNoteSeconds?: number;
  allowWebsiteTypes?: boolean;
  audience?: "ai" | "person";
}): Promise<FinalizedEvidenceFile> {
  const verifiedAt = input.now ?? new Date().toISOString();
  const declared = input.declaredContentType.toLowerCase();
  const audience = input.audience ?? "ai";
  const head = await input.store.head(input.objectKey);
  if (head.sizeBytes !== input.declaredSizeBytes) throw new Error("Evidence byte length changed.");
  if (head.contentType.toLowerCase() !== declared) throw new Error("Evidence stored content type changed.");
  const isText = declared === "text/plain" || declared === "text/markdown";
  const text = isText ? evidenceTextDecoder() : undefined;
  const read = input.store.digest
    ? await input.store.digest(input.objectKey, head.versionId, text?.push)
    : await input.store.read(input.objectKey, head.versionId).then((bytes) => ({
      sha256: sha256Hex(bytes),
      sizeBytes: bytes.byteLength,
      head: bytes,
    }));
  if (read.sizeBytes !== head.sizeBytes) throw new Error("Evidence downloaded length changed.");
  const sha256 = read.sha256;
  if (sha256 !== input.expectedSha256) throw new Error("Evidence SHA-256 did not match the declared original.");
  // A sample shorter than the whole file is judged as a sample (a multi-byte
  // character cut at its end is not held against the file).
  const audioType = !declared.startsWith("video/") ? normalizeAudioMime(declared) : null;
  if (audioType) {
    const reader = input.store.readRange ? {
      size: head.sizeBytes,
      read: (offset: number, length: number) => input.store.readRange!(input.objectKey, head.versionId, offset, length),
    } : read.head;
    const result = await validateAudioContainer(reader, audioType);
    if (!result.valid) throw new ConvexError(audioContainerError(result.reason, audience));
    if(input.audioKind === "voicenote" && result.durationSeconds !== null && input.maxVoiceNoteSeconds !== undefined && checkVoiceNoteDuration(result.durationSeconds,input.maxVoiceNoteSeconds))
      throw new ConvexError(voiceNoteTooLongError(result.durationSeconds,input.maxVoiceNoteSeconds,audience));
  }
  let websiteExtra = input.allowWebsiteTypes ? sniffWebsiteExtraFile(read.head) : null;
  if (!websiteExtra && input.allowWebsiteTypes && declared === "video/webm" && input.store.readRange && read.head.byteLength < read.sizeBytes) {
    const probeLen = Math.min(read.sizeBytes, 256 * 1024);
    const probe = await input.store.readRange(input.objectKey, head.versionId, 0, probeLen);
    if (inspectWebmTracks(probe)?.hasVideo) websiteExtra = "video/webm";
  }
  const sniffed = audioType ?? websiteExtra ?? sniffEvidenceFile(read.head, read.head.byteLength < read.sizeBytes);
  // HEIC and HEIF share a container; either brand satisfies either label.
  const heifFamily = new Set(["image/heic", "image/heif"]);
  const markdown = declared === "text/markdown" && sniffed === "text/plain";
  if (!sniffed || (sniffed !== declared && !markdown && !(heifFamily.has(sniffed) && heifFamily.has(declared)))) {
    throw new Error("Evidence bytes do not match the declared file type.");
  }
  let decodedText: FinalizedEvidenceFile["decodedText"];
  if (text) {
    if (text.bytesRead === read.sizeBytes) {
      decodedText = text.finish();
    } else {
      // Digest adapters may return only a prefix without streaming chunks.
      const full = read.head.byteLength === read.sizeBytes ? read.head : await input.store.read(input.objectKey, head.versionId);
      if (full.byteLength !== read.sizeBytes || sha256Hex(full) !== sha256) throw new Error("Evidence downloaded text changed.");
      const complete = evidenceTextDecoder();
      complete.push(full);
      decodedText = complete.finish();
    }
  }
  return {
    ...(decodedText ? { decodedText } : {}),
    original: {
      bucketClass: input.store.config.bucketClass,
      bucketName: input.store.config.bucket,
      objectKey: input.objectKey,
      versionId: head.versionId,
      sha256,
      contentType: declared,
      sizeBytes: read.sizeBytes,
      metadataClean: false,
      verifiedAt,
    },
    metadataProposal: {
      temporal: {
        uploadTime: verifiedAt,
        ...(input.fileModifiedTime ? { fileModifiedTime: input.fileModifiedTime } : {}),
        ...(input.scanTime ? { scanTime: input.scanTime } : {}),
        ...(input.inferredHistoricalEventDate ? { inferredHistoricalEventDate: input.inferredHistoricalEventDate } : {}),
      },
      extractedFromOriginalSha256: sha256,
      extractedAt: verifiedAt,
      reversible: true,
      decision: "pending",
    },
  };
}

/** Generate the same bounded WebP copies for an existing, verified image. */
export async function makeManagedWebpCopies(bytes: Uint8Array, contentType: string) {
  const metadata = await sharp(Buffer.from(bytes), { failOn: "warning", limitInputPixels: 32_000_000 }).metadata();
  if (sniffEvidenceImage(bytes)?.contentType !== contentType || (metadata.pages ?? 1) !== 1 ||
      !metadata.width || !metadata.height || metadata.width * metadata.height > 32_000_000) {
    throw new Error("This image could not be converted safely.");
  }
  const tiny = await cleanRendition(bytes, "tiny", EVIDENCE_VIEWING_COPIES.tiny.bytes, EVIDENCE_VIEWING_COPIES.tiny.edge);
  const medium = await cleanRendition(bytes, "medium", EVIDENCE_VIEWING_COPIES.medium.bytes, EVIDENCE_VIEWING_COPIES.medium.edge);
  return { tiny, medium };
}
