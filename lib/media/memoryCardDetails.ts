/**
 * Display-only split of an imported media description into the facts a person
 * reads (contributor, date, place, description) and the technical trail
 * (link, import file, original filename, checksum) shown on demand.
 *
 * FamilySearch memory imports write one long sentence such as
 * "FamilySearch Memory <url> attached to … Contributor: x. Date: y. Place: z.
 * FS description: …. Original upload filename: f.jpg. sha256 <hex>."
 * Anything that does not look like that is returned unchanged as `text`.
 */
export type MemoryCardDetails = {
  facts: { label: string; value: string }[];
  text?: string;
  technical: { label: string; value: string }[];
};

const LABELS = ["Contributor", "Date", "Place", "FS description", "Original upload filename"] as const;
const EMPTY = /^(none|no date|unknown|)$/i;

export function memoryCardDetails(description: string | undefined): MemoryCardDetails {
  const raw = description?.trim() ?? "";
  if (!raw) return { facts: [], technical: [] };
  const parts = raw.split(new RegExp(`\\b(${LABELS.join("|")}): `));
  const labels = parts.filter((_, i) => i % 2 === 1);
  // Only the exact import sentence is split: it starts "FamilySearch Memory"
  // and names each label once, in order. Anything else (a repeated or stray
  // "Date:" / "Place:") is shown verbatim, so no value is ever dropped.
  const isImport = /^FamilySearch Memory\b/.test(raw)
    && labels.length === LABELS.length
    && labels.every((label, i) => label === LABELS[i]);
  if (!isImport) return { facts: [], text: raw, technical: [] };
  const tidy = (value: string) => value.trim().replace(/\.$/, "").trim();
  const found = new Map<string, string>();
  for (let i = 1; i < parts.length; i += 2) found.set(parts[i], tidy(parts[i + 1] ?? ""));

  const technical: MemoryCardDetails["technical"] = [];
  const intro = tidy(parts[0]);
  const url = intro.match(/https?:\/\/\S+/)?.[0];
  if (url) technical.push({ label: "Source link", value: url });
  const attached = intro.match(/attached to (.+)$/i)?.[1];
  if (attached) technical.push({ label: "Imported from", value: attached });
  if (!url && !attached && intro) technical.push({ label: "Source", value: intro });

  let filename = found.get("Original upload filename") ?? "";
  const hash = filename.match(/^(.*?)\.?\s*\bsha256[:\s]+([0-9a-f]{64})$/is);
  if (hash) filename = tidy(hash[1]);
  if (filename) technical.push({ label: "Original filename", value: filename });
  if (hash) technical.push({ label: "Checksum (SHA-256)", value: hash[2] });

  const value = (label: string) => {
    const v = found.get(label);
    return v === undefined || EMPTY.test(v) ? "unknown" : v;
  };
  const note = found.get("FS description");
  return {
    facts: [
      { label: "Contributor", value: value("Contributor") },
      { label: "Date", value: value("Date") },
      { label: "Place", value: value("Place") },
    ],
    text: note && !EMPTY.test(note) ? note : undefined,
    technical,
  };
}

/** "2026-12-10T07:04:36.013Z" → "10 Dec 2026, 07:04 UTC"; anything unparseable is returned as-is. */
export function readableTimestamp(iso: string) {
  const time = Date.parse(iso);
  if (!Number.isFinite(time)) return iso;
  return new Intl.DateTimeFormat("en-GB", {
    day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone: "UTC",
  }).format(time) + " UTC";
}
