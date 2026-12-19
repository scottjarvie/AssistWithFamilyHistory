/**
 * Display-only tidying for evidence titles that arrive with capture artifacts:
 * a privacy mask token, a camera or UUID file name, or "No title". The stored
 * text never changes; the file name stays one click away.
 */

const FILE_TITLE = /^(.*?\S)\s*:\s*(\S+\.(?:jpe?g|png|gif|webp|heic|heif|tiff?|bmp|pdf|mp3|m4a|wav|mp4|mov))$/i;
const IMAGE = /\.(?:jpe?g|png|gif|webp|heic|heif|tiff?|bmp)$/i;
const AUDIO = /\.(?:mp3|m4a|wav)$/i;
const VIDEO = /\.(?:mp4|mov)$/i;

/** "[masked]" becomes "(name hidden)", keeping a possessive the mask swallowed ("[masked]s visit" → "(name hidden)’s visit"). */
export function unmaskForDisplay(text: string): string {
  return text.replace(/\[masked\](s\b)?/gi, (_match, possessive?: string) => possessive ? "(name hidden)’s" : "(name hidden)");
}

/** "FS Memory 199915013: No title" → "FamilySearch memory 199915013 (untitled)". */
export function evidenceSourceTitle(text: string): string {
  return unmaskForDisplay(text)
    .replace(/^FS Memory\b/, "FamilySearch memory")
    .replace(/:\s*(?:No title|Untitled)\s*$/i, " (untitled)");
}

/**
 * Split "FamilySearch memory file: 199915013_AB02….jpg" into a friendly label
 * ("FamilySearch memory photo") and the raw file name, shown only on request.
 */
export function evidenceFileTitle(text: string): { label: string; fileName: string | null } {
  const match = FILE_TITLE.exec(text.trim());
  if (!match) return { label: unmaskForDisplay(text), fileName: null };
  const [, prefix, fileName] = match;
  const kind = IMAGE.test(fileName) ? "photo" : AUDIO.test(fileName) ? "recording" : VIDEO.test(fileName) ? "video" : "document";
  const label = /\bfile$/i.test(prefix) ? prefix.replace(/\bfile$/i, kind) : `${prefix} ${kind}`;
  return { label: unmaskForDisplay(label), fileName };
}
