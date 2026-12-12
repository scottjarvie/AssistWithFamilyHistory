import { iconSlots, type SiteIconOverrides } from "./catalog";
import { resolveIconTokens, starterGlyph } from "./icons";

export { iconCatalog, ICON_PACK_VERSION } from "./catalog";
export { PackIcon, SmartAvatar } from "./icons";

const slotsById = new Map(iconSlots.map((slot) => [slot.id, slot]));

export function resolveIcon(id: string, siteOverrides?: SiteIconOverrides) {
  const slot = slotsById.get(id);
  if (!slot) return null;
  return { slot, glyph: starterGlyph(id), ...resolveIconTokens(id, siteOverrides) };
}
