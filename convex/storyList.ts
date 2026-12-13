import { getDocumentSize, v } from "convex/values";
import { internal } from "./_generated/api";
import { internalQuery, type ActionCtx, type MutationCtx, type QueryCtx } from "./_generated/server";
import type { Doc, Id } from "./_generated/dataModel";
import type { StoryListFacts } from "../lib/vault/peopleExplorerValidator";
import { countFacets, LIST_SCAN, matchesFacets, openList, orderRows, scanList, type FacetCounts, type ListSummary } from "../lib/collections/serverList";
import { sortKey } from "../lib/collections/nameOrder";
import { readListPage } from "./listOrders";
import { listReady } from "./listCounters";
import { loadStoryPeople } from "./storyFacts";
import { buildStoryIndexRow, ownerJobPending, projectedStoryIndexRow, STORY_PAGE, type VaultSnapshot } from "./vault";
import { normalizeVaultOwnerId } from "./vaultCore";

type Writer = { db: MutationCtx["db"] };
type ListStory = Pick<Doc<"stories">, "_id" | "_creationTime" | "title" | "type" | "status" | "updatedAt" | "personId">;

export const storyStatus = v.union(v.literal("draft"), v.literal("review"), v.literal("published"));
export const storyWorkflow = v.union(v.literal("needs_genealogy_evidence"), v.literal("needs_context_research"), v.literal("ready_to_draft"), v.literal("ready_to_review"), v.literal("published"));
const storySort = v.union(v.literal("title"), v.literal("person"), v.literal("kind"), v.literal("status"), v.literal("sources"), v.literal("places"), v.literal("context"), v.literal("ready"), v.literal("warnings"));
export const storyListArgs = {
  q: v.optional(v.string()), status: v.optional(storyStatus), workflow: v.optional(storyWorkflow),
  sort: v.optional(storySort), descending: v.optional(v.boolean()),
};
export type StoryListArgs = {
  q?: string; status?: typeof storyStatus.type; workflow?: typeof storyWorkflow.type;
  sort?: typeof storySort.type; descending?: boolean;
};

/** The one warning that belongs to the story rather than its person. */
const draftWarning = (status: string) => status === "draft" ? 1 : 0;
/** Person-level facts only, so one person's facts serve every story about them. */
function factsOf(row: ReturnType<typeof buildStoryIndexRow>): StoryListFacts {
  return {
    person: row.person?.displayName || "Unlinked story", workflow: row.storyWorkflow,
    sources: row.evidenceCount, places: row.placeCount, context: row.contextReportCount,
    ready: row.readiness?.completionPercent ?? 0, warnings: row.publishWarnings.length - draftWarning(row.status),
  };
}
/** Undefined while the person's projection cannot answer. The reader then asks the source records. */
function projectedFacts(story: Doc<"stories">, score: Doc<"personScoreRows"> | null | undefined) {
  if (!story.personId) return factsOf(buildStoryIndexRow(NO_RECORDS, story));
  const row = projectedStoryIndexRow(story, score ?? undefined);
  return "person" in row ? factsOf(row) : undefined;
}
const NO_RECORDS: VaultSnapshot = {
  people: [], relationships: [], events: [], personEvents: [], places: [], sources: [], citations: [], citationLinks: [],
  sourceFacts: [], media: [], contextItems: [], importRuns: [], researchTasks: [], researchLog: [], documents: [], stories: [],
  storyReviewEvents: [], historicalContext: [], researchChecks: [], provisionalRelatives: [],
};

const scoreFor = (ctx: Pick<QueryCtx, "db">, personId: string) =>
  ctx.db.query("personScoreRows").withIndex("by_record", q => q.eq("recordId", personId)).unique();

/** Called for every stories write, and by the backfill. `story` is null once deleted. */
export async function syncStoryRow(ctx: Writer, id: string, story: Doc<"stories"> | null) {
  const storyId = ctx.db.normalizeId("stories", id);
  if (!storyId) return;
  const old = await ctx.db.query("storyListRows").withIndex("by_story", q => q.eq("storyId", storyId)).unique();
  if (!story?.vaultOwnerId || story.archivedAt !== undefined) {
    if (old) await ctx.db.delete(old._id);
    return;
  }
  // A story changing vaults waits for its person's rebuild in the new vault.
  const moved = old && old.vaultOwnerId !== story.vaultOwnerId;
  const facts = projectedFacts(story, story.personId && !moved ? await scoreFor(ctx, story.personId) : null);
  const value = {
    storyId, vaultOwnerId: story.vaultOwnerId, ...(story.personId ? { personId: story.personId } : {}),
    title: story.title, kind: story.type, status: story.status,
    updatedAt: story.updatedAt, storyCreated: story._creationTime, ...(facts ? { facts } : {}),
  };
  if (old) await ctx.db.replace(old._id, value); else await ctx.db.insert("storyListRows", value);
}
/** Split so a budgeted caller can finish every read before its first write. */
export const personStoryRows = (ctx: Writer, personId: string) => {
  const id = ctx.db.normalizeId("persons", personId);
  return id ? ctx.db.query("storyListRows").withIndex("by_person", q => q.eq("personId", id)).collect() : Promise.resolve([]);
};
export async function writeStoryFacts(ctx: Writer, rows: Doc<"storyListRows">[], score: Doc<"personScoreRows"> | null) {
  for (const row of rows) {
    const facts = score ? projectedFacts({ _id: row.storyId, personId: row.personId, vaultOwnerId: row.vaultOwnerId, title: row.title, status: row.status } as Doc<"stories">, score) : undefined;
    if (JSON.stringify(facts) !== JSON.stringify(row.facts)) await ctx.db.patch(row._id, { facts });
  }
}

type ScannedStory = { id: Id<"stories">; personId?: Id<"persons">; title: string; kind: string; status: string; facts?: StoryListFacts };
const scanned = (story: ListStory, facts?: StoryListFacts): ScannedStory => ({
  id: story._id, ...(story.personId ? { personId: story.personId } : {}), title: story.title, kind: story.type, status: story.status,
  ...(facts ? { facts } : {}),
});
const PENDING_PEOPLE = 4_000;
/** A queued or failed refresh makes a person's saved facts unknown, not merely old. */
async function unsettledPeople(ctx: Pick<QueryCtx, "db">, owner: string): Promise<(personId: string) => boolean> {
  if (await ownerJobPending(ctx, owner)) return () => true;
  const pending = await ctx.db.query("peopleExplorerPending").withIndex("by_owner", q => q.eq("vaultOwnerId", owner)).take(PENDING_PEOPLE + 1);
  if (pending.length > PENDING_PEOPLE) return () => true;
  const people = new Set<string>(pending.map(row => row.personId));
  return personId => people.has(personId);
}
/** One bounded index page of the vault's active stories, without their text. */
export const scan = internalQuery({
  args: { vaultOwnerId: v.string(), cursor: v.union(v.string(), v.null()), rows: v.number(), reverse: v.optional(v.boolean()) },
  handler: async (ctx, args) => {
    const owner = normalizeVaultOwnerId(args.vaultOwnerId), unsettled = await unsettledPeople(ctx, owner), order = args.reverse ? "asc" : "desc";
    const at = { cursor: args.cursor, maximumBytesRead: LIST_SCAN.pageBytes };
    if (await listReady(ctx, "stories")) {
      const result = await ctx.db.query("storyListRows").withIndex("by_owner_updated", q => q.eq("vaultOwnerId", owner)).order(order)
        .paginate({ ...at, numItems: args.rows });
      return { bytes: result.page.reduce((n, row) => n + getDocumentSize(row), 0), scanned: result.page.length, continueCursor: result.continueCursor, isDone: result.isDone, rows: result.page.map(row => scanned(
        { _id: row.storyId, _creationTime: row.storyCreated, title: row.title, type: row.kind as ListStory["type"], status: row.status, updatedAt: row.updatedAt, personId: row.personId },
        row.personId && unsettled(row.personId) ? undefined : row.facts)) };
    }
    // Until the read model is built, read the stories themselves.
    const result = await ctx.db.query("stories").withIndex("by_owner_updated", q => q.eq("vaultOwnerId", owner).eq("archivedAt", undefined)).order(order)
      .paginate({ ...at, numItems: Math.min(args.rows, 100) });
    const people = new Set(result.page.flatMap(story => story.personId && !unsettled(story.personId) ? [story.personId] : []));
    const scores = new Map(await Promise.all([...people].map(async id => [id, await scoreFor(ctx, id)] as const)));
    return { bytes: result.page.reduce((n, row) => n + getDocumentSize(row), 0), scanned: result.page.length, continueCursor: result.continueCursor, isDone: result.isDone,
      rows: result.page.map(story => scanned(story, projectedFacts(story, story.personId && scores.get(story.personId)))) };
  },
});
/** Stories already chosen for one page, in full. Ownership is checked here, not trusted from the list. */
export const records = internalQuery({
  args: { vaultOwnerId: v.string(), ids: v.array(v.id("stories")) },
  handler: async (ctx, args): Promise<Doc<"stories">[]> => {
    const owner = normalizeVaultOwnerId(args.vaultOwnerId);
    return (await Promise.all(args.ids.slice(0, STORY_PAGE).map(id => ctx.db.get(id))))
      .filter((story): story is Doc<"stories"> => !!story && story.archivedAt === undefined && normalizeVaultOwnerId(story.vaultOwnerId) === owner);
  },
});
const BODY_BATCH = 200;
/** Which of these stories contain the text. Stops before the read limit; `checked` says how far it got. */
export const matchBodies = internalQuery({
  args: { vaultOwnerId: v.string(), needle: v.string(), stories: v.array(v.object({ id: v.id("stories"), lead: v.string() })) },
  handler: async (ctx, args) => {
    const owner = normalizeVaultOwnerId(args.vaultOwnerId), found: Id<"stories">[] = [];
    let checked = 0, bytes = 0;
    for (const { id, lead } of args.stories.slice(0, BODY_BATCH)) {
      if (bytes >= LIST_SCAN.pageBytes) break;
      const story = await ctx.db.get(id);
      checked++;
      if (story) bytes += getDocumentSize(story);
      if (!story || story.archivedAt !== undefined || normalizeVaultOwnerId(story.vaultOwnerId) !== owner) continue;
      if (`${lead}${story.content}`.toLowerCase().includes(args.needle)) found.push(id);
    }
    return { found, checked };
  },
});

/** The most one request does before the list continues in another part. */
export const STORY_LIMITS = {
  /** People whose facts have to be read from source records. */ people: 500,
  /** Stories whose text is searched. */ bodies: 4_000,
};
export type StoryListSummary = ListSummary & {
  /** A facet is left out when its counts could not be proven. */ facets: FacetCounts;
  /** Every active story read so far, ignoring search and filters. */ collectionTotal: number;
};
type StoryRow = ReturnType<typeof buildStoryIndexRow>;
type SavedStory = { id: Id<"stories">; status: string; workflow?: string };
const isPlainStoryList = (args: StoryListArgs) => !args.q?.trim() && !args.status && !args.workflow && !args.sort && !args.descending;

/** Search, filter, sort and count across every story. `vaultOwnerId` must already be authorized. */
export async function readStoryList(ctx: Pick<ActionCtx, "runQuery" | "runMutation">, vaultOwnerId: string, args: StoryListArgs & { cursor?: string | null }, limit: number): Promise<StoryListSummary & { page: StoryRow[] }> {
  const needle = args.q?.trim().toLowerCase() || undefined;
  const scope = ["stories", vaultOwnerId, needle, args.status, args.workflow, args.sort, !!args.descending], from = openList(args.cursor, scope);
  const selected = { status: args.status, workflow: args.workflow };
  return readListPage<SavedStory, StoryRow>(ctx, {
    vaultOwnerId, scope, position: from, mode: "stories", limit,
    open: async start => {
      const facts = new Map<string, StoryListFacts>();
      const missing = (rows: ScannedStory[]) => new Set<string>(rows.flatMap(row => !row.facts && row.personId && !facts.has(row.personId) ? [row.personId] : []));
      const resolve = async (people: Set<string>) => {
        const queue = [...people];
        for (let i = 0; i < queue.length; i += 100) {
          const ids = queue.slice(i, i + 100), rowFor = await loadStoryPeople(ctx, vaultOwnerId, ids);
          for (const personId of ids) facts.set(personId, factsOf(rowFor({ personId, status: "review" } as Doc<"stories">)));
        }
      };
      const factsFor = (row: ScannedStory) => row.facts ?? (row.personId ? facts.get(row.personId) : undefined);
      // These choices cannot be answered without every person's facts, so reading stops where the facts do.
      const needsFacts = !!needle || !!args.workflow || (!!args.sort && !["title", "kind", "status"].includes(args.sort));
      const hits = new Set<string>();
      let bodies = 0;
      const scan = await scanList(async cursor => {
        const read = (rows: number) => ctx.runQuery(internal.storyList.scan, { vaultOwnerId, cursor, rows, reverse: !args.sort && !!args.descending });
        let page = await read(needle ? Math.min(LIST_SCAN.pageRows, STORY_LIMITS.bodies - bodies) : LIST_SCAN.pageRows);
        if (!needsFacts) return page;
        const left = STORY_LIMITS.people - facts.size;
        if (missing(page.rows).size > left) page = await read(left); // No more stories than people still allowed.
        await resolve(missing(page.rows));
        if (!needle) return page;
        const rest: { id: Id<"stories">; lead: string }[] = [];
        for (const row of page.rows) {
          const lead = `${row.title} ${factsFor(row)?.person ?? ""} `;
          if (lead.toLowerCase().includes(needle)) hits.add(row.id); else rest.push({ id: row.id, lead });
        }
        for (let at = 0; at < rest.length;) {
          const result = await ctx.runQuery(internal.storyList.matchBodies, { vaultOwnerId, needle, stories: rest.slice(at, at + BODY_BATCH) });
          for (const id of result.found) hits.add(id);
          at += result.checked;
        }
        bodies += rest.length;
        return page;
      }, start, () => facts.size >= STORY_LIMITS.people || bodies >= STORY_LIMITS.bodies);
      const stories = scan.pages.flatMap(page => page.rows);
      if (!needsFacts && missing(stories).size <= STORY_LIMITS.people) await resolve(missing(stories));
      const rows = stories.map(story => ({ ...story, facts: factsFor(story) })), known = rows.every(row => row.facts);
      const sortValue = (row: typeof rows[number], key: NonNullable<StoryListArgs["sort"]>) => {
        if (key === "title" || key === "kind" || key === "status") return sortKey(row[key]);
        if (key === "person") return sortKey(row.facts!.person);
        return row.facts![key] + (key === "warnings" ? draftWarning(row.status) : 0);
      };
      const searched = rows.filter(row => (!needle || hits.has(row.id)) && (!needsFacts || row.facts)).map(row => ({
        id: row.id, status: row.status, workflow: row.facts?.workflow,
        facets: { status: [row.status], workflow: row.facts ? [row.facts.workflow] : [] },
        ...(args.sort ? { sort: sortValue(row, args.sort) } : {}),
      }));
      const ordered = orderRows(searched.filter(row => matchesFacets(row.facets, selected)), { sorted: !!args.sort, descending: !!args.descending });
      return {
        scanned: scan.scanned, next: scan.next, updating: needsFacts && !known,
        facets: countFacets(searched, known ? ["status", "workflow"] : ["status"], selected),
        rows: ordered.map(({ id, status, workflow }) => ({ id, status, workflow })),
      };
    },
    show: async (saved, facets) => {
      const storyIds = saved.map(row => row.id);
      // The first plain page usually fits a single range read. An edit or a byte
      // boundary can separate it from the saved order, in which case use the ids.
      const first = !from && isPlainStoryList(args) ? await ctx.runQuery(internal.vault.getStoriesIndex, { vaultOwnerId }) : null;
      const result = first && first.page.length === saved.length && first.page.every((row, i) =>
        ("storyId" in row ? row.storyId : row._id) === storyIds[i]) ? first
        : await ctx.runQuery(internal.vault.getStoriesIndex, { vaultOwnerId, storyIds });
      const missing = result.page.flatMap(entry => "storyId" in entry ? [entry.storyId] : []);
      const stories = missing.length ? await ctx.runQuery(internal.storyList.records, { vaultOwnerId, ids: missing }) : [];
      const rowFor = await loadStoryPeople(ctx, vaultOwnerId, [...new Set(stories.flatMap(story => story.personId ? [story.personId] : []))]);
      const live = new Map(stories.map(story => [story._id, rowFor(story)]));
      for (const entry of result.page) if (!("storyId" in entry)) live.set(entry._id, entry);
      const page: StoryRow[] = [];
      for (const old of saved) {
        const row = live.get(old.id);
        const hit = row && (!needle || `${row.title} ${row.person?.displayName || "Unlinked story"} ${row.content}`.toLowerCase().includes(needle));
        const status = hit && (!args.workflow || row.storyWorkflow === args.workflow);
        const workflow = hit && (!args.status || row.status === args.status);
        if (status && workflow) page.push(row);
        for (const key of ["status", "workflow"] as const) {
          const before = old[key], after = key === "status" ? status && row.status : workflow && row.storyWorkflow;
          const counts = facets[key];
          if (!counts || before === after) continue;
          if (before) counts[before] = Math.max(0, (counts[before] ?? 0) - 1);
          if (after) counts[after] = (counts[after] ?? 0) + 1;
        }
      }
      return { page, checked: saved.length, removed: saved.length - live.size };
    },
  });
}
