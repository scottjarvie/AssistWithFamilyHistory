import { v, type Infer } from "convex/values";
import type { Doc } from "./_generated/dataModel";
import { internal } from "./_generated/api";
import { internalQuery, type ActionCtx } from "./_generated/server";
import { LIST_SCAN, scanList } from "../lib/collections/serverList";
import type { PeopleExplorerPayload } from "../lib/vault/peopleExplorerValidator";
import { personFields, personOrderKey, personText } from "./peopleExplorer";
import { normalizeVaultOwnerId } from "./vaultCore";

/**
 * People rows built straight from the source records, for a deployment whose
 * People projection is not built yet. Each table is read one bounded page at a
 * time and reduced to the few fields a row needs, so story drafts and document
 * text never share a transaction with the rest of the vault.
 */
const recordTable = v.union(...(["persons", "personEvents", "events", "places", "citationLinks", "citations", "sources", "documents", "stories", "importRuns", "media"] as const).map(name => v.literal(name)));
type RecordTable = Infer<typeof recordTable>;

const compact = {
  persons: (row: Doc<"persons">) => ({
    id: String(row._id), key: row.fsId || String(row._id), fsId: row.fsId, orderKey: personOrderKey(row), text: personText(row), fields: personFields(row),
    places: [row.birth?.place?.placeId, row.death?.place?.placeId].flatMap(id => id ? [String(id)] : []),
  }),
  personEvents: (row: Doc<"personEvents">) => ({ person: String(row.personId), event: String(row.eventId) }),
  events: (row: Doc<"events">) => ({ id: String(row._id), place: row.place?.placeId && String(row.place.placeId) }),
  places: (row: Doc<"places">) => ({ id: String(row._id), name: row.fullName || row.name }),
  citationLinks: (row: Doc<"citationLinks">) => ({ type: row.targetType, target: String(row.targetId), citation: String(row.citationId) }),
  citations: (row: Doc<"citations">) => ({ id: String(row._id), source: String(row.sourceId) }),
  sources: (row: Doc<"sources">) => ({ id: String(row._id) }),
  documents: (row: Doc<"documents">) => ({ key: String(row.personId) }),
  stories: (row: Doc<"stories">) => ({ person: row.personId && String(row.personId) }),
  importRuns: (row: Doc<"importRuns">) => ({ id: String(row._id), person: row.personId && String(row.personId), fsId: row.personFsId, importedAt: row.importedAt }),
  media: (row: Doc<"media">) => ({ people: [...new Set(row.personIds.map(String))] }),
};
type Compact = { [T in RecordTable]: ReturnType<(typeof compact)[T]> };

/** One bounded index page of one table. Archived rows and other vaults never leave this query. */
export const read = internalQuery({
  args: { vaultOwnerId: v.string(), table: recordTable, cursor: v.union(v.string(), v.null()) },
  handler: async (ctx, { vaultOwnerId, table, cursor }) => {
    // Every table here has the same `by_owner` index; its order is creation order.
    const result = await ctx.db.query(table as "persons").withIndex("by_owner", q => q.eq("vaultOwnerId", normalizeVaultOwnerId(vaultOwnerId)))
      .paginate({ cursor, numItems: LIST_SCAN.pageRows, maximumBytesRead: LIST_SCAN.pageBytes });
    const project = compact[table] as (row: Doc<"persons">) => unknown;
    return {
      scanned: result.page.length, continueCursor: result.continueCursor, isDone: result.isDone,
      rows: result.page.filter(row => row.archivedAt === undefined).map(project),
    };
  },
});

const groupBy = <T, K>(rows: T[], keys: (row: T) => (K | undefined)[]) => {
  const groups = new Map<K, T[]>();
  for (const row of rows) for (const key of keys(row)) {
    if (key === undefined) continue;
    const group = groups.get(key);
    if (group) group.push(row); else groups.set(key, [row]);
  }
  return groups;
};

/** Active people, unordered, from `start` in the persons table up to the list limit. `scan.next` is where the rest begins.
 * Every other table is always read to its end: a cut-off one would miscount the people who are here. */
export async function readPeopleFromRecords(ctx: Pick<ActionCtx, "runQuery">, vaultOwnerId: string, start: string | null) {
  const pagesOf = (table: RecordTable, from: string | null, isFull?: (scanned: number) => boolean) =>
    scanList(cursor => ctx.runQuery(internal.peopleRecords.read, { vaultOwnerId, table, cursor }), from, isFull);
  const load = async <T extends RecordTable>(table: T): Promise<Compact[T][]> =>
    (await pagesOf(table, null, () => false)).pages.flatMap(page => page.rows) as Compact[T][];
  const [scan, personEvents, events, places, citationLinks, citations, sources, documents, stories, importRuns, media] = await Promise.all([
    pagesOf("persons", start), load("personEvents"), load("events"), load("places"), load("citationLinks"), load("citations"), load("sources"), load("documents"), load("stories"), load("importRuns"), load("media"),
  ]);
  const eventById = new Map(events.map(row => [row.id, row])), placeById = new Map(places.map(row => [row.id, row.name]));
  const activeSources = new Set(sources.map(row => row.id));
  const sourceByCitation = new Map(citations.flatMap(row => activeSources.has(row.source) ? [[row.id, row.source] as const] : []));
  const eventsByPerson = groupBy(personEvents, row => [row.person]);
  const linksByTarget = groupBy(citationLinks, row => [`${row.type}:${row.target}`]);
  const documentsByKey = groupBy(documents, row => [row.key]), storiesByPerson = groupBy(stories, row => [row.person]);
  const mediaByPerson = groupBy(media, row => row.people);
  const importsByPerson = groupBy(importRuns, row => [row.person]), importsByFsId = groupBy(importRuns, row => [row.fsId || undefined]);

  const people = (scan.pages.flatMap(page => page.rows) as Compact["persons"][]).map(person => {
    const lived = (eventsByPerson.get(person.id) ?? []).flatMap(link => eventById.get(link.event) ?? []);
    const keyPlaces = [...new Set([...person.places, ...lived.flatMap(event => event.place ?? [])])].flatMap(id => placeById.get(id) ?? []).slice(0, 2);
    const links = [`person:${person.id}`, ...lived.map(event => `event:${event.id}`)].flatMap(target => linksByTarget.get(target) ?? []);
    const imports = new Map([...importsByPerson.get(person.id) ?? [], ...(person.fsId ? importsByFsId.get(person.fsId) ?? [] : [])].map(run => [run.id, run.importedAt]));
    const payload: PeopleExplorerPayload = {
      ...person.fields,
      stats: {
        sources: new Set(links.flatMap(link => sourceByCitation.get(link.citation) ?? [])).size, memories: mediaByPerson.get(person.id)?.length ?? 0,
        documents: documentsByKey.get(person.key)?.length ?? 0, stories: storiesByPerson.get(person.id)?.length ?? 0, imports: imports.size,
      },
      latestImport: imports.size ? { importedAt: [...imports.values()].reduce((a, b) => Math.max(a, b)) } : null,
    };
    return { payload, orderKey: person.orderKey, text: [person.text, ...keyPlaces].join(" ").toLowerCase() };
  });
  return { people, scan };
}
