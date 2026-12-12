import source from "./catalog.json";

export type IconSlot = {
  id: string;
  label: string;
  purpose: string;
  kind: "icon" | "avatar";
  status: "crafted" | "planned";
};

export type IconTokens = {
  ink?: string;
  accent?: string;
  fillSoft?: string;
  strokeWidth?: number;
};

export type SiteIconOverrides = {
  palette?: IconTokens;
  overrides?: Readonly<Record<string, IconTokens | undefined>>;
};

type CoreFamily = { id: string; label: string; slots: readonly IconSlot[] };
export type IconSite = {
  id: string;
  label: string;
  world: string;
  palette: Required<IconTokens>;
  overrides: SiteIconOverrides["overrides"];
};

type SitePack = IconSite & { slots: readonly IconSlot[] };

export const iconCatalog = source as {
  version: string;
  contract: { tokens: readonly string[] };
  coreFamilies: readonly CoreFamily[];
  sites: readonly SitePack[];
};

export const ICON_PACK_VERSION = iconCatalog.version;

export const iconSlots = [
  ...iconCatalog.coreFamilies.flatMap((family) =>
    family.slots.map((slot) => ({ ...slot, group: family.label, siteId: null }))),
  ...iconCatalog.sites.flatMap((site) =>
    site.slots.map((slot) => ({ ...slot, group: site.label, siteId: site.id }))),
];

export type CatalogEntry = typeof iconSlots[number];
