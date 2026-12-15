import { v } from "convex/values";
import { EVIDENCE_STORAGE_MODES, EXTERNAL_LOCATION_KINDS } from "../../lib/media/evidenceStandard";

export const evidenceStorageMode = v.union(...EVIDENCE_STORAGE_MODES.map(mode => v.literal(mode)));
export const externalLocationKind = v.union(...EXTERNAL_LOCATION_KINDS.map(kind => v.literal(kind)));
export const evidenceStorageInput = {
  storageMode: v.optional(evidenceStorageMode),
  externalOriginalUrl: v.optional(v.string()),
  externalLocationKind: v.optional(externalLocationKind),
  externalLocalHint: v.optional(v.string()),
};
export const externalOriginalValidator = v.object({
  locationKind: externalLocationKind,
  canonicalUrl: v.optional(v.string()),
  localHint: v.optional(v.string()),
  sha256: v.string(),
  sizeBytes: v.number(),
  contentType: v.string(),
  width: v.optional(v.number()),
  height: v.optional(v.number()),
  checksumSource: v.union(v.literal("server_verified"), v.literal("client_declared")),
  verifiedAt: v.string(),
});

export const uploadTransportValidator = v.union(v.literal("relay_put"), v.literal("chat_attachment"), v.literal("fetch_url"));
