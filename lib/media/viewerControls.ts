import { mediaViewerDescriptor, type MediaViewerSourceItem } from "./viewerContract";

export type HeritageItem = MediaViewerSourceItem & {
  description?: string;
  transcript?: string;
  date?: { year?: number; month?: number; day?: number };
  personIds?: string[];
};

export function playable(item: HeritageItem) {
  const view = mediaViewerDescriptor(item);
  return view.held && view.viewUrl && ["image", "pdf", "audio"].includes(view.kind) ? view : null;
}

export function galleryIndex(index: number, step: number, length: number) {
  return (index + step + length) % length;
}

export function swipeStep(dx: number, dy: number) {
  return Math.abs(dx) >= 50 && Math.abs(dx) > Math.abs(dy) * 1.5 ? -Math.sign(dx) : 0;
}

export const speeds = [0.75, 1, 1.25, 1.5, 2];

export function seekTime(seconds: number, duration: number) {
  return Number.isFinite(duration) ? Math.max(0, Math.min(duration, seconds)) : 0;
}

export function clockTime(seconds: number) {
  if (!Number.isFinite(seconds)) return "–:––";
  return Math.floor(seconds / 60) + ":" + String(Math.floor(seconds % 60)).padStart(2, "0");
}

export async function pdfSource(response: Response) {
  if (
    !response.ok ||
    response.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/pdf"
  ) {
    throw new Error("PDF unavailable");
  }
  return response.blob();
}
