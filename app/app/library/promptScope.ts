/**
 * Plain-language scope for a Library playbook or skill, read from the
 * Family History tools it names: what it lets your AI read, what it lets it
 * save, and how long it is. Display only; the full prompt is unchanged.
 */
const READS: Record<string, string> = {
  family_history_get_brief: "your vault overview",
  family_history_search: "searches of your vault",
  family_history_get_context: "one person's records",
  family_history_get_contexts: "people's records and citations",
  family_history_get_evidence: "saved scans and documents",
  family_history_get_gap_radar: "research gaps",
  family_history_get_playbooks: "the archive directory",
  family_history_get_queue: "your Queue",
  family_history_get_tree_import: "tree-import progress",
};

const SAVES: Record<string, string> = {
  family_history_save_records: "people, records and sources",
  family_history_import_gedcom: "an imported tree",
  family_history_import_tree_batch: "an imported tree",
  family_history_save_research_work: "research notes and findings",
  family_history_save_story_work: "a private story draft",
  family_history_add_source_content: "transcriptions",
  family_history_begin_evidence_upload: "scans and photos",
  family_history_finish_evidence_upload: "scans and photos",
  family_history_add_queue: "follow-up Queue items",
};

const list = (tools: readonly string[], words: Record<string, string>) =>
  [...new Set(tools.flatMap(tool => (words[tool] ? [words[tool]] : [])))];

export type PromptScope = { reads: string[]; saves: string[]; steps: number };

export function promptScope(tools: readonly string[], text: string): PromptScope {
  return { reads: list(tools, READS), saves: list(tools, SAVES), steps: text.match(/^\d+\. /gm)?.length ?? 0 };
}

/** "a, b and c" */
export function joinPlain(items: string[]) {
  return items.length < 2 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`;
}
