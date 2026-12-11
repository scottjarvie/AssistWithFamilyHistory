import { z } from "zod";

export const hasPersonName = (name: { given: string; surname?: string }) =>
  Boolean(name.given.trim() || name.surname?.trim());

const candidatePid = z.string().trim().min(1).max(32).regex(/^[A-Za-z0-9_-]+$/);
export const duplicateCandidatePidsSchema = z.array(z.union([
  candidatePid,
  z.object({ fsId: candidatePid, note: z.string().trim().max(500).optional() }).strict(),
])).max(30);

export type DuplicateCandidatePid = { fsId: string; note?: string };

export function mergeDuplicateCandidatePids(
  existing: readonly DuplicateCandidatePid[],
  incoming: readonly (string | DuplicateCandidatePid)[],
): DuplicateCandidatePid[] {
  const byPid = new Map<string, DuplicateCandidatePid>();
  for (const candidate of [...existing, ...incoming]) {
    const fsId = (typeof candidate === "string" ? candidate : candidate.fsId).toUpperCase();
    const note = typeof candidate === "string" ? undefined : candidate.note;
    if (!byPid.has(fsId)) byPid.set(fsId, { fsId, ...(note ? { note } : {}) });
    else if (note && !byPid.get(fsId)?.note) byPid.set(fsId, { fsId, note });
  }
  return [...byPid.values()];
}
