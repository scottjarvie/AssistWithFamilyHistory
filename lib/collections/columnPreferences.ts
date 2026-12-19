type ColumnPreference = { key: string; introducedVersion?: number; optionalSince?: number };

/**
 * Which columns a collection shows.
 * - No saved choice: every column except the optional ones.
 * - A saved choice keeps the user's explicit picks, and adds columns introduced after the view
 *   was saved (`introducedVersion`), once.
 * - `optionalSince`: the column is off by default. A view saved before that version that still
 *   showed every column it had then was never curated (everything used to be on), so its
 *   optional columns are switched off once. A view the user had trimmed keeps its picks.
 *
 * Pass every column, including ones no loaded row has data for yet, so a filter or a short
 * page never erases a saved preference.
 */
export function resolveCollectionColumns(columns: ColumnPreference[], selected?: string[], version = 1) {
  const existedThen = columns.filter(column => (column.introducedVersion || 1) <= version);
  const untouched = Boolean(selected) && existedThen.every(column => selected!.includes(column.key));
  return columns.filter(column => {
    if (!selected) return !column.optionalSince;
    if (selected.includes(column.key)) return !(column.optionalSince && version < column.optionalSince && untouched);
    return !column.optionalSince && (column.introducedVersion || 1) > version;
  }).map(column => column.key);
}
