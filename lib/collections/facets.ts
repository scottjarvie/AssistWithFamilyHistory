export type FacetDefinition<Row> = {
  key: string;
  label: string;
  options: { value: string; label: string }[];
  read: (row: Row) => string;
  picker?: boolean;
};

/** Each option's count applies search and every other facet, while ignoring its own current choice. */
export function countCollectionFacets<Row>(
  rows: Row[],
  definitions: FacetDefinition<Row>[],
  values: Record<string, string>,
  matchesSearch: (row: Row) => boolean = () => true,
) {
  const facets = definitions.map(definition => ({
    definition,
    selected: values[definition.key],
    count: 0,
    options: new Map<string, number>(),
  }));

  for (const row of rows) {
    if (!matchesSearch(row)) continue;

    const rowValues = facets.map(({ definition }) => definition.read(row));
    const mismatches = new Set<string>();
    for (const [index, { definition, selected }] of facets.entries()) {
      if (selected && selected !== rowValues[index]) mismatches.add(definition.key);
    }
    if (mismatches.size > 1) continue;

    for (const [index, facet] of facets.entries()) {
      if (mismatches.size && !mismatches.has(facet.definition.key)) continue;
      facet.count++;
      const value = rowValues[index];
      facet.options.set(value, (facet.options.get(value) ?? 0) + 1);
    }
  }

  return facets.map(({ definition, count, options }) => ({
    key: definition.key,
    label: definition.label,
    picker: definition.picker,
    count,
    options: definition.options.map(option => ({ ...option, count: options.get(option.value) ?? 0 })),
  }));
}
