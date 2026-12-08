/**
 * Build a collection filter URL. `typedQuery` is the live text in the search
 * box: when given, it wins over the committed `query`, so choosing or removing
 * a facet never throws away a search the person has typed but not submitted.
 * A `q` in `patch` (removing the search chip) still overrides both.
 */
export function collectionFilterHref(
  path: string,
  query: string,
  values: Record<string, string>,
  patch: Record<string, string>,
  typedQuery?: string,
) {
  const q = typedQuery === undefined ? query : typedQuery.trim();
  const search = new URLSearchParams(Object.entries({ q, ...values, ...patch }).filter(([, value]) => value));
  return path + (search.size ? `?${search}` : "");
}
