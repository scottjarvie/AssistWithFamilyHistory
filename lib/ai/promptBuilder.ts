/**
 * Prompt Builder
 * 
 * Purpose: Build prompts for AI processing stages
 * 
 * Key Elements:
 * - System prompts for each stage
 * - User prompt construction
 * - Context formatting
 * 
 * Dependencies:
 * - None
 * 
 * Last Updated: Initial setup
 */

export const SYSTEM_PROMPTS = {
  normalize: `You are an expert genealogist analyzing historical sources. Your task is to extract and normalize information from a single genealogical source.

For the given source, extract:
1. A one-sentence summary of what this source tells us
2. All entities mentioned (people, places, organizations)
3. All dates with their types and precision
4. All places with their context
5. Relationships between people
6. Key claims/facts this source asserts
7. Your confidence level in the source's reliability

Respond in valid JSON matching the expected schema. Be precise and cite specific fields from the source.`,

  cluster: `You are an expert genealogist analyzing multiple sources for the same person. Your task is to identify which sources are duplicates, represent the same event, or contain overlapping information.

For the given normalized sources, identify:
1. Clusters of related sources (same record, same event, overlapping info)
2. The primary/best source in each cluster
3. Sources that stand alone (not related to others)

Respond in valid JSON matching the expected schema. Explain your reasoning for each cluster.`,

  synthesize: `You are an expert genealogist creating a comprehensive research dossier. Your task is to synthesize information from multiple sources into a cohesive analysis.

Based on the normalized and clustered sources, create:
1. An executive summary of what we know about this person
2. Verified facts with source citations and confidence levels
3. Identified conflicts between sources
4. A chronological timeline of events
5. Suggestions for further research

Distinguish clearly between what the sources explicitly state vs. what you infer.
Respond in valid JSON matching the expected schema.`,
};

/**
 * Build an export prompt for external AI
 */
export function buildExportPrompt(
  stage: "normalize" | "cluster" | "synthesize",
  data: unknown
): string {
  const systemPrompt = SYSTEM_PROMPTS[stage];
  
  return `# AI Processing Request for Assist With Family History

## Instructions
${systemPrompt}

## Data to Process
\`\`\`json
${JSON.stringify(data, null, 2)}
\`\`\`

## Expected Output Format
Please respond with valid JSON only, following the schema requirements above.`;
}
