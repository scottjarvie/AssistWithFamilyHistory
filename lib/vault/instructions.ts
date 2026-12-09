export const INSTRUCTION_LIMITS = {
  instructionsMarkdown: 4_000,
  citationStyle: 240,
  priorityLines: 12,
  priorityLine: 240,
  storyVoice: 500,
} as const;

export type VaultInstructionFields = {
  instructionsMarkdown: string;
  citationStyle: string;
  priorityLines: string[];
  storyVoice: string;
};
