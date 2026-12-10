export const INSTRUCTION_LIMITS = {
  homePersonFsId: 32,
  instructionsMarkdown: 4_000,
  citationStyle: 240,
  priorityLines: 12,
  priorityLine: 240,
  storyVoice: 500,
} as const;

export type VaultInstructionFields = {
  homePersonFsId?: string;
  instructionsMarkdown: string;
  citationStyle: string;
  priorityLines: string[];
  storyVoice: string;
};

export function normalizeHomePersonFsId(raw?: string | null): { value?: string; error?: string } {
  const trimmed = (raw ?? "").trim().toUpperCase();
  if (!trimmed) return { value: undefined };
  if (trimmed.length > INSTRUCTION_LIMITS.homePersonFsId || !/^[A-Z0-9]+(?:-[A-Z0-9]+)*$/.test(trimmed)) {
    return { error: "Enter a FamilySearch PID such as KWCJ-RN4 (letters, numbers, and hyphens only)." };
  }
  return { value: trimmed };
}
