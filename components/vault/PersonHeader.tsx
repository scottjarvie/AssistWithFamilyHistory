import { cn } from "@/lib/utils";
import { FindList } from "@/components/records/FindList";
import { PersonHistory } from "@/components/vault/PersonHistory";
import { PortraitImage } from "@/components/vault/PortraitImage";
import { VisualizationLaunchBar } from "@/components/atlas/VisualizationLaunchBar";
import type { FunctionReturnType } from "convex/server";
import { SafeAnchor, SafeLink } from "@/components/layout/SafeLink";
import { Fact, formatFactDate, IconTip, ProvenanceIcon, RelationshipJunctionRow, TrustMark, UtcDate, type FactCitation, type FactDateValue, type FactProps, type ProvenanceOrigin, type TrustStatus } from "@/components/design";
import { Button } from "@/components/ui/button";
import { lifespanLabel, qualifiedYear } from "@/lib/vault/lifespan";
import type { api } from "@/convex/_generated/api";
import { relatedPositionInRow, relationshipRole, type RelationshipRole } from "@/lib/people/relationshipRole";
import { ChevronRight, FileJson, FileText } from "lucide-react";
import { TrustGlyph } from "@/components/design/ProvenanceMark";
import { CopyIdButton } from "@/components/vault/CopyIdButton";
import { PersonFamilyStrip } from "@/components/vault/PersonFamilyStrip";

type PersonWorkspace = NonNullable<FunctionReturnType<typeof api.vaultReads.getPersonWorkspace>>;
type Person = PersonWorkspace["person"];
const FS_PID=/^[A-Z0-9]{4}-[A-Z0-9]{3,4}$/;
const plural = (count:number,one:string,many:string) => `${count} ${count===1?one:many}`;

/** The source-fact fields the dossier reads. `originalText` is already withheld server-side for living or unknown people. */
export type VitalSourceFact = {
  _id: string; factType: string; label: string; value: string; date?: string; place?: string;
  status: string; sourceId: string; citationId?: string; originalText?: string; informationKind?: string;
};
export type VitalSource = { source: { _id: string; title: string } };

/** Verbatim source words only ever show for a person confirmed deceased. */
export const mayQuoteSources = (person: { living: boolean; livingStatusUnknown?: boolean }) => person.living === false && !person.livingStatusUnknown;

const normal = (value?: string) => value?.trim().toLowerCase().replace(/\s+/g, " ") ?? "";
const FACT_STATUS: Record<string, string> = { candidate: "Candidate", accepted: "Accepted", ai_accepted: "Accepted by AI", conflict: "Conflict" };
const factAnchor = (kind: string) => `record-source-facts-${kind}`;

export type VitalKind = "birth" | "death" | "burial";
export type Vital = { kind: VitalKind; label: string; date?: FactProps; place?: FactProps; candidateCount: number; target: string };

/** One vital (birth, death, burial) as Source Loupe facts: its trust state, competing values and citations. */
export function buildVital(kind: VitalKind, person: Pick<Person,"living"|"livingStatusUnknown"|"birth"|"death">, sourceFacts: readonly VitalSourceFact[], sources: readonly VitalSource[]): Vital | null {
  const candidates = sourceFacts.filter(fact => fact.factType === kind && fact.status !== "rejected");
  if (kind === "burial" && !candidates.length) return null;
  const quote = mayQuoteSources(person);
  const titles = new Map(sources.map(entry => [String(entry.source._id), entry.source.title]));
  const lore = candidates.filter(fact => fact.informationKind === "family_lore");
  const supporting = candidates.filter(fact => fact.informationKind !== "family_lore");
  const flagged = candidates.some(fact => fact.status === "conflict");
  const seen = new Set<string>();
  const citations: FactCitation[] = [];
  for (const fact of [...supporting, ...lore]) {
    const id = String(fact.citationId ?? fact._id);
    if (seen.has(id)) continue;
    seen.add(id);
    citations.push({
      id,
      title: titles.get(String(fact.sourceId)) ?? "Source record",
      href: "#record-section-sources",
      detail: `${fact.label}: ${fact.value} · ${FACT_STATUS[fact.status] ?? fact.status}`,
      ...(quote && fact.originalText ? { excerpt: fact.originalText } : {}),
    });
  }
  const target = candidates.length ? factAnchor(kind) : "record-section-claims";
  const claimsHref = `#${target}`;
  const stored = kind === "burial" ? undefined : person[kind];
  const first = candidates[0];
  const fieldFact = (field: "date" | "place", value: string | undefined): FactProps | undefined => {
    if (!value) return undefined;
    const competing = [...new Map(candidates.map(fact => fact[field]).filter((other): other is string => !!other && normal(other) !== normal(value)).map(other => [normal(other), other])).values()];
    const status: TrustStatus = flagged || competing.length ? "conflict" : supporting.length ? "sourced" : lore.length ? "hearsay" : "unsourced";
    return {
      value, status, citations, claimsHref,
      ...(status === "conflict" && competing.length ? { competingValues: competing } : {}),
      ...(status === "hearsay" ? { note: "Recorded from family memory. Look for a record that confirms it." } : {}),
    };
  };
  const date = stored?.date?.original || stored?.date?.year?.toString() || (kind === "burial" ? first?.date ?? first?.value : undefined);
  const place = stored?.place?.original ?? (kind === "burial" ? first?.place : undefined);
  return { kind, label: kind === "birth" ? "Born" : kind === "death" ? "Died" : "Buried", date: fieldFact("date", date), place: fieldFact("place", place), candidateCount: candidates.length, target };
}

export type RelationshipRow = {
  _id: string; type: string; person1: string; person2: string; childRelationType?: string; reviewStatus?: string;
  /** Stored relationship facts (Marriage, Divorce, Engagement…) — the only marriage evidence a Couple link carries. */
  facts?: readonly { type: string; date?: FactDateValue }[] | null;
  relatedName: string; relatedPerson: { _id: string; fsId?: string; sex?: string };
};
export type Relative = {
  id: string;
  name: string;
  href: string;
  fsId?: string;
  role: RelationshipRole;
  reviewStatus?: string | null;
  rejected: boolean;
  evidenceFacts?: readonly { type: string; date?: string }[];
};
const UNMARRIED_FACT = /\b(unmarried|unwed|not[- ]?married|never[- ]?married|non[- ]?marital|partner|partnership|cohabit\w*|common[- ]law|domestic|civil[- ]?union|lived[- ]?together|living[- ]?together|engag\w*|fianc\w*|betroth\w*|banns)\b/i;
/** A Couple link reads Husband/Wife only when a stored fact records a marriage; otherwise it is a neutral Partner. */
export const hasMarriageEvidence = (facts?: readonly { type: string }[] | null) =>
  (facts ?? []).some(fact => !UNMARRIED_FACT.test(fact.type) && /\bmarri\w*\b/i.test(fact.type));
const GROUP_ORDER: RelationshipRole["group"][] = ["parent", "partner", "sibling", "child", "other"];

/** Every relative with their true human role (Father, Wife, Stepson…). Review state rides beside the role, never instead of it. */
export function describeRelatives(focalId: string, rows: readonly (RelationshipRow | null)[]): Relative[] {
  const relatives = rows.flatMap(row => {
    if (!row) return [];
    const role = relationshipRole({
      kind: row.type,
      relatedPosition: relatedPositionInRow(focalId, { person1: String(row.person1), person2: String(row.person2) }),
      relatedSex: row.relatedPerson.sex,
      childRelationType: row.childRelationType,
      coupleType: row.type === "Couple" ? (hasMarriageEvidence(row.facts) ? "married" : "partner") : null,
      reviewStatus: row.reviewStatus,
    });
    const route = row.relatedPerson.fsId || String(row.relatedPerson._id);
    const evidenceFacts = row.facts?.map(fact => ({ type: fact.type, date: formatFactDate(fact.date) }));
    return [{ id: String(row._id), name: row.relatedName, href: `/app/people/${encodeURIComponent(route)}`, fsId: row.relatedPerson.fsId, role, reviewStatus: row.reviewStatus ?? null, rejected: role.trustStatus === "rejected", evidenceFacts }];
  });
  return relatives.map((relative, index) => ({ relative, index }))
    .sort((a, b) => GROUP_ORDER.indexOf(a.relative.role.group) - GROUP_ORDER.indexOf(b.relative.role.group) || a.index - b.index)
    .map(({ relative }) => relative);
}

/** The role badge: clean visual status pill with solid/dashed pedigree cue (no confusing non-hoverable dashed underline). */
export function RoleLabel({ relative }: { relative: Relative }) {
  const { role } = relative;
  const pillClass = relative.rejected
    ? "border-border bg-muted text-muted-foreground"
    : role.needsReview
      ? "border-dashed border-annotation/50 bg-annotation-surface text-annotation"
      : "border-evidence/40 bg-evidence-surface text-evidence";
  return <span className={cn("inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-medium", pillClass)}>
    <span className={relative.rejected ? "line-through" : undefined}>{role.label}</span>
    {role.needsReview ? <TrustMark status="unsourced" label="Pending review" /> : relative.rejected ? <span className="sr-only">, set aside after review</span> : null}
  </span>;
}

type Provenance = Person["creationProvenance"];
/** The word beside the "How this got here" icon (matches its tooltip), so the icon never sits alone. */
const PROVENANCE_WORD: Record<ProvenanceOrigin, string> = { familysearch: "From FamilySearch", gedcom: "From a GEDCOM file", manual: "Entered by hand", ai: "AI-assisted", capture: "Captured from a web page", import: "Imported" };

/** How the person entered the vault, for the quiet "How this got here" icon. */
export function personOrigin(person: { fsId?: string; gedcomImportKey?: string; creationProvenance?: Provenance }): ProvenanceOrigin | null {
  const provenance = person.creationProvenance;
  if (provenance?.method === "manual_first_start") return "manual";
  if (provenance?.method === "mcp" || provenance?.actorKind === "chosen_ai" || provenance?.actorKind === "first_party_ai") return "ai";
  if (person.gedcomImportKey) return "gedcom";
  if (provenance?.method === "import") return person.fsId ? "familysearch" : "import";
  if (person.fsId) return "familysearch";
  return null;
}

function provenanceDetail(person: { fsId?: string; creationProvenance?: Provenance }, sourceCount = 0) {
  const provenance = person.creationProvenance;
  // The creation flag is never cleared, so a person with attached sources is not "unsourced" any more.
  const unsourced = provenance?.evidenceStatus === "unsourced" && sourceCount === 0;
  if (!provenance && !person.fsId) return undefined;
  return <>
    {unsourced ? <span className="block">Starting statement, not sourced yet. {provenance?.method === "manual_first_start" ? "Added privately by you as part of the first family connection. " : ""}It is not treated as evidence until a source is linked and reviewed.</span> : null}
    {person.fsId ? <span className="block figure">FamilySearch ID {person.fsId}</span> : null}
    {provenance?.recordedAt ? <span className="block text-muted-foreground">Recorded <UtcDate value={provenance.recordedAt} /></span> : null}
  </>;
}

/** The line under the name: one status word, never a raw "?" (e.g. "Living · born 1950", "1852–1921 · Deceased"). */
export function personStatusLine(person: Pick<Person,"living"|"livingStatusUnknown"|"birth"|"death">): string[] {
  const birth = person.birth?.date?.original || person.birth?.date?.year?.toString();
  const death = person.death?.date?.original || person.death?.date?.year?.toString();
  const year = qualifiedYear(birth);
  if (person.livingStatusUnknown) return [`${year ? `Born ${year}` : "Birth year unknown"}${qualifiedYear(death) ? ` · died ${qualifiedYear(death)}` : ""}`, "Living status unknown"];
  if (person.living) return [year ? `Living · born ${year}` : "Living · birth year unknown"];
  const label = lifespanLabel(birth, death, person.living, person.livingStatusUnknown).replace(/^\?(?=[–\s])/, "unknown").replace(/\?$/, "unknown");
  return /deceased, date unknown/i.test(label) ? [label] : [label, "Deceased"];
}

function VitalRow({ vital, deceased, living }: { vital: Vital; deceased: boolean; living: boolean }) {
  // The status line above already says "deceased" or "living", so the Died row only adds what is new.
  const missing = vital.kind === "birth" ? "Birth date unknown" : vital.kind === "death" ? (deceased ? "Date unknown" : living ? "None (living)" : "Not recorded") : "Not recorded";
  return <div className="flex min-w-0 flex-col gap-0.5 py-2">
    <dt className="text-xs text-muted-foreground">{vital.label}</dt>
    <dd className="min-w-0 text-sm font-medium">{vital.date ? <Fact {...vital.date} workspace /> : <span className="text-muted-foreground">{missing}</span>}</dd>
    {vital.place ? <dd className="min-w-0 text-sm"><Fact {...vital.place} workspace /></dd> : null}
    {!vital.date && vital.candidateCount > 0 ? <dd><SafeAnchor href={`#${vital.target}`} className="inline-flex min-h-11 items-center text-xs text-primary underline underline-offset-2">Source candidates · <span className="figure">{vital.candidateCount}</span></SafeAnchor></dd> : null}
  </div>;
}

/** The identity dossier. Canonical details are never represented as proven source claims. */
export function PersonHeader({person,stats,operations,routeId,redacted=false,researchTaskCount=0,sourceFacts=[],sources=[],relatives=[],showHistory=false,includeProposedAtlas=false,coverageBasis}:{
  person:Person;stats:PersonWorkspace["stats"];operations:Pick<PersonWorkspace["operations"],"completionPercent"|"requiredMissingCount"|"recommendedMissingCount"|"staleChecksCount">;routeId:string;redacted?:boolean;showHistory?:boolean;includeProposedAtlas?:boolean;researchTaskCount?:number;
  /** Research checks behind the coverage percent: complete out of those that apply. */
  coverageBasis?:{complete:number;total:number};
  sourceFacts?:readonly VitalSourceFact[];sources?:readonly VitalSource[];relatives?:readonly Relative[];
}) {
  const deceased = person.living === false && !person.livingStatusUnknown;
  const critical=operations.requiredMissingCount;
  const vitals=(["birth","death","burial"] as const).map(kind=>buildVital(kind,person,sourceFacts,sources)).filter((vital):vital is Vital=>vital!==null);
  const claims=sourceFacts.filter(fact=>fact.status!=="rejected");
  const conflicts=claims.filter(fact=>fact.status==="conflict").length;
  const numbers=[
    ["Sources",stats.sources,"record-section-sources"],["Claims",claims.length,"record-section-claims"],["Conflicts",conflicts,conflicts?"record-claims-conflicts":"record-section-claims"],
    ["Imports",stats.imports,"record-stream-imports"],["Context",stats.contextReports,"record-context"],["Research tasks",researchTaskCount,"record-section-research"],
  ] as const;
  const origin=personOrigin(person);
  const statusLine=personStatusLine(person);
  const conflictMarked=vitals.some(vital=>vital.date?.status==="conflict"||vital.place?.status==="conflict");
  const pending=relatives.filter(relative=>relative.role.needsReview).length;
  const encodedRoute=encodeURIComponent(routeId);
  // Optional until the backend sends it; never a grey placeholder. A media id, loaded through the
  // session-checked media route, so no signed storage URL reaches the browser.
  const portrait=(person as Person&{portrait?:{mediaId?:string;alt?:string}|null}).portrait;
  const shortPlace=(place?:string)=>place?.split(",").map(part=>part.trim()).filter(Boolean).slice(0,2).join(", ");
  const birthPlace=shortPlace(person.birth?.place?.original),deathPlace=shortPlace(person.death?.place?.original);
  const lifePlaces=redacted?"":birthPlace&&deathPlace&&birthPlace!==deathPlace?`${birthPlace} → ${deathPlace}`:birthPlace?`Born in ${birthPlace}`:deathPlace?`Died in ${deathPlace}`:"";
  return <>
    <SafeLink href="/app/people" className="mb-2 inline-flex min-h-11 items-center gap-2 text-sm text-muted-foreground hover:text-foreground"><svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.2" aria-hidden="true"><path d="m7 3-5 5 5 5 M2 8h12"/></svg>Back to People</SafeLink>
    <section aria-label={`${person.displayName}, person dossier`} className="fh-pedigree-frame min-w-0 p-4">
      <div className="flex items-start gap-3">
        {!redacted && portrait?.mediaId ? <PortraitImage mediaId={portrait.mediaId} alt={portrait.alt ?? `Portrait of ${person.displayName}`} /> : null}
        <h1 className="min-w-0 flex-1 font-sans text-4xl font-semibold leading-[1.1] tracking-tight [overflow-wrap:anywhere]">{person.displayName}</h1>
        {showHistory && <PersonHistory key={person._id} personId={person._id} />}
      </div>
      {!redacted && person.name?.inferred === true ? <p className="mt-1 text-xs text-muted-foreground">Inferred name</p> : null}
      <p className="figure mt-1.5 flex flex-wrap items-center gap-x-1.5 text-sm text-muted-foreground">{statusLine.map((part,index)=><span key={part} className="contents">{index>0?<span aria-hidden="true">·</span>:null}<span>{part}</span></span>)}</p>
      {lifePlaces ? <p className="mt-0.5 text-sm text-foreground/85">{lifePlaces}</p> : null}
      {person.fsId || origin ? <p className="-mx-1 flex flex-wrap items-center gap-x-1 text-xs text-muted-foreground">
        {person.fsId ? <span className="inline-flex items-center px-1"><span className="sr-only">FamilySearch ID </span>{FS_PID.test(person.fsId) ? <SafeAnchor href={`https://www.familysearch.org/tree/person/details/${encodeURIComponent(person.fsId)}`} target="_blank" rel="noreferrer" title="Open on FamilySearch" className="fh-folio-mark font-medium hover:underline">{person.fsId}<span className="sr-only"> (opens FamilySearch in a new tab)</span></SafeAnchor> : <span className="fh-folio-mark font-medium">{person.fsId}</span>}<CopyIdButton value={person.fsId} label="FamilySearch ID" /></span> : null}
        {origin ? <span className="inline-flex items-center"><ProvenanceIcon origin={origin} detail={provenanceDetail(person, sources.length)} className="-my-1" /><span aria-hidden="true">{PROVENANCE_WORD[origin]}</span></span> : null}
      </p> : null}

      {!redacted ? <PersonFamilyStrip relatives={relatives} /> : null}
      <dl className="mt-4 divide-y divide-border border-y border-border">{vitals.map(vital=><VitalRow key={vital.kind} vital={vital} deceased={deceased} living={person.living===true&&!person.livingStatusUnknown}/>)}</dl>
      {conflictMarked ? <p className="flex items-start gap-1.5 py-2 text-xs leading-5 text-muted-foreground"><TrustGlyph status="conflict" className="mt-0.5 size-3.5 shrink-0" /><span><span className="font-medium text-foreground">Competing claims:</span> sources disagree on a marked value. Select it to compare the values and their sources.</span></p> : null}

      <details className="group border-b border-border">
        <summary className="flex min-h-11 cursor-pointer list-none items-center gap-1.5 text-sm [&::-webkit-details-marker]:hidden">
          <span><span className="figure font-semibold">{operations.completionPercent}%</span> research coverage<span className="text-muted-foreground"> · </span><span className={critical?"text-annotation":"text-muted-foreground"}>{critical?plural(critical,"critical gap","critical gaps"):"No critical gaps"}</span></span>
          <ChevronRight aria-hidden="true" className="size-4 shrink-0 text-muted-foreground transition-transform duration-150 group-open:rotate-90 motion-reduce:transition-none" />
        </summary>
        <div className="pb-3 text-xs leading-5 text-muted-foreground">
          <p className="text-foreground">{critical?`${plural(critical,"critical gap","critical gaps")} to close`:"No critical gaps"}</p>
          <p className="figure">{plural(operations.recommendedMissingCount,"recommended gap","recommended gaps")} · {plural(operations.staleChecksCount,"stale check","stale checks")}</p>
          {coverageBasis ? <p className="figure mt-1">{operations.completionPercent}% = {coverageBasis.complete} of {plural(coverageBasis.total,"research check","research checks")} complete. Checks marked not applicable are left out.</p> : null}
          <p className="mt-1">Checks are inferred automatically from this person&apos;s sources, events and memories until you review them. Family links are reviewed separately, under Family.</p>
          <SafeAnchor href="#record-section-research" className="inline-flex min-h-11 items-center text-primary underline underline-offset-2">Open research checks</SafeAnchor>
        </div>
      </details>

      {/* Phones already list these counts under Contents, so only open conflicts repeat there. */}
      <dl className="grid grid-cols-2 gap-x-4">{numbers.map(([label,count,section])=><div key={label} className={cn("border-b border-border",!(label==="Conflicts"&&count>0)&&"max-lg:hidden")}><dt className="sr-only">{label}</dt><dd><SafeAnchor href={`#${section}`} aria-label={`${label}: ${count}`} className="flex min-h-11 items-center justify-between gap-2 text-xs text-primary hover:underline"><span>{label}</span><span className="figure text-foreground">{count}</span></SafeAnchor></dd></div>)}</dl>

      {relatives.length>0&&<details className="group border-b border-border">
        <summary className="flex min-h-11 cursor-pointer list-none items-center gap-1.5 text-sm [&::-webkit-details-marker]:hidden">
          <span><span className="font-semibold">Family</span><span className="text-muted-foreground"> · </span><span className="figure">{relatives.length}</span>{pending>0&&<span className="text-annotation">{pending===relatives.length?", all to review":` · ${pending} to review`}</span>}</span>
          <ChevronRight aria-hidden="true" className="size-4 shrink-0 text-muted-foreground transition-transform duration-150 group-open:rotate-90 motion-reduce:transition-none" />
        </summary>
        <div className="pb-3">
          <FindList noun="relative" rows={relatives.map(relative=>({key:relative.id,text:`${relative.name} ${relative.fsId??""}`,content:<RelationshipJunctionRow compact name={relative.name} href={relative.href} fsId={relative.fsId} roleLabel={relative.role.label} needsReview={relative.role.needsReview} reviewStatus={relative.reviewStatus} rejected={relative.rejected} evidenceFacts={relative.evidenceFacts} />}))}/>
          {pending>0&&<SafeAnchor href="#record-section-relationships" className="inline-flex min-h-11 items-center text-xs font-medium text-annotation underline-offset-4 hover:underline">{plural(pending,"link","links")} pending review</SafeAnchor>}
        </div>
      </details>}

      {/* Every Atlas view stays one tap away inside a single disclosure instead of eight buttons. */}
      <div className="mt-2 border-b border-border"><VisualizationLaunchBar
        context="person"
        personId={String(person._id)}
        personName={person.displayName}
        includeProposed={includeProposedAtlas}
      /></div>
      <div className="mt-4 flex flex-wrap items-center gap-1">
        <Button asChild className="min-h-11"><SafeLink href={`/app/people/${encodedRoute}/ai`}>Run AI analysis</SafeLink></Button>
        <span className="sr-only">Context pack:</span>
        <IconTip label="Download context pack (Markdown)"><SafeAnchor href={`/api/people/${encodedRoute}/context-pack?format=markdown`} aria-label="Download context pack (Markdown)" className="inline-flex min-h-11 min-w-11 items-center justify-center gap-1.5 rounded-md px-2 text-sm text-foreground hover:bg-muted"><FileText aria-hidden="true" className="size-4"/><span className="hidden xl:inline">Context pack</span></SafeAnchor></IconTip>
        <IconTip label="Download context pack (structured JSON)"><SafeAnchor href={`/api/people/${encodedRoute}/context-pack`} aria-label="Download context pack (structured JSON)" className="inline-flex min-h-11 min-w-11 items-center justify-center gap-1.5 rounded-md px-2 text-sm text-foreground hover:bg-muted"><FileJson aria-hidden="true" className="size-4"/><span className="hidden xl:inline">JSON</span></SafeAnchor></IconTip>
      </div>
    </section>
  </>;
}
