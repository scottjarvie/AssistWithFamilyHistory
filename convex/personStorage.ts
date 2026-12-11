import { v, type Infer } from "convex/values";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { internalMutation, type MutationCtx } from "./_generated/server";
import type { ExplorerChange } from "./peopleExplorer";
import { syncMediaPeople } from "./peopleExplorer";
import { b2ObjectIdentity, mediaB2Objects, syncMediaObjectRefs } from "./lib/mediaFootprint";
import { blobStorageFields, personStorageFields } from "./lib/personStorageFields";

const BATCH = 31;
const BACKFILL = "personStorageRows";
export const PERSON_STORAGE_OBJECT_BACKFILL = "personStorageObjects";
type Metrics = { [K in keyof typeof personStorageFields]: number };
type BlobMetrics = { [K in keyof typeof blobStorageFields]: number };
type Blob = Doc<"personStorageBlobs">;
type Media = Doc<"media">;
type Person = Doc<"persons">;
const metricKeys = Object.keys(personStorageFields) as (keyof Metrics)[];
const blobKeys = Object.keys(blobStorageFields) as (keyof BlobMetrics)[];
const emptyBlob: BlobMetrics = {
  originalBytes: 0, viewingCopyBytes: 0, convexBytes: 0, externalOriginalCount: 0, externalOriginalSavedBytes: 0,
};
const zero: Metrics = {
  fileCount: 0, originalBytes: 0, viewingCopyBytes: 0, convexBytes: 0, sharedFileCount: 0,
  dedupedSharedBytes: 0, allocatedBytes: 0, externalOriginalCount: 0, externalOriginalSavedBytes: 0, totalBytes: 0,
};

function adjust(base: Metrics | null, next: Metrics | undefined, prior: Metrics | undefined): Metrics {
  const result = { ...zero };
  for (const key of metricKeys) result[key] = (base?.[key] ?? 0) + (next?.[key] ?? 0) - (prior?.[key] ?? 0);
  // Splitting an object across people can leave tiny rounding residuals.
  for (const key of metricKeys) if (Math.abs(result[key]) < 1e-9) result[key] = 0;
  return result;
}

async function applyPersonDelta(
  ctx: MutationCtx, vaultOwnerId: string, personId: Id<"persons">, next: Metrics | undefined, prior: Metrics | undefined,
) {
  if (metricKeys.every(key => (next?.[key] ?? 0) === (prior?.[key] ?? 0))) return;
  const current = await ctx.db.query("personStorageRows").withIndex("by_person", q => q.eq("personId", personId))
    .filter(q => q.eq(q.field("vaultOwnerId"), vaultOwnerId)).unique();
  const metrics = adjust(current, next, prior);
  const peopleDelta = Number(metrics.fileCount > 0) - Number((current?.fileCount ?? 0) > 0);
  if (metricKeys.some(key => metrics[key] !== 0)) {
    const row = { ...metrics, vaultOwnerId, personId, updatedAt: Date.now() };
    if (current) await ctx.db.replace(current._id, row);
    else await ctx.db.insert("personStorageRows", row);
  } else if (current) await ctx.db.delete(current._id);

  const totals = await ctx.db.query("personStorageTotals").withIndex("by_owner_id", q => q.eq("vaultOwnerId", vaultOwnerId)).unique();
  const fields = { ...adjust(totals, next, prior), peopleWithMedia: (totals?.peopleWithMedia ?? 0) + peopleDelta };
  if (totals) await ctx.db.patch(totals._id, fields);
  else await ctx.db.insert("personStorageTotals", { vaultOwnerId, physical: emptyBlob, ...fields });
}

async function refreshLink(ctx: MutationCtx, blob: Blob, link: Doc<"personStorageLinks">) {
  const { originalBytes, viewingCopyBytes, convexBytes, externalOriginalCount, externalOriginalSavedBytes } = blob;
  const totalBytes = originalBytes + viewingCopyBytes + convexBytes;
  const allocatedBytes = totalBytes / Math.max(1, blob.people);
  const next = link.files ? {
    originalBytes, viewingCopyBytes, convexBytes, externalOriginalCount, externalOriginalSavedBytes,
    fileCount: blob.objectPart ? 0 : link.files,
    sharedFileCount: blob.objectPart ? 0 : blob.people > 1 || blob.media > 1 ? link.files : link.sharedFiles,
    allocatedBytes, totalBytes, dedupedSharedBytes: Math.max(0, totalBytes * link.files - allocatedBytes),
  } : undefined;
  await applyPersonDelta(ctx, blob.vaultOwnerId, link.personId, next, link.applied);
  if (!link.files) await ctx.db.delete(link._id);
  else if (metricKeys.some(key => next?.[key] !== link.applied?.[key])) await ctx.db.patch(link._id, { applied: next });
}

const refreshArgs = v.object({ blobId: v.id("personStorageBlobs"), after: v.optional(v.id("persons")) });
async function refreshBlobPage(ctx: MutationCtx, args: Infer<typeof refreshArgs>, skip = new Set<Id<"persons">>()) {
  const blob = await ctx.db.get(args.blobId);
  if (!blob) return;
  const size = BATCH - skip.size;
  if (size <= 0) {
    await ctx.scheduler.runAfter(0, internal.personStorage.refreshBlob, args);
    return;
  }
  const { after } = args;
  const page = await ctx.db.query("personStorageLinks").withIndex("by_blob_person", q => {
    const range = q.eq("blobId", args.blobId);
    return after ? range.gt("personId", after) : range;
  }).take(size + 1);
  for (const link of page.slice(0, size)) {
    if (!skip.has(link.personId)) await refreshLink(ctx, blob, link);
  }
  if (page.length > size) await ctx.scheduler.runAfter(0, internal.personStorage.refreshBlob, {
    blobId: blob._id, after: page[size - 1].personId,
  });
}
export const refreshBlob = internalMutation({
  args: refreshArgs,
  handler: (ctx, args) => refreshBlobPage(ctx, args),
});

async function changeLinks(ctx: MutationCtx, blobId: Id<"personStorageBlobs">, mediaDelta: number,
  remove: Id<"persons">[], add: Id<"persons">[], removeShared = false, addShared = false) {
  const blob = (await ctx.db.get(blobId))!;
  let people = blob.people;
  const touched = new Set<Id<"persons">>([...remove, ...add]);
  const additions = new Set(add);
  const removals = new Set(remove);
  const links = [];
  for (const personId of touched) {
    const link = await ctx.db.query("personStorageLinks").withIndex("by_blob_person", q =>
      q.eq("blobId", blobId).eq("personId", personId)).unique();
    const added = Number(additions.has(personId)), removed = Number(removals.has(personId));
    const files = (link?.files ?? 0) + added - removed;
    const sharedFiles = (link?.sharedFiles ?? 0) + (addShared ? added : 0) - (removeShared ? removed : 0);
    if (files < 0) throw new Error("Missing person storage link.");
    people += Number(files > 0) - Number(Boolean(link?.files));
    if (link) {
      await ctx.db.patch(link._id, { files, sharedFiles });
      links.push({ ...link, files, sharedFiles });
    } else {
      const id = await ctx.db.insert("personStorageLinks", { blobId, personId, files, sharedFiles });
      links.push((await ctx.db.get(id))!);
    }
  }
  const media = blob.media + mediaDelta;
  await ctx.db.patch(blobId, { people, media });
  for (const link of links) await refreshLink(ctx, { ...blob, media, people }, link);
  if ((people > 0) !== (blob.people > 0)) {
    const owner = blob.vaultOwnerId;
    const totals = await ctx.db.query("personStorageTotals").withIndex("by_owner_id", q => q.eq("vaultOwnerId", owner)).unique();
    if (totals) {
      const physical = { ...totals.physical };
      for (const key of blobKeys) physical[key] += (people > 0 ? 1 : -1) * blob[key];
      await ctx.db.patch(totals._id, { physical });
    }
  }
  if (!media) await ctx.db.delete(blobId);
  else if (people !== blob.people || (blob.media > 1) !== (media > 1)) {
    await refreshBlobPage(ctx, { blobId }, touched);
  }
}

function activeMedia(row: Media | null): row is Media & { vaultOwnerId: string } {
  return Boolean(row?.vaultOwnerId && row.archivedAt === undefined &&
    (row.mediaState === undefined || row.mediaState === "ready") &&
    (row.b2Original || row.b2Renditions || row.storageId || row.externalOriginal));
}

type StoragePart = { identity: string; metrics: BlobMetrics; objectPart?: true };

async function describeParts(ctx: MutationCtx, row: Media): Promise<Map<string, StoragePart>> {
  const parts = new Map<string, StoragePart>();
  const file = row.storageId ? await ctx.db.system.get(row.storageId) : null;
  const addObject = (identity: string, metrics: Partial<BlobMetrics>) => {
    const key = JSON.stringify(["object", identity]);
    parts.set(key, { identity: key, objectPart: true, metrics: { ...emptyBlob, ...metrics } });
  };
  for (const { object, kind } of mediaB2Objects(row)) {
    if (kind === "retained") continue;
    addObject(b2ObjectIdentity(object), kind === "original"
      ? { originalBytes: object.sizeBytes } : { viewingCopyBytes: object.sizeBytes });
  }
  if (file) addObject(file._id, { convexBytes: file.size });
  if (parts.size || row.externalOriginal) {
    const identity = JSON.stringify(["file", row.b2Renditions ? b2ObjectIdentity(row.b2Renditions.medium) :
      row.b2Original ? b2ObjectIdentity(row.b2Original) : file?._id ?? row.sharedBlobOfMediaId ?? row._id]);
    parts.set("file", { identity, metrics: {
      ...emptyBlob, externalOriginalCount: row.externalOriginal ? 1 : 0,
      externalOriginalSavedBytes: row.externalOriginal?.sizeBytes ?? 0,
    } });
  }
  return parts;
}

async function syncMedia(ctx: MutationCtx, mediaId: Id<"media">, row: Media | null) {
  const current = await ctx.db.query("personStorageMedia").withIndex("by_media", q => q.eq("mediaId", mediaId)).collect();
  const owner = activeMedia(row) ? row.vaultOwnerId : undefined;
  const parts = owner && row ? await describeParts(ctx, row) : new Map<string, StoragePart>();
  const people = owner && row ? await Promise.all([...new Set(row.personIds)].map(id => ctx.db.get(id))) : [];
  const personIds = people.filter(person => person?.vaultOwnerId === owner && person?.archivedAt === undefined).map(person => person!._id);
  // Retire a legacy whole-file contribution before inserting its physical parts.
  for (const membership of current) {
    const part = membership.part ? parts.get(membership.part) : undefined;
    if (membership.part) parts.delete(membership.part);
    await syncMediaPart(ctx, mediaId, membership, owner, personIds, !!row?.sharedBlobOfMediaId, membership.part, part);
  }
  for (const [key, part] of parts) {
    await syncMediaPart(ctx, mediaId, undefined, owner, personIds, !!row?.sharedBlobOfMediaId, key, part);
  }
}

async function syncMediaPart(
  ctx: MutationCtx, mediaId: Id<"media">, current: Doc<"personStorageMedia"> | undefined,
  owner: string | undefined, personIds: Id<"persons">[], shared: boolean, part: string | undefined, desired?: StoragePart,
) {
  const existing = owner && desired ? await ctx.db.query("personStorageBlobs").withIndex("by_owner_identity", q =>
    q.eq("vaultOwnerId", owner).eq("identity", desired.identity)).unique() : null;
  let blobId = existing?._id;
  shared = part === "file" && shared;
  if (current?.blobId === blobId && current) {
    const before = new Set(current.personIds), after = new Set(personIds);
    const removed = current.personIds.filter(id => !after.has(id) || current.shared !== shared);
    const added = personIds.filter(id => !before.has(id) || current.shared !== shared);
    if (removed.length || added.length) {
      // Only one bounded set of memberships is written in a transaction.
      const removePage = removed.slice(0, BATCH);
      const removeSet = new Set(removePage);
      const paired = removed.length <= BATCH ? added.filter(id => removeSet.has(id)) : [];
      const addPage = [...paired, ...added.filter(id => !before.has(id)).slice(0, BATCH - removePage.length)];
      await changeLinks(ctx, current.blobId, 0, removePage, addPage, current.shared, shared);
      const applied = [...current.personIds.filter(id => !removeSet.has(id)), ...addPage];
      await ctx.db.patch(current._id, { personIds: applied, shared: removed.length > BATCH ? current.shared : shared });
      if (removed.length > removePage.length || added.length > addPage.length) {
        await ctx.scheduler.runAfter(0, internal.personStorage.refreshMedia, { mediaIds: [mediaId] });
      }
    }
    return;
  }
  if (current) {
    const removed = current.personIds.slice(0, BATCH);
    if (current.personIds.length > BATCH) {
      await changeLinks(ctx, current.blobId, 0, removed, [], current.shared);
      await ctx.db.patch(current._id, { personIds: current.personIds.slice(BATCH) });
      await ctx.scheduler.runAfter(0, internal.personStorage.refreshMedia, { mediaIds: [mediaId] });
      return;
    }
    await changeLinks(ctx, current.blobId, -1, removed, [], current.shared);
    await ctx.db.delete(current._id);
  }
  if (!blobId && owner && desired) blobId = await ctx.db.insert("personStorageBlobs", {
    vaultOwnerId: owner, ...desired.metrics, identity: desired.identity, objectPart: desired.objectPart, media: 0, people: 0,
  });
  if (blobId) {
    const added = personIds.slice(0, Math.max(0, BATCH - (current?.personIds.length ?? 0)));
    await changeLinks(ctx, blobId, 1, [], added, false, shared);
    await ctx.db.insert("personStorageMedia", { mediaId, blobId, part, personIds: added, shared });
    if (personIds.length > added.length) await ctx.scheduler.runAfter(0, internal.personStorage.refreshMedia, { mediaIds: [mediaId] });
  }
}

const personRefreshArgs = v.object({ personId: v.id("persons"), cursor: v.optional(v.string()) });

async function refreshPersonMedia(ctx: MutationCtx, { personId, cursor }: Infer<typeof personRefreshArgs>) {
  const page = await ctx.db.query("mediaPeople").withIndex("by_person", q => q.eq("personId", personId))
    .paginate({ numItems: 4, cursor: cursor ?? null });
  for (const link of page.page) await syncMedia(ctx, link.mediaId, await ctx.db.get(link.mediaId));
  if (!page.isDone) await ctx.scheduler.runAfter(0, internal.personStorage.refreshPersonMediaPage, {
    personId, cursor: page.continueCursor,
  });
}

export const refreshPersonMediaPage = internalMutation({
  args: personRefreshArgs,
  handler: refreshPersonMedia,
});

function mediaChanged(before: Media | null, after: Media | null) {
  if (!activeMedia(before)) return activeMedia(after);
  if (!activeMedia(after)) return true;
  const fields = ["vaultOwnerId", "personIds", "storageId", "b2Original", "b2Renditions", "externalOriginal", "sharedBlobOfMediaId"] as const;
  return fields.some(key => JSON.stringify(before[key]) !== JSON.stringify(after[key]));
}

export async function applyPersonStorageChanges(ctx: MutationCtx, changes: ExplorerChange[], defer = false) {
  const mediaIds = new Set<Id<"media">>();
  const deferredMediaIds = new Set<Id<"media">>();
  const peopleIds = new Set<Id<"persons">>();
  for (const { table, before, after } of changes) {
    if (table === "media" && mediaChanged(before, after)) {
      const ids = defer || Math.max(before?.personIds.length ?? 0, after?.personIds.length ?? 0) > BATCH
        ? deferredMediaIds : mediaIds;
      if (after?.sharedBlobOfMediaId) ids.add(after.sharedBlobOfMediaId);
      ids.add((after ?? before)._id);
    }
    // Guest retagging includes its media changes in this same transaction.
    if (!defer && table === "persons" && before && (!after || before.archivedAt !== after.archivedAt || before.vaultOwnerId !== after.vaultOwnerId)) {
      peopleIds.add((before as Person)._id);
    }
  }
  for (const id of mediaIds) {
    deferredMediaIds.delete(id);
    await syncMedia(ctx, id, await ctx.db.get(id));
  }
  const pending = [...deferredMediaIds];
  for (let i = 0; i < pending.length; i += 4) await ctx.scheduler.runAfter(0, internal.personStorage.refreshMedia, { mediaIds: pending.slice(i, i + 4) });
  for (const personId of peopleIds) {
    const links = await ctx.db.query("mediaPeople").withIndex("by_person", q => q.eq("personId", personId)).take(5);
    if (links.length > 4) await ctx.scheduler.runAfter(0, internal.personStorage.refreshPersonMediaPage, { personId });
    else for (const link of links) await syncMedia(ctx, link.mediaId, await ctx.db.get(link.mediaId));
  }
}

export const refreshMedia = internalMutation({
  args: { mediaIds: v.array(v.id("media")) },
  handler: async (ctx, args) => {
    for (const id of args.mediaIds.slice(0, 4)) await syncMedia(ctx, id, await ctx.db.get(id));
  },
});

/** Replay-safe migration. Media establishes every membership before walking people. */
export const backfillPersonStorageRows = internalMutation({
  args: { schedule: v.optional(v.boolean()) },
  handler: async (ctx, { schedule }): Promise<{ done: boolean }> => {
    const read = (table: string) => ctx.db.query("searchBuildState").withIndex("by_table", q => q.eq("table", table)).unique();
    const state = await read(BACKFILL);
    if (state?.complete) {
      const objects = await read(PERSON_STORAGE_OBJECT_BACKFILL);
      if (objects?.complete) return { done: true };
      const page = await ctx.db.query("media").paginate({ numItems: 4, cursor: objects?.cursor ?? null });
      for (const row of page.page) await syncMedia(ctx, row._id, row);
      const value = { table: PERSON_STORAGE_OBJECT_BACKFILL, cursor: page.continueCursor, complete: page.isDone };
      if (objects) await ctx.db.replace(objects._id, value);
      else await ctx.db.insert("searchBuildState", value);
      if (schedule && !page.isDone) await ctx.scheduler.runAfter(0, internal.personStorage.backfillPersonStorageRows, { schedule });
      return { done: page.isDone };
    }
    const media = await read("personStorageMedia");
    if (!media?.complete) {
      const page = await ctx.db.query("media").paginate({ numItems: 4, cursor: media?.cursor ?? null });
      for (const row of page.page) {
        await syncMediaPeople(ctx, row._id);
        await syncMediaObjectRefs(ctx, row._id, row);
        await syncMedia(ctx, row._id, row);
      }
      const value = { table: "personStorageMedia", cursor: page.continueCursor, complete: page.isDone };
      if (media) await ctx.db.replace(media._id, value);
      else await ctx.db.insert("searchBuildState", value);
      if (schedule) await ctx.scheduler.runAfter(0, internal.personStorage.backfillPersonStorageRows, { schedule });
      return { done: false };
    }
    const page = await ctx.db.query("persons").paginate({ numItems: 64, cursor: state?.cursor ?? null });
    for (const person of page.page) {
      if (person.archivedAt !== undefined) {
        const link = await ctx.db.query("personStorageRows").withIndex("by_person", q => q.eq("personId", person._id)).first();
        if (link) await ctx.scheduler.runAfter(0, internal.personStorage.refreshPersonMediaPage, { personId: person._id });
      }
    }
    const value = { table: BACKFILL, cursor: page.continueCursor, complete: page.isDone };
    if (state) await ctx.db.replace(state._id, value);
    else await ctx.db.insert("searchBuildState", value);
    if (schedule && !page.isDone) await ctx.scheduler.runAfter(0, internal.personStorage.backfillPersonStorageRows, { schedule });
    return { done: page.isDone };
  },
});
