import { v, type Infer } from "convex/values";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { internalMutation, type MutationCtx } from "./_generated/server";
import type { ExplorerChange } from "./peopleExplorer";
import { syncMediaPeople } from "./peopleExplorer";
import { b2ObjectIdentity, mediaB2Objects, syncMediaObjectRefs, viewingCopyBytes } from "./lib/mediaFootprint";
import { blobStorageFields, personStorageFields } from "./lib/personStorageFields";

const BATCH = 31;
const BACKFILL = "personStorageRows";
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
  // Shares can be fractional. Close out sums when the last file leaves.
  return result.fileCount > 0 ? result : { ...zero };
}

async function applyPersonDelta(
  ctx: MutationCtx, vaultOwnerId: string, personId: Id<"persons">, next: Metrics | undefined, prior: Metrics | undefined,
) {
  if (metricKeys.every(key => (next?.[key] ?? 0) === (prior?.[key] ?? 0))) return;
  const current = await ctx.db.query("personStorageRows").withIndex("by_person", q => q.eq("personId", personId))
    .filter(q => q.eq(q.field("vaultOwnerId"), vaultOwnerId)).unique();
  const metrics = adjust(current, next, prior);
  const peopleDelta = Number(metrics.fileCount > 0) - Number(Boolean(current));
  if (metrics.fileCount > 0) {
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
    fileCount: link.files, sharedFileCount: blob.people > 1 || blob.media > 1 ? link.files : link.sharedFiles,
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

async function describeBlob(ctx: MutationCtx, row: Media): Promise<{ identity: string; metrics: BlobMetrics } | null> {
  const file = row.storageId ? await ctx.db.system.get(row.storageId) : null;
  const physicalKeys = mediaB2Objects(row).filter(entry => entry.kind !== "retained")
    .map(({ object }) => b2ObjectIdentity(object)).sort();
  if (row.storageId && file) physicalKeys.push(String(row.storageId));
  if (!physicalKeys.length && !row.externalOriginal) return null;
  const identity = JSON.stringify(physicalKeys.length ? physicalKeys : ["external", row.sharedBlobOfMediaId ?? row._id]);
  return { identity, metrics: {
    originalBytes: row.b2Original?.sizeBytes ?? 0,
    viewingCopyBytes: viewingCopyBytes(row),
    convexBytes: file?.size ?? 0,
    externalOriginalCount: row.externalOriginal ? 1 : 0,
    externalOriginalSavedBytes: row.externalOriginal?.sizeBytes ?? 0,
  } };
}

async function syncMedia(ctx: MutationCtx, mediaId: Id<"media">, row: Media | null) {
  const current = await ctx.db.query("personStorageMedia").withIndex("by_media", q => q.eq("mediaId", mediaId)).unique();
  let blobId: Id<"personStorageBlobs"> | undefined;
  let createBlob: Awaited<ReturnType<typeof describeBlob>> = null;
  let personIds: Id<"persons">[] = [];
  if (activeMedia(row)) {
    const blob = await describeBlob(ctx, row);
    if (blob) {
      const owner = row.vaultOwnerId;
      const existing = await ctx.db.query("personStorageBlobs").withIndex("by_owner_identity", q =>
        q.eq("vaultOwnerId", owner).eq("identity", blob.identity)).unique();
      blobId = existing?._id;
      if (!existing) createBlob = blob;
      const people = await Promise.all([...new Set(row.personIds)].map(id => ctx.db.get(id)));
      personIds = people.filter(person => person?.vaultOwnerId === owner && person.archivedAt === undefined).map(person => person!._id);
    }
  }
  const shared = Boolean(row?.sharedBlobOfMediaId);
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
  if (createBlob && row?.vaultOwnerId) blobId = await ctx.db.insert("personStorageBlobs", {
    vaultOwnerId: row.vaultOwnerId, ...createBlob.metrics, identity: createBlob.identity, media: 0, people: 0,
  });
  if (blobId) {
    const added = personIds.slice(0, Math.max(0, BATCH - (current?.personIds.length ?? 0)));
    await changeLinks(ctx, blobId, 1, [], added, false, shared);
    await ctx.db.insert("personStorageMedia", { mediaId, blobId, personIds: added, shared });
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
    if (state?.complete) return { done: true };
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
