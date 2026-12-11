/**
 * Whether this browser can record a voice note. Kept apart from the recorder
 * itself so the shell can ask without loading any audio code.
 */
export function voiceRecordingSupported(): boolean {
  return typeof window !== "undefined" && typeof MediaRecorder !== "undefined"
    && typeof navigator.mediaDevices?.getUserMedia === "function";
}
