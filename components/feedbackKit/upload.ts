// assist-feedback-kit-upload v1.0.0 sha256:43d1bce734f62944fb6dfce39c7a99ebd44726a5390620586516e2df3919f168
// Synced from assistwithlife shared/feedback-kit/upload.ts. Do not edit here; change it upstream and re-sync.
import {
  FEEDBACK_ATTACHMENT_MAX_BYTES, FEEDBACK_ATTACHMENT_MIME_TYPES, validateFeedbackAttachments,
  type FeedbackAttachmentUploader, type FeedbackProduct,
} from "./contract";

export const FEEDBACK_UPLOAD_VERSION = "1.0.0";

/** The same-origin proxy signs begin/finish. The browser only sees a one-use PUT token. */
export function feedbackUploader(sourceProductId: FeedbackProduct, endpoint = "/api/feedback/attachments"): FeedbackAttachmentUploader {
  const batches = new WeakMap<AbortSignal, string>();
  return async (file, { signal } = {}) => {
    if (!file.size || file.size > FEEDBACK_ATTACHMENT_MAX_BYTES || !FEEDBACK_ATTACHMENT_MIME_TYPES.some(t => t === file.type)) {
      throw new Error("Choose a PNG, JPEG, WebP or GIF up to 10 MB.");
    }
    const batch = (signal && batches.get(signal)) ?? crypto.randomUUID();
    if (signal) batches.set(signal, batch);
    async function post(value: object) {
      const response = await fetch(endpoint, {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ sourceProductId, ...value }), signal, mode: "same-origin", redirect: "error",
      });
      if (!response.ok) throw new Error("Image upload failed.");
      return response.json();
    }
    const { id, putUrl, token } = await post({ operation: "begin", batch, mimeType: file.type, sizeBytes: file.size });
    const put = await fetch(putUrl, {
      method: "PUT", headers: { authorization: "Bearer " + token, "content-type": file.type },
      body: file, signal, credentials: "omit", redirect: "error", referrerPolicy: "no-referrer",
    });
    if (!put.ok) throw new Error("Image upload failed.");
    const ref = validateFeedbackAttachments([await post({ operation: "finish", id })])?.[0];
    if (!ref || ref.id !== id) throw new Error("Invalid image receipt.");
    return ref;
  };
}
