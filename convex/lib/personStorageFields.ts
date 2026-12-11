import { v } from "convex/values";

export const personStorageFields = {
  fileCount: v.number(),
  originalBytes: v.number(),
  viewingCopyBytes: v.number(),
  convexBytes: v.number(),
  sharedFileCount: v.number(),
  dedupedSharedBytes: v.number(),
  allocatedBytes: v.number(),
  externalOriginalCount: v.number(),
  externalOriginalSavedBytes: v.number(),
  totalBytes: v.number(),
};

export const blobStorageFields = {
  originalBytes: v.number(),
  viewingCopyBytes: v.number(),
  convexBytes: v.number(),
  externalOriginalCount: v.number(),
  externalOriginalSavedBytes: v.number(),
};
