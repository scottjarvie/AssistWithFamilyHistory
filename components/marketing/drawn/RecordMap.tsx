import { FolioIcon, type FolioIconId } from "@/components/icons/FolioIcon";
import { KEEPS } from "./content";

/** Each record kind wears its own duotone glyph beside a real text label. */
const ICONS: Record<(typeof KEEPS)[number]["name"], FolioIconId> = {
  People: "family-history-person-record",
  Sources: "family-history-census",
  Claims: "source-citation",
  Questions: "question-deep",
  Research: "ai-provenance",
  Places: "family-history-ancestor-place",
  Stories: "pencil-edit",
};
export function RecordMap() {
  return <figure className="fh-record-map" aria-label="Records kept in Assist With Family History">
    <ul>{KEEPS.map(keep => <li key={keep.name} className="folio-icon-host">
      <FolioIcon id={ICONS[keep.name]} size={48} />
      <strong>{keep.name}</strong><p>{keep.text}</p>
    </li>)}</ul>
    <svg className="fh-inward" viewBox="0 0 700 45" preserveAspectRatio="none" aria-hidden="true"><path d="M50 2Q50 23 340 34M150 2Q150 20 340 34M250 2l90 32M350 2v32M450 2l-90 32M550 2Q550 20 360 34M650 2Q650 23 360 34M340 27l10 14 10-14" /></svg>
    <figcaption><strong>Assist With Family History</strong><span>Your private research desk · connected, sourced, yours</span></figcaption>
  </figure>;
}
