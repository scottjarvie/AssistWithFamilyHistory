import { TasteIcon } from "@/components/tasteKit/icons";

type Kind = "help" | "more" | "info" | "edit" | "settings";

/**
 * The leading icon of a designed disclosure (Taste Law 23). The browser's
 * triangle is hidden by `.fh-disclosure`; a circled chevron trails the label
 * and turns when the details open, so open/closed still reads at a glance and
 * the native <details> keeps announcing its state.
 */
export function DisclosureIcon({ kind = "help" }: { kind?: Kind }) {
  return <TasteIcon name={kind} size={18} className="fh-disclosure-icon" />;
}
