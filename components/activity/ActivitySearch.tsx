import { activitySorts, type ActivitySort } from "@/lib/activity/history";

export const activityField = "block min-h-11 w-full min-w-0 rounded-md border border-edge bg-card px-2 text-sm";

export function ActivitySearch({ query, setQuery, sort, setSort }: {
  query: string;
  setQuery: (value: string) => void;
  sort: ActivitySort;
  setSort: (value: ActivitySort) => void;
}) {
  return (
    <>
      <label className="min-w-0 text-sm max-sm:col-span-full">
        Search activity
        <input type="search" className={activityField} value={query} placeholder="Summary, person or model"
          onChange={event => setQuery(event.target.value)} />
      </label>
      <label className="min-w-0 text-sm">
        Sort by
        <select className={activityField} value={sort} onChange={event => setSort(event.target.value as ActivitySort)}>
          {activitySorts.map(option => <option key={option}>{option}</option>)}
        </select>
      </label>
    </>
  );
}
