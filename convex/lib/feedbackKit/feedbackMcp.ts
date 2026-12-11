// assist-feedback-kit-mcp v1.0.0 sha256:efaf41124afee43acc0daeee630c1fffab3cb110d3517ea4c89cba645e8e7537
// Synced from assistwithlife shared/feedback-kit/feedback-mcp.ts. Do not edit here; change it upstream and re-sync.
import { FEEDBACK_KINDS, FEEDBACK_MAX_MESSAGE, signFeedbackPayload, validateFeedbackMessage, type FeedbackPayload } from "./contract";

export const FEEDBACK_MCP_VERSION = "1.0.0";

export const sendFeedbackTool = {
  name: "send_feedback",
  description: "Send a bug, feature idea, support request, or general feedback to Assist With Life. Send only when the user asks. Include a reply email only if the user provides one for this request.",
  inputSchema: {
    type: "object",
    properties: {
      kind: { type: "string", enum: Object.keys(FEEDBACK_KINDS) },
      message: { type: "string", minLength: 1, maxLength: FEEDBACK_MAX_MESSAGE },
      replyEmail: { type: "string", maxLength: 254 },
    },
    required: ["kind", "message"],
    additionalProperties: false,
  },
} as const;

export function validateSendFeedback(args: unknown) {
  return validateFeedbackMessage(args);
}

/** Call server-side with configuration and verified sender context owned by the host. */
export async function submitFeedbackToHub(payload: FeedbackPayload, secret: string, hubOrigin = "https://assistwithlife.com") {
  const body = JSON.stringify(payload);
  const signed = await signFeedbackPayload(secret, body);
  const response = await fetch(new URL("/api/feedback", hubOrigin), {
    method: "POST",
    headers: { "content-type": "application/json", ...signed },
    body,
    redirect: "error",
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) throw new Error(response.status === 429 ? "Please wait before sending more feedback." : "Feedback could not be sent.");
  const result = await response.json();
  if (typeof result.ticketNumber !== "string") throw new Error("Feedback receipt is missing.");
  return { ticketNumber: result.ticketNumber as string };
}

export async function sendFeedbackFromMcp(
  args: unknown,
  context: Pick<FeedbackPayload, "sourceProductId" | "sender">,
  secret: string,
  hubOrigin?: string,
) {
  const message = validateSendFeedback(args);
  if (!message) throw new Error("Provide a feedback category and a message of up to 2,500 characters.");
  return submitFeedbackToHub({
    ...message, ...context, sourceRouteKey: "mcp", submissionChannel: "mcp", submissionId: crypto.randomUUID(),
  }, secret, hubOrigin);
}
