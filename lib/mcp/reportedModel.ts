export const REPORTED_MODEL_HEADERS = ["X-AI-Model", "X-MCP-Model", "X-Model"] as const;

/** Short, display-only labels. Reject opaque IDs and credential-like values. */
export function modelLabel(value: unknown): string | undefined {
  if (typeof value !== "string" || value.length > 120 || /\p{Cc}/u.test(value)) return;
  const label = value.trim();
  if (!/^[a-z][a-z0-9 .:()-]*$/i.test(label)) return;
  if (/^(?:client|user|sess|org|mcp)-|\b(?:bearer|token|secret|password|oauth|sk|key)\b|[a-z0-9]{13}|\b[a-f0-9]{8}-[a-f0-9]{4}/i.test(label)) return;
  if (/^(?:claude|opus|sonnet|haiku|gpt|o\d|chatgpt|gemini|gemma|grok|llama|mistral|mixtral|codex|deepseek|qwen|command)\b/i.test(label)
    || /^[a-z]+(?:[ -][a-z]+)*(?: \d+(?:\.\d+)*)?$/i.test(label)) return label;
}

function field(value: unknown, key: string): unknown {
  if (value && typeof value === "object" && !Array.isArray(value) && Object.hasOwn(value, key)) {
    return (value as Record<string, unknown>)[key];
  }
}

/** Read only allowlisted metadata, outside the tool's schema and arguments. */
export function reportedModelFromMeta(...sources: unknown[]): string | undefined {
  for (const meta of sources) {
    const info = field(meta, "io.modelcontextprotocol/clientInfo");
    for (const value of [field(meta, "model"), field(meta, "agentModel"), field(info, "model"), field(info, "agentModel")]) {
      const model = modelLabel(value);
      if (model) return model;
    }
  }
}

export function reportedModelFromHeaders(headers: Headers): string | undefined {
  for (const header of REPORTED_MODEL_HEADERS) {
    const model = modelLabel(headers.get(header));
    if (model) return model;
  }
}

export function reportedModelFromCall(body: unknown, headers: Headers): string | undefined {
  if (field(body, "method") !== "tools/call") return;
  return reportedModelFromMeta(field(field(body, "params"), "_meta"), field(body, "_meta"))
    ?? reportedModelFromHeaders(headers);
}
