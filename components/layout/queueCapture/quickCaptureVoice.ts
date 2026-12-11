import { chooseRecorderFormat, DEFAULT_AUDIO_DURATION_CAPS, DEFAULT_AUDIO_FILE_CAPS } from "@/convex/lib/media/audio";
import type { Queue2VoiceRecording } from "@/components/queue2Kit/QuickCaptureSheet";

const EXTENSIONS: Record<string, string> = { "audio/webm": "webm", "audio/mp4": "m4a", "audio/ogg": "ogg" };

export function voiceRecordingSupported(): boolean {
  return typeof window !== "undefined" && typeof MediaRecorder !== "undefined"
    && typeof navigator.mediaDevices?.getUserMedia === "function";
}

function mixToMono(buffer: AudioBuffer, rate: number): Float32Array {
  const ratio = buffer.sampleRate / rate;
  const length = Math.floor(buffer.length / ratio);
  const out = new Float32Array(length);
  const channels = Array.from({ length: buffer.numberOfChannels }, (_, index) => buffer.getChannelData(index));
  for (let i = 0; i < length; i += 1) {
    const at = Math.min(buffer.length - 1, Math.floor(i * ratio));
    let sum = 0;
    for (const channel of channels) sum += channel[at];
    out[i] = sum / channels.length;
  }
  return out;
}

function encodeWav(samples: Float32Array, rate: number): ArrayBuffer {
  const buffer = new ArrayBuffer(44 + samples.length * 2);
  const view = new DataView(buffer);
  const text = (offset: number, value: string) => { for (let i = 0; i < value.length; i += 1) view.setUint8(offset + i, value.charCodeAt(i)); };
  text(0, "RIFF"); view.setUint32(4, 36 + samples.length * 2, true); text(8, "WAVE");
  text(12, "fmt "); view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true);
  view.setUint32(24, rate, true); view.setUint32(28, rate * 2, true); view.setUint16(32, 2, true); view.setUint16(34, 16, true);
  text(36, "data"); view.setUint32(40, samples.length * 2, true);
  for (let i = 0; i < samples.length; i += 1) {
    const sample = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(44 + i * 2, sample < 0 ? sample * 0x8000 : sample * 0x7fff, true);
  }
  return buffer;
}

/** Resume joins the earlier clip and the new one into one mono WAV voice note. */
async function joinRecordings(previous: Blob, next: Blob): Promise<File> {
  const Context = window.AudioContext ?? (window as Window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Context) throw new Error("This browser cannot join voice recordings.");
  const context = new Context();
  try {
    const clips = await Promise.all([previous, next].map(async clip => context.decodeAudioData(await clip.arrayBuffer())));
    const seconds = clips.reduce((total, clip) => total + clip.duration, 0);
    if (seconds > DEFAULT_AUDIO_DURATION_CAPS.voicenote!) throw new Error("The voice note is too long.");
    const rate = seconds * 32_000 + 44 <= DEFAULT_AUDIO_FILE_CAPS.voicenote ? 16_000 : 8_000;
    const parts = clips.map(clip => mixToMono(clip, rate));
    const joined = new Float32Array(parts[0].length + parts[1].length);
    joined.set(parts[0]);
    joined.set(parts[1], parts[0].length);
    return new File([encodeWav(joined, rate)], "voice-note.wav", { type: "audio/wav" });
  } finally {
    await context.close().catch(() => undefined);
  }
}

/** One recording session for the Quick capture sheet. The microphone is released on stop or discard. */
export async function recordQuickCaptureVoice(previous?: Blob): Promise<Queue2VoiceRecording> {
  const format = chooseRecorderFormat(mime => MediaRecorder.isTypeSupported?.(mime) === true);
  if (!format) throw new Error("No supported voice recording format.");
  const stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: format.channelCount } });
  const release = () => { for (const track of stream.getTracks()) track.stop(); };
  try {
    const recorder = new MediaRecorder(stream, { mimeType: format.mimeType, audioBitsPerSecond: format.audioBitsPerSecond });
    const chunks: Blob[] = [];
    let settle: (value: Blob | Error) => void = () => undefined;
    const finished = new Promise<Blob | Error>(resolve => { settle = resolve; });
    const limit = window.setTimeout(() => { if (recorder.state === "recording") recorder.stop(); }, DEFAULT_AUDIO_DURATION_CAPS.voicenote! * 1000);
    recorder.ondataavailable = event => { if (event.data.size > 0) chunks.push(event.data); };
    recorder.onerror = () => settle(new Error("The recording stopped unexpectedly."));
    recorder.onstop = () => {
      window.clearTimeout(limit);
      release();
      const type = format.mimeType.split(";")[0];
      settle(chunks.length ? new File(chunks, `voice-note.${EXTENSIONS[type] ?? "webm"}`, { type }) : new Error("Nothing was recorded."));
    };
    recorder.start(1000);
    return {
      async stop() {
        if (recorder.state !== "inactive") recorder.stop();
        const clip = await finished;
        if (clip instanceof Error) throw clip;
        return previous ? joinRecordings(previous, clip) : clip;
      },
      discard() {
        window.clearTimeout(limit);
        if (recorder.state !== "inactive") recorder.stop();
        release();
        settle(new Error("Recording cancelled."));
      },
    };
  } catch (error) {
    release();
    throw error;
  }
}
