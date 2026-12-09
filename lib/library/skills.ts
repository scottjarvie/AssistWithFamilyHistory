import type { LibraryPrompt } from "./prompts";

export const GENEALOGY_SKILLS: readonly LibraryPrompt[] = [
  {
    id: "gps-auditor",
    title: "BCG Genealogical Proof Standard Auditor",
    useWhen: "Check whether the evidence supports a specific conclusion.",
    tools: ["family_history_get_gap_radar", "family_history_get_contexts", "family_history_save_research_work"],
    text: "Start with family_history_get_gap_radar and use family_history_get_contexts to inspect the claims, original records, and citations behind one clearly stated research question. Review the five elements of the Genealogical Proof Standard: reasonably exhaustive research, complete and accurate citations, analysis and correlation, resolution of conflicting evidence, and a sound written conclusion. Give each an assessment tied to specific records. Differentiate source type, the informant’s knowledge, and the evidence’s bearing on this question. Use family_history_save_research_work to record the audit, remaining conflicts, and the searches that could change your conclusion. Leave acceptance to me.",
  },
  {
    id: "handwriting-variants",
    title: "1800s Handwriting & Spelling-Variant Detective",
    useWhen: "Read an ambiguous record or compare changing spellings.",
    tools: ["family_history_get_evidence", "family_history_get_contexts", "family_history_add_source_content"],
    text: "Use family_history_get_contexts to identify the source and family_history_get_evidence for a reviewed scan if one is available. Transcribe each line in order and use brackets for uncertain letters or unreadable text. Compare letter shapes against words elsewhere in the same hand. Track the exact spellings alongside plausible phonetic, dialect, indexing, or language variants. Use family_history_add_source_content to save the transcription and label a separate AI reading with your alternatives and reasons. Ask me to review ambiguous identities.",
  },
  {
    id: "town-building-historian",
    title: "Local Town & Building Historian",
    useWhen: "Find what stood at an address or what a place was like in a given year.",
    tools: ["family_history_get_contexts", "family_history_save_research_work"],
    text: "Use family_history_get_contexts to read the place, event, or person and pin down the year and historic jurisdiction. Compare address changes, fire insurance and cadastral maps, trade directories, deeds, and newspapers. Record the repository, edition or date, and page or sheet for every finding. Separate documented family connections from period background and name any change in boundaries. Use family_history_save_research_work to save a dated account and list the records still needed.",
  },
  {
    id: "family-myth",
    title: "Family Myth vs. Proof Checker",
    useWhen: "A family story may have changed as it was passed down.",
    tools: ["family_history_get_gap_radar", "family_history_get_contexts", "family_history_save_research_work"],
    text: "Record who told the family story, their relationship to the events, and the exact version you heard. Break it into separately testable claims. Use family_history_get_gap_radar and family_history_get_contexts to find contemporary evidence, competing accounts, and known dead ends. Classify each claim as supported, contradicted, unresolved, or lore, and explain what evidence would change your assessment. Use family_history_save_research_work to save your findings without rewriting the original family account.",
  },
];
