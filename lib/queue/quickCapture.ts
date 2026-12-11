/**
 * The plain rules behind the shell's Quick Capture and Watch my queue dialog,
 * kept free of React so they can be checked directly.
 */
import type { QueueWatchOptions } from "./watchClient";

/** The same assignment the Queue page's own composer uses, so a connected AI can claim the work. */
export const QUICK_CAPTURE_CHOSEN_AI_ID = "oauth-chosen-ai";

export const VOICE_ONLY_DIRECTIVE = "Listen to the attached voice note and do what it asks.";

/** The `POST /api/queue` body for one capture: what the person wrote, left for their chosen AI. */
export function quickCaptureRequest(text: string, operationKey: string, mediaId?: string) {
  return {
    directive: (text.trim() || VOICE_ONLY_DIRECTIVE).slice(0, 4_000),
    chosenAiId: QUICK_CAPTURE_CHOSEN_AI_ID,
    idempotencyKey: `quick-capture-${operationKey}`,
    ...(mediaId ? { context: [{ kind: "media", refId: mediaId }] } : {}),
  };
}

/**
 * The dialog's view of the watch once a stop request returns. A refused stop
 * changes nothing. A stop keeps the lease generation: only starting a watch
 * advances it, so the next start must still expect the same generation.
 */
export function watchOptionsAfterStop(options: QueueWatchOptions, stopped: boolean): QueueWatchOptions {
  return stopped ? { ...options, active: null } : options;
}
