/** Shared design primitives. Import from "@/components/design". */
export { ArchiveIllustration } from "./ArchiveIllustration";
export { AtlasGlyph, ATLAS_GLYPHS, type AtlasGlyphProps } from "./AtlasGlyph";
export { ChartStage, type ChartStageProps } from "./ChartStage";
export { Fact, type FactCitation, type FactProps } from "./Fact";
export { HelpToggle, type HelpLegendItem, type HelpToggleProps } from "./HelpToggle";
export { IconAction, type IconActionProps } from "./IconAction";
export { IconTip, type IconTipProps } from "./IconTip";
export {
  InlineFilterRows,
  activeFilterCount,
  findFilterOptions,
  orderFilterCategories,
  summarizeFilterSelection,
  toggleFilterValue,
  type FilterCategory,
  type FilterOption,
  type FilterSelection,
  type InlineFilterRowsProps,
} from "./InlineFilterRows";
export { PedigreeSketch, type PedigreeSketchProps } from "./PedigreeSketch";
export {
  formatFactDate,
  PedigreeConnector,
  RelationshipJunctionRow,
  SourcePin,
  type EvidenceLinkKind,
  type FactDateValue,
  type RelationshipJunctionRowProps,
  type SourcePinProps,
  type SourcePinStatus,
} from "./PedigreeJunction";
export {
  hasFixedContainingBlockBreaker,
  isSafeFixedPortalHost,
  resolvePortalContainer,
  type StyleLike,
  type StyleReader,
} from "./portalContainer";
export {
  MICRO_JACK_16_PATH,
  PROVENANCE_ORIGINS,
  ProvenanceIcon,
  TRUST_STATUS_LABELS,
  TrustGlyph,
  TrustMark,
  trustSummary,
  type ProvenanceIconProps,
  type ProvenanceOrigin,
  type TrustMarkProps,
  type TrustStatus,
} from "./ProvenanceMark";
export { ActivityGlyph, SECTION_GLYPH_KINDS, SectionGlyph, activityGlyphKind, type SectionGlyphKind } from "./SectionGlyph";
export { LIST_GRID_TABLE, ViewSwitch, nextViewIndex, type ViewSwitchOption, type ViewSwitchProps } from "./ViewSwitch";
export { UtcDate } from "./UtcDate";
