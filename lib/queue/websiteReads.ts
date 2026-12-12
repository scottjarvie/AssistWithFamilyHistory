import type { ConvexHttpClient } from "convex/browser";
import type { FunctionArgs } from "convex/server";
import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import type { QueueFilters, QueueSort } from "./viewFilters";

/** One translation from the address bar's filters to the server read, for first load and every refetch. */
export function websiteQueueListArgs(
  vaultOwnerId: string, filters: QueueFilters, paginationOpts: { numItems: number; cursor: string | null },
  order: { sort?: QueueSort; descending?: boolean } = {},
): FunctionArgs<typeof api.queue.listQueueItems> {
  type Args = FunctionArgs<typeof api.queue.listQueueItems>;
  return {
    vaultOwnerId, paginationOpts, ...order,
    state: (filters.state || undefined) as Args["state"], priority: (filters.priority || undefined) as Args["priority"],
    suggestions: filters.suggestions === "true", archived: filters.archived === "true",
    q: filters.q || undefined, condition: filters.condition || undefined, actor: filters.actor || undefined,
    doneThisWeek: filters.view === "done-week" || undefined,
  };
}

export function readWebsiteQueueList(client: ConvexHttpClient, args: FunctionArgs<typeof api.queue.listQueueItems>) {
  return client.action(api.queue.listQueueItems, args);
}

export function readWebsiteQueueDetail(client: ConvexHttpClient, args: FunctionArgs<typeof api.queue.getQueueItem>) {
  return client.action(api.queue.getQueueItem, args);
}

export async function loadInitialWebsiteQueue(client: ConvexHttpClient, vaultOwnerId: string, filters: QueueFilters) {
  const [list, detail] = await Promise.allSettled([
    readWebsiteQueueList(client, websiteQueueListArgs(vaultOwnerId, filters, { numItems: 25, cursor: null })),
    filters.item ? readWebsiteQueueDetail(client, {
      vaultOwnerId, queueItemId: filters.item as Id<"queueItems">,
      activityPagination: { numItems: 50, cursor: null },
    }) : null,
  ]);
  return {
    list: list.status === "fulfilled" ? list.value : null,
    detail: detail.status === "fulfilled" ? detail.value : null,
  };
}
