import { getDocumentSize, v, type Infer } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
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
      .filter(q => q.eq(q.field("archivedAt"), undefined))
      .paginate({ cursor, numItems: LIST_SCAN.pageRows, maximumBytesRead: LIST_SCAN.pageBytes });
    const project = compact[table] as (row: Doc<"persons">) => unknown;
    return {
      bytes: result.page.reduce((n, row) => n + getDocumentSize(row), 0), scanned: result.page.length, continueCursor: result.continueCursor, isDone: result.isDone,
      rows: result.page.filter(row => row.archivedAt === undefined).map(project),
    };
  },
});

/** Every active record of one table. A source table is always read to its end: a cut-off table would hide people. */
export async function eachRecord<T extends RecordTable>(ctx: Pick<ActionCtx, "runQuery">, vaultOwnerId: string, table: T, visit: (row: Compact[T]) => void) {
  for (let cursor: string | null = null; ;) {
    const page: { rows: unknown[]; continueCursor: string; isDone: boolean } = await ctx.runQuery(internal.peopleRecords.read, { vaultOwnerId, table, cursor });
    for (const row of page.rows) visit(row as Compact[T]);
    if (page.isDone) return;
    cursor = page.continueCursor;
  }
}
/** The fields of these people as they are now, loaded again by id. A person who was archived, moved, no longer
 * has this status, or no longer matches the search is left out. Records can be large, so `checked` says how many
 * ids the answer covers, and `removed` counts those no longer active in this vault. */
export const people = internalQuery({
  args: { vaultOwnerId: v.string(), ids: v.array(v.string()), researchStatus: v.optional(v.string()), needle: v.optional(v.string()) },
  handler: async (ctx, { vaultOwnerId, ids, researchStatus, needle }) => {
    const owner = normalizeVaultOwnerId(vaultOwnerId), page: ReturnType<typeof personFields>[] = [];
    const search = needle?.trim().toLowerCase() || undefined;
    const visible = <T extends { vaultOwnerId?: string; archivedAt?: number }>(row: T | null): row is T =>
      !!row && row.vaultOwnerId === owner && row.archivedAt === undefined;
    const places = new Map<Id<"places">, Doc<"places"> | null>();
    let bytes = 0, checked = 0, removed = 0;
    const getPlace = async (id: Id<"places">) => {
      if (places.has(id)) return places.get(id)!;
      const place = await ctx.db.get(id);
      if (place) bytes += getDocumentSize(place);
      places.set(id, place);
      return place;
    };
    const matchesSearch = async (person: Doc<"persons">, query: string) => {
      const base = personText(person);
      if (base.toLowerCase().includes(query)) return true;
      const seen = new Set<Id<"places">>(), keyPlaces: string[] = [];
      const addPlace = async (id?: Id<"places">) => {
        if (!id || seen.has(id) || keyPlaces.length >= 2) return;
        seen.add(id);
        const place = await getPlace(id);
        if (visible(place)) keyPlaces.push(place.fullName || place.name);
      };
      await addPlace(person.birth?.place?.placeId);
      await addPlace(person.death?.place?.placeId);
      if (keyPlaces.length < 2) {
        for await (const link of ctx.db.query("personEvents").withIndex("by_person", q => q.eq("personId", person._id))) {
          bytes += getDocumentSize(link);
          if (!visible(link)) continue;
          const event = await ctx.db.get(link.eventId);
          if (event) bytes += getDocumentSize(event);
          if (!visible(event)) continue;
          await addPlace(event.place?.placeId);
          if (keyPlaces.length >= 2) break;
        }
      }
      return [base, ...keyPlaces].join(" ").toLowerCase().includes(query);
    };
    while (checked < ids.length && bytes < LIST_SCAN.pageBytes) {
      const group = ids.slice(checked, checked + 5);
      const loaded = await Promise.all(group.map(value => {
        const id = ctx.db.normalizeId("persons", value);
        return id ? ctx.db.get(id) : Promise.resolve(null);
      }));
      for (const person of loaded) {
        if (person) bytes += getDocumentSize(person);
        if (!visible(person)) removed++;
        else if ((!researchStatus || person.researchStatus === researchStatus) && (!search || await matchesSearch(person, search)))
          page.push(personFields(person));
        checked++;
        if (bytes >= LIST_SCAN.pageBytes) break;
      }
    }
    return { page, checked, removed };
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
  const load = async <T extends RecordTable>(table: T): Promise<Compact[T][]> => {
    const rows: Compact[T][] = [];
    await eachRecord(ctx, vaultOwnerId, table, row => { rows.push(row); });
    return rows;
  };
  const [scan, personEvents, events, places, citationLinks, citations, sources, documents, stories, importRuns, media] = await Promise.all([
    scanList(cursor => ctx.runQuery(internal.peopleRecords.read, { vaultOwnerId, table: "persons", cursor }), start), load("personEvents"), load("events"), load("places"), load("citationLinks"), load("citations"), load("sources"), load("documents"), load("stories"), load("importRuns"), load("media"),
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
