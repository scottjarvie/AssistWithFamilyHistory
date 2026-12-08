// assist-media-renditions v1.0.0 sha256:9bfc08ac2af200ccdcad75a659b06eacfaa9dbbf92acd32f5ade7e882df26de9
// Synced from assistwithlife shared/media/renditions.ts. Do not edit here; change it upstream and re-sync.
/**
 * Assist family image rendition ladder. Canonical copy: assistwithlife; sync, do not fork.
 *
 * The 2026-09-25 rule: "complete" means the exact original is stored. Every named
 * rendition is then made by the server as the guarantee (the browser may make some
 * first to save data), and anything missing is repaired in the background. This file
 * names the ladder, the derived keys, what is missing, and makes the WebP copies.
 *
 * Codecs are injected, never imported, so this file bundles anywhere:
 * - `sharp` — the web server's (Next on Vercel) factory, e.g. `import sharp from "sharp"`.
 * - `heic-decode` — loaded dynamically, only on the first HEIC, through
 *   `createHeicDecoder(() => import("heic-decode"))` written in the SITE's code so the
 *   site's bundler traces it. sharp's prebuilt Linux binary has no HEVC decoder, so
 *   iPhone HEIC must be decoded to RGBA first; on Vercel `sharp(heic)` would throw.
 *
 * Near Convex, use pure-JavaScript codecs instead (standard, summary rule 2); the
 * ladder, keys and repair planning here are still the contract.
 */
export const MEDIA_RENDITIONS_VERSION = "1.0.0";

export type RenditionName = "thumb" | "card" | "ai" | "large";
export type RenditionSpec = Readonly<{
  name: RenditionName;
  longEdge: number;
  quality: number;
  /** Hard byte ceiling. Quality, then size, step down until the copy fits. */
  maxBytes?: number;
}>;

/** Canonical WebP-first ladder. The AI copy is ≤ 1600 px and ≤ 500 KB. */
export const RENDITION_LADDER: readonly RenditionSpec[] = Object.freeze([
  { name: "thumb", longEdge: 256, quality: 72 },
  { name: "card", longEdge: 800, quality: 78 },
  { name: "ai", longEdge: 1600, quality: 80, maxBytes: 500_000 },
  { name: "large", longEdge: 2400, quality: 82 },
]);
export const RENDITION_NAMES: readonly RenditionName[] = RENDITION_LADDER.map(({ name }) => name);
export const RENDITION_FORMAT = "image/webp";
/** 48 MP iPhone photos are ~48M pixels; refuse decompression bombs above this. */
export const DEFAULT_MAX_INPUT_PIXELS = 120_000_000;
const AI_QUALITY_STEPS = [80, 70, 60, 50, 40];
const AI_MIN_LONG_EDGE = 512;

// ---------------------------------------------------------------------------
// Keys: derived copies are enumerable BY CONSTRUCTION from the original's key,
// so deletion finds every copy, including ones never written into a manifest.
// ---------------------------------------------------------------------------

export const IMAGE_ENVIRONMENTS = ["prod", "production", "dev", "development", "staging", "preview", "sandbox", "test"] as const;
const validEnv = (env: string) => (IMAGE_ENVIRONMENTS as readonly string[]).includes(env);
// Generated UUIDs or 128/256-bit hex ids only; never an owner id or user text.
const validRef = (ref: string) =>
  /^(?:[a-f0-9]{32}|[a-f0-9]{64}|[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12})$/i.test(ref);

export function buildImageOriginalKey(env: string, opaqueRef: string): string {
  if (!validEnv(env) || !validRef(opaqueRef)) throw new Error("Image keys require a known environment and generated opaque reference");
  return `private/v1/${env}/image/${opaqueRef}/original`;
}

/** The folder every version of the original and every rendition lives under, or null. */
export function imageKeyPrefix(originalKey: string): string | null {
  const parts = originalKey.split("/");
  const ok = parts.length === 6 && parts[0] === "private" && parts[1] === "v1" && validEnv(parts[2]) &&
    parts[3] === "image" && validRef(parts[4]) && parts[5] === "original";
  return ok ? parts.slice(0, 5).join("/") + "/" : null;
}

export function renditionKey(originalKey: string, name: RenditionName): string {
  const prefix = imageKeyPrefix(originalKey);
  if (!prefix || !RENDITION_NAMES.includes(name)) throw new Error("Rendition keys need a valid original key and ladder name");
  return `${prefix}${name}.webp`;
}

// ---------------------------------------------------------------------------
// Planning: what to make, and what the background repair must fill
// ---------------------------------------------------------------------------

/** Fit inside a square of `longEdge`, never enlarging. */
export function fitWithin(width: number, height: number, longEdge: number): { width: number; height: number } {
  if (!(width > 0 && height > 0 && longEdge > 0)) throw new Error("Dimensions must be positive");
  const scale = Math.min(1, longEdge / Math.max(width, height));
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

export type StoredRendition = Readonly<{ name: string; key: string; sizeBytes: number; width: number; height: number }>;

/**
 * Names the repair job must still make. A rendition is missing when absent, when its
 * stored size breaks the ladder's byte ceiling, or when it is larger than the ladder
 * allows (a stale design). Store the ladder on the media record as data; a later
 * design adds a size and this returns it for backfill.
 */
export function missingRenditions(
  stored: readonly StoredRendition[],
  ladder: readonly RenditionSpec[] = RENDITION_LADDER,
): RenditionName[] {
  return ladder.filter((spec) => {
    const copy = stored.find(({ name }) => name === spec.name);
    if (!copy) return true;
    if (spec.maxBytes !== undefined && copy.sizeBytes > spec.maxBytes) return true;
    return Math.max(copy.width, copy.height) > spec.longEdge;
  }).map(({ name }) => name);
}

// ---------------------------------------------------------------------------
// HEIC: one dynamic helper
// ---------------------------------------------------------------------------

const ascii = (b: Uint8Array, at: number, text: string) =>
  b.length >= at + text.length && [...text].every((char, i) => b[at + i] === char.charCodeAt(0));

/** HEIC/HEIF still images (not AVIF, which sharp decodes natively). */
export function isHeifBytes(b: Uint8Array): boolean {
  if (!ascii(b, 4, "ftyp") || b.length < 16) return false;
  const size = b[0] * 0x1000000 + b[1] * 0x10000 + b[2] * 0x100 + b[3];
  if (size < 16 || size > b.length) return false;
  const brands = [String.fromCharCode(...b.subarray(8, 12))];
  for (let at = 16; at + 4 <= size; at += 4) brands.push(String.fromCharCode(...b.subarray(at, at + 4)));
  if (["avif", "avis"].includes(brands[0])) return false;
  return brands.some((brand) => ["heic", "heix", "hevc", "hevx", "heim", "heis", "hevm", "hevs", "mif1", "msf1"].includes(brand)) &&
    !brands.includes("avif");
}

export type DecodedRgba = Readonly<{ width: number; height: number; data: Uint8Array | Uint8ClampedArray | ArrayBuffer }>;
export type HeicDecoder = (bytes: Uint8Array) => Promise<DecodedRgba>;
type HeicDecodeModule = { default?: unknown } | ((input: { buffer: Uint8Array }) => Promise<DecodedRgba>);

/**
 * The single HEIC helper. `load` runs once, on the first HEIC only; JPEG/PNG/WebP
 * never pay for it. A failed load is not cached, so a cold-start hiccup can retry.
 * Wire it in the site:  `createHeicDecoder(() => import("heic-decode"))`.
 */
export function createHeicDecoder(load: () => Promise<unknown>): HeicDecoder {
  let pending: Promise<(input: { buffer: Uint8Array }) => Promise<DecodedRgba>> | null = null;
  return async (bytes) => {
    pending ??= load().then((mod) => {
      const candidate = (mod as HeicDecodeModule);
      const fn = typeof candidate === "function" ? candidate : (candidate as { default?: unknown }).default;
      if (typeof fn !== "function") throw new Error("heic-decode did not export a decoder");
      return fn as (input: { buffer: Uint8Array }) => Promise<DecodedRgba>;
    }).catch((error: unknown) => {
      pending = null;
      throw error;
    });
    const decode = await pending;
    return decode({ buffer: bytes });
  };
}

// ---------------------------------------------------------------------------
// Making the copies
// ---------------------------------------------------------------------------

/** The slice of sharp this file uses; the real `sharp` default export satisfies it. */
export interface SharpPipeline {
  rotate(): SharpPipeline;
  resize(options: { width: number; height: number; fit: "inside"; withoutEnlargement: true }): SharpPipeline;
  webp(options: { quality: number; effort?: number }): SharpPipeline;
  metadata(): Promise<{ width?: number; height?: number; orientation?: number }>;
  toBuffer(options: { resolveWithObject: true }): Promise<{ data: Uint8Array; info: { width: number; height: number; size: number } }>;
  clone(): SharpPipeline;
}
export type SharpInputOptions = {
  limitInputPixels?: number;
  failOn?: "none" | "truncated" | "error" | "warning";
  raw?: { width: number; height: number; channels: 3 | 4 };
};
export type SharpFactory = (input: Uint8Array, options?: SharpInputOptions) => SharpPipeline;

export type Rendition = Readonly<{
  name: RenditionName;
  format: typeof RENDITION_FORMAT;
  bytes: Uint8Array;
  sizeBytes: number;
  width: number;
  height: number;
}>;

export type MakeRenditionsResult =
  | Readonly<{ ok: true; source: { width: number; height: number; heic: boolean }; renditions: Rendition[] }>
  | Readonly<{ ok: false; code: "invalid_image"; message: string }>;

/**
 * Make the named renditions from the exact original. Metadata (EXIF/GPS/XMP) is
 * dropped from every copy because sharp writes none unless asked; the original
 * stays byte-exact and untouched. Orientation is applied before the strip.
 */
export async function makeRenditions(
  original: Uint8Array,
  options: {
    sharp: SharpFactory;
    heicDecode?: HeicDecoder;
    names?: readonly RenditionName[];
    ladder?: readonly RenditionSpec[];
    maxInputPixels?: number;
  },
): Promise<MakeRenditionsResult> {
  const ladder = options.ladder ?? RENDITION_LADDER;
  const wanted = ladder.filter(({ name }) => !options.names || options.names.includes(name));
  const maxPixels = options.maxInputPixels ?? DEFAULT_MAX_INPUT_PIXELS;
  const heic = isHeifBytes(original.subarray(0, 4096));

  let base: SharpPipeline;
  let width: number;
  let height: number;
  try {
    if (heic) {
      if (!options.heicDecode) return { ok: false, code: "invalid_image", message: "HEIC needs the heic-decode helper on this server." };
      const decoded = await options.heicDecode(original);
      ({ width, height } = decoded);
      if (!(width > 0 && height > 0) || width * height > maxPixels) {
        return { ok: false, code: "invalid_image", message: "The HEIC image has no usable size." };
      }
      const data = decoded.data instanceof ArrayBuffer ? new Uint8Array(decoded.data)
        : new Uint8Array(decoded.data.buffer, decoded.data.byteOffset, decoded.data.byteLength);
      if (data.byteLength !== width * height * 4) return { ok: false, code: "invalid_image", message: "The HEIC decoder returned a short frame." };
      base = options.sharp(data, { raw: { width, height, channels: 4 }, limitInputPixels: maxPixels });
    } else {
      base = options.sharp(original, { limitInputPixels: maxPixels, failOn: "error" }).rotate();
      const meta = await base.metadata();
      if (!meta.width || !meta.height) return { ok: false, code: "invalid_image", message: "The image has no size." };
      // EXIF orientations 5–8 swap the displayed axes.
      const swap = (meta.orientation ?? 1) >= 5;
      width = swap ? meta.height : meta.width;
      height = swap ? meta.width : meta.height;
    }

    const renditions: Rendition[] = [];
    for (const spec of wanted) {
      let edge = spec.longEdge;
      let made: Rendition | null = null;
      while (!made) {
        const size = fitWithin(width, height, edge);
        const qualities = spec.maxBytes === undefined ? [spec.quality] : AI_QUALITY_STEPS.filter((q) => q <= spec.quality);
        for (const quality of qualities) {
          const { data, info } = await base.clone()
            .resize({ width: size.width, height: size.height, fit: "inside", withoutEnlargement: true })
            .webp({ quality, effort: 4 })
            .toBuffer({ resolveWithObject: true });
          if (spec.maxBytes === undefined || data.byteLength <= spec.maxBytes) {
            made = { name: spec.name, format: RENDITION_FORMAT, bytes: new Uint8Array(data), sizeBytes: data.byteLength, width: info.width, height: info.height };
            break;
          }
        }
        if (!made) {
          if (edge <= AI_MIN_LONG_EDGE) return { ok: false, code: "invalid_image", message: `Could not fit ${spec.name} under ${spec.maxBytes} bytes.` };
          edge = Math.max(AI_MIN_LONG_EDGE, Math.floor(edge * 0.8));
        }
      }
      renditions.push(made);
    }
    return { ok: true, source: { width, height, heic }, renditions };
  } catch (error) {
    const reason = error instanceof Error ? error.message : "decode failed";
    return { ok: false, code: "invalid_image", message: `The image does not decode (${reason.slice(0, 120)}).` };
  }
}
