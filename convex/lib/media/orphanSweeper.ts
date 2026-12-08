// assist-media-orphan-sweeper v1.0.0 sha256:a55d8aa3d35e49b92c17f5064e22592eee073ce8b8e158d81923cecaf84a1168
// Synced from assistwithlife shared/media/orphan-sweeper.ts. Do not edit here; change it upstream and re-sync.
/**
 * Assist family orphan-upload sweeper and versioned delete. Canonical copy:
 * assistwithlife; sync, do not fork.
 *
 * Pure planning. The site lists provider VERSIONS (never just keys: on a versioned
 * bucket a rewrite leaves the old bytes, GPS included, as an older version), passes
 * its sessions and committed manifests, and deletes exactly what the plan returns,
 * by key AND version id. Then it lists again and calls `confirmCleanup`.
 *
 * Invariants (each is a test):
 * - A version pinned in a committed manifest is never deleted by the sweeper.
 * - Nothing is deleted while its upload capability could still be used: an arriving
 *   session's bytes wait until expiry plus grace, so a slow PUT or a concurrent
 *   finish never loses a version a finisher is about to commit.
 * - Only keys under `private/v1/<env>/image/<ref>/` are ever planned; a listing
 *   that strays outside is ignored, never deleted.
 * - Deleting a media item removes every version of the original AND of every
 *   derived copy, found by construction from the original's key, not from the
 *   manifest (lazy copies may never have entered one) — unless the photo is in
 *   use elsewhere, in which case nothing goes and the reply says so.
 */
export const MEDIA_ORPHAN_SWEEPER_VERSION = "1.0.0";

/** Grace after a capability's expiry before its bytes are swept. */
export const ORPHAN_GRACE_MS = 60 * 60 * 1000;

export type ProviderVersion = Readonly<{ key: string; versionId: string; uploadedAt: number }>;
export type PinnedVersion = Readonly<{ key: string; versionId: string }>;

export type SweepSession = Readonly<{
  uploadId: string;
  /** The session's original key, `private/v1/<env>/image/<ref>/original`. */
  originalKey: string;
  state: "arriving" | "committed" | "failed" | "expired" | "canceled";
  expiresAt: number;
}>;

export type CommittedManifest = Readonly<{
  mediaId: string;
  originalKey: string;
  /** Every exact version the record serves: the original and each rendition. */
  pinned: readonly PinnedVersion[];
  /** "deleting" items are cleaned by planMediaDelete, not by the sweeper. */
  state?: "ready" | "deleting";
}>;

const ENVIRONMENTS = ["prod", "production", "dev", "development", "staging", "preview", "sandbox", "test"];
const REF = /^(?:[a-f0-9]{32}|[a-f0-9]{64}|[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12})$/i;

/** Same rule as renditions.ts `imageKeyPrefix`; a test holds the two equal. */
export function mediaKeyPrefix(originalKey: string): string | null {
  const parts = originalKey.split("/");
  const ok = parts.length === 6 && parts[0] === "private" && parts[1] === "v1" && ENVIRONMENTS.includes(parts[2]) &&
    parts[3] === "image" && REF.test(parts[4]) && parts[5] === "original";
  return ok ? parts.slice(0, 5).join("/") + "/" : null;
}

/** The media folder a listed key belongs to, or null if it is not a media key at all. */
function folderOf(key: string): string | null {
  const parts = key.split("/");
  if (parts.length !== 6 || !/^[a-z0-9][a-z0-9._-]{0,63}$/.test(parts[5])) return null;
  return mediaKeyPrefix([...parts.slice(0, 5), "original"].join("/"));
}

const versionId = ({ key, versionId }: PinnedVersion) => `${key}\u0000${versionId}`;

export type OrphanSweepPlan = Readonly<{
  /** Delete each by exact key and version id. */
  deleteVersions: ProviderVersion[];
  /** Arriving sessions past expiry + grace: mark expired, keep only content-free audit state. */
  expireSessions: string[];
  /** Counts for the sweep log, never content. */
  kept: { pinned: number; arriving: number; young: number; deleting: number; foreign: number };
}>;

/**
 * Plan one sweep pass. Idempotent: running it twice on the same inputs plans the
 * same deletes, and after they succeed plans none.
 */
export function planOrphanSweep({
  now, sessions, manifests, listing, graceMs = ORPHAN_GRACE_MS,
}: {
  now: number;
  sessions: readonly SweepSession[];
  manifests: readonly CommittedManifest[];
  listing: readonly ProviderVersion[];
  graceMs?: number;
}): OrphanSweepPlan {
  const pinned = new Set<string>();
  const deletingFolders = new Set<string>();
  for (const manifest of manifests) {
    const folder = mediaKeyPrefix(manifest.originalKey);
    if (!folder) continue;
    if (manifest.state === "deleting") deletingFolders.add(folder);
    for (const pin of manifest.pinned) pinned.add(versionId(pin));
  }
  // The latest moment any session's capability could still write into a folder.
  const liveUntil = new Map<string, number>();
  const expireSessions: string[] = [];
  for (const session of sessions) {
    const folder = mediaKeyPrefix(session.originalKey);
    if (!folder) continue;
    if (session.state === "arriving") {
      if (session.expiresAt + graceMs <= now) expireSessions.push(session.uploadId);
      liveUntil.set(folder, Math.max(liveUntil.get(folder) ?? -Infinity, session.expiresAt + graceMs));
    } else {
      // Committed, failed, expired and canceled sessions still protect a recent PUT
      // that raced the state change, until the same grace has passed.
      liveUntil.set(folder, Math.max(liveUntil.get(folder) ?? -Infinity, session.expiresAt + graceMs));
    }
  }

  const kept = { pinned: 0, arriving: 0, young: 0, deleting: 0, foreign: 0 };
  const deleteVersions: ProviderVersion[] = [];
  for (const version of listing) {
    const folder = folderOf(version.key);
    if (!folder) { kept.foreign += 1; continue; }
    if (pinned.has(versionId(version))) { kept.pinned += 1; continue; }
    if (deletingFolders.has(folder)) { kept.deleting += 1; continue; }
    if ((liveUntil.get(folder) ?? -Infinity) > now) { kept.arriving += 1; continue; }
    if (!(version.uploadedAt + graceMs <= now)) { kept.young += 1; continue; }
    deleteVersions.push(version);
  }
  return { deleteVersions, expireSessions, kept };
}

export type MediaDeletePlan =
  | Readonly<{ ok: true; deleteVersions: ProviderVersion[]; folder: string }>
  | Readonly<{ ok: false; reason: "in_use"; otherUses: number; message: string }>
  | Readonly<{ ok: false; reason: "invalid_key"; message: string }>;

/**
 * Plan "delete for good" for one media item. Mark the record `deleting` (which stops
 * every byte path, the AI batch included) in the same transaction that calls this.
 * Every version of every object in the folder goes: original, superseded retries,
 * rewritten older versions and lazily made copies.
 */
export function planMediaDelete({
  originalKey, listing, otherUses = 0,
}: {
  originalKey: string;
  listing: readonly ProviderVersion[];
  /** Other records that also file this photo. Any use keeps every byte. */
  otherUses?: number;
}): MediaDeletePlan {
  const folder = mediaKeyPrefix(originalKey);
  if (!folder) return { ok: false, reason: "invalid_key", message: "Not a media key; nothing was planned." };
  if (otherUses > 0) {
    return { ok: false, reason: "in_use", otherUses, message: `This photo is also filed in ${otherUses} other place(s), so it was kept.` };
  }
  return { ok: true, folder, deleteVersions: listing.filter((version) => folderOf(version.key) === folder) };
}

export type CleanupCheck =
  | Readonly<{ done: true }>
  | Readonly<{ done: false; remaining: ProviderVersion[]; message: string }>;

/**
 * After the deletes, list the folder's versions again. Anything still there keeps a
 * visible, retryable pending-cleanup record; only zero versions is done.
 */
export function confirmCleanup(
  plan: { deleteVersions: readonly ProviderVersion[]; folder?: string },
  listingAfter: readonly ProviderVersion[],
): CleanupCheck {
  // A media delete is done only when its whole folder is empty, including any version
  // that arrived after the plan; a sweep is done when its planned versions are gone.
  const planned = new Set(plan.deleteVersions.map(versionId));
  const remaining = listingAfter.filter((version) =>
    plan.folder ? folderOf(version.key) === plan.folder : planned.has(versionId(version)));
  return remaining.length === 0
    ? { done: true }
    : { done: false, remaining, message: `${remaining.length} stored version(s) are still present; cleanup will retry.` };
}

/** States in which no byte path may serve the item: owner view, share, export or AI batch. */
export const UNSERVABLE_MEDIA_STATES = ["deleting", "deleted"] as const;
export function isServable(state: string): boolean {
  return !(UNSERVABLE_MEDIA_STATES as readonly string[]).includes(state);
}
