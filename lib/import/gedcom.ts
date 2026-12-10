import { decodeAnsel } from "./ansel";
import {
  treeEventSchema, treePersonSchema, treeRelationshipSchema, treeSourceSchema,
  type TreeImportBatch,
} from "../mcp/treeImport";

import {
  GEDCOM_MAX_FAMILY_CHILDREN,
  GEDCOM_MAX_FAMILY_SPOUSES,
  GEDCOM_MAX_ROWS,
} from "./gedcomLimits";
export {
  GEDCOM_MAX_BYTES,
  GEDCOM_MAX_FAMILY_CHILDREN,
  GEDCOM_MAX_FAMILY_SPOUSES,
  GEDCOM_MAX_ROWS,
  GEDCOM_MAX_UTF8_BYTES,
} from "./gedcomLimits";
const MAX_LEVEL = 99;
const pointer = /^@[^@\s]+@$/;
type Node = { tag: string; value: string; pointer?: string; xref?: string; children: Node[]; line: number };

export class GedcomError extends Error {}

export function decodeGedcom(bytes: Uint8Array) {
  const utf16 = (bytes[0] === 0xff && bytes[1] === 0xfe) || (bytes[0] === 0x30 && bytes[1] === 0) ? "utf-16le"
    : (bytes[0] === 0xfe && bytes[1] === 0xff) || (bytes[0] === 0 && bytes[1] === 0x30) ? "utf-16be" : null;
  try {
    if (utf16) return new TextDecoder(utf16, { fatal: true }).decode(bytes);
    const intro = new TextDecoder("windows-1252").decode(bytes.subarray(0, 65_536));
    const header = intro.split(/\r?\n0 |\r0 /, 1)[0];
    if (/^1 +CHAR +ANSEL[ \t]*$/im.test(header)) return decodeAnsel(bytes);
    if (/^1 +CHAR +(?:ANSI|WINDOWS-1252)[ \t]*$/im.test(header)) return new TextDecoder("windows-1252").decode(bytes);
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    throw new GedcomError("The file encoding could not be read. Export a new GEDCOM in UTF-8.");
  }
}

export function parseGedcom(input: string) {
  const roots: Node[] = [];
  const stack: Node[] = [];
  const records = new Map<string, Node>();
  const lines = input.replace(/^\uFEFF/, "").split(/\r\n|\r|\n/);
  for (const [index, raw] of lines.entries()) {
    if (!raw.trim()) continue;
    const match = /^[ \t]*(\d{1,2}) +(?:(@[^@\s]+@) +)?([A-Za-z_][A-Za-z_0-9]*)(?: (.*))?$/.exec(raw);
    const line = index + 1;
    if (!match) throw new GedcomError(`Invalid GEDCOM structure on line ${line}.`);
    const [, levelText, xref, rawTag, value = ""] = match;
    const tag = rawTag.toUpperCase();
    const level = Number(levelText);
    if (level > MAX_LEVEL || level > stack.length || (xref && level !== 0)) {
      throw new GedcomError(`Invalid GEDCOM level on line ${line}.`);
    }
    const parent = stack[level - 1];
    if (tag === "CONT" || tag === "CONC") {
      if (!parent || parent.pointer) throw new GedcomError(`Invalid GEDCOM continuation on line ${line}.`);
      parent.value += (tag === "CONT" ? "\n" : "") + value.replaceAll("@@", "@");
      stack.length = level;
      continue;
    }
    const node: Node = { tag, value: value.replaceAll("@@", "@"), xref, pointer: pointer.test(value) ? value : undefined, children: [], line };
    if (xref) {
      if (records.has(xref)) throw new GedcomError(`Duplicate GEDCOM identifier on line ${line}.`);
      records.set(xref, node);
    }
    if (parent) parent.children.push(node);
    else roots.push(node);
    stack.length = level;
    stack.push(node);
  }
  if (roots[0]?.tag !== "HEAD" || roots.at(-1)?.tag !== "TRLR") {
    throw new GedcomError("This GEDCOM needs a HEAD header and a TRLR trailer.");
  }
  const version = child(child(roots[0], "GEDC"), "VERS")?.value.trim();
  if (!version || !/^(?:5\.5\.1|7\.0(?:\.\d+)?)$/.test(version)) {
    throw new GedcomError("Choose a GEDCOM 5.5.1 or 7.0 file.");
  }
  return { version, roots, records };
}

const children = (node: Node | undefined, tag: string) => node?.children.filter(item => item.tag === tag) ?? [];
const child = (node: Node | undefined, tag: string) => node?.children.find(item => item.tag === tag);

const EVENT_TYPES = {
  BIRT: "birth", DEAT: "death", BURI: "burial", BAPM: "baptism", CHR: "christening", CHRA: "christening",
  MARR: "marriage", DIV: "divorce", IMMI: "immigration", EMIG: "emigration", RESI: "residence",
  OCCU: "occupation", CENS: "census", NATU: "naturalization", PROB: "probate",
  ADOP: "adoption", ENGA: "engagement", CONF: "confirmation", ORDN: "ordination",
  EDUC: "education", GRAD: "graduation", RETI: "retirement", CREM: "cremation", EVEN: "custom",
  FACT: "custom", BARM: "religious_ordinance", BASM: "religious_ordinance", BLES: "religious_ordinance",
  FCOM: "religious_ordinance", RELI: "religious_membership", WILL: "custom", MILI: "military", _MILT: "military",
  _FUN: "funeral", _LAND: "land_record",
} as const;
type Person = NonNullable<TreeImportBatch["people"]>[number];
type Relationship = NonNullable<TreeImportBatch["relationships"]>[number];
type Event = NonNullable<TreeImportBatch["events"]>[number];
type Source = NonNullable<TreeImportBatch["sources"]>[number];

export type GedcomImportResult = {
  version: string;
  added: Record<"person" | "relationship" | "event" | "source", number>;
  existing: number;
  skipped: number;
  ignoredReferences: number;
  shortenedFields: number;
};

export function planGedcomImport(text: string, fileKey: string) {
  const { version, roots, records } = parseGedcom(text);
  const individuals = roots.filter(node => node.tag === "INDI" && node.xref);
  const families = roots.filter(node => node.tag === "FAM" && node.xref);
  const peopleKeys = new Map(individuals.map((node, i) => [node.xref!, `I${i + 1}`]));
  const familyKeys = new Set(families.map(node => node.xref!));
  const memberLinks = new Map<string, { spouse: string[]; child: string[] }>();
  const people: Person[] = [];
  const relationships: Relationship[] = [];
  const events: Event[] = [];
  const sources = new Map<string, Source>();
  const textKeys = new Set<string>();
  let ignoredReferences = 0;
  let shortenedFields = 0;

  function clean(value: string | undefined, limit = 500) {
    const content = value?.trim();
    if (!content) return undefined;
    if (content.length > limit) shortenedFields++;
    // Do not split a surrogate pair at a field boundary.
    return content.slice(0, limit).replace(/[\uD800-\uDBFF]$/, "");
  }
  function notes(node: Node) {
    return node.children.filter(item => item.tag === "NOTE" || item.tag === "SNOTE")
      .map(note => note.pointer ? records.get(note.pointer)?.value : note.value).filter(Boolean).join("\n\n");
  }
  function name(node?: Node) {
    const [given, surname, suffix] = (node?.value ?? "").split("/");
    return {
      given: clean(child(node, "GIVN")?.value ?? given, 100) ?? "",
      surname: clean(child(node, "SURN")?.value ?? surname, 100) ?? "",
      prefix: clean(child(node, "NPFX")?.value, 100),
      suffix: clean(child(node, "NSFX")?.value ?? suffix, 100),
    };
  }
  function vital(node?: Node) {
    const dateNode = child(node, "DATE");
    const date = clean(dateNode?.value || child(dateNode, "PHRASE")?.value);
    const place = clean(child(node, "PLAC")?.value);
    return date || place ? { date, place } : undefined;
  }
  function addText(source: Source, kind: "extract" | "transcription", id: string, value?: string) {
    const key = `${source.importKey}:${id}`;
    if (!value?.trim() || textKeys.has(key)) return;
    textKeys.add(key);
    source.sourceContents ??= [];
    // A source can have arbitrarily long text, split without losing any characters.
    let offset = 0;
    let part = 0;
    while (offset < value.length) {
      let end = Math.min(value.length, offset + 20_000);
      if (/[\uD800-\uDBFF]/.test(value[end - 1])) end--;
      if (end <= offset) end = offset + 1;
      source.sourceContents.push({ importKey: `${id}-${part++}`, kind, text: value.slice(offset, end), madeBy: "other" });
      offset = end;
    }
  }

  function sourceFor(key: string, node?: Node) {
    const existing = sources.get(key);
    if (existing) return existing;
    const url = child(node, "WWW")?.value;
    const source: Source = {
      importKey: `${fileKey}:s${sources.size + 1}`,
      title: clean(child(node, "TITL")?.value ?? child(node, "ABBR")?.value ?? node?.value) ?? "Untitled GEDCOM source",
      type: "other", author: clean(child(node, "AUTH")?.value),
      publicationDate: clean(child(node, "PUBL")?.value),
      repository: clean(child(records.get(child(node, "REPO")?.pointer ?? ""), "NAME")?.value),
      notes: node ? clean(notes(node), 4_000) : undefined,
      url: url && /^https?:\/\//i.test(url) && URL.canParse(url) && url.length <= 2_000 ? url : undefined,
      citations: [], sourceContents: [],
    };
    if (node) {
      for (const item of [...children(node, "TEXT"), ...children(node, "DATA").flatMap(data => children(data, "TEXT"))]) {
        addText(source, "transcription", `text-${item.line}`, item.value);
      }
    }
    sources.set(key, source);
    return source;
  }
  for (const node of roots) if (node.tag === "SOUR" && node.xref) sourceFor(node.xref, node);

  function citationsFor(node: Node, personFsId?: string, eventImportKey?: string, field?: string) {
    for (const link of children(node, "SOUR")) {
      const referenced = link.pointer ? records.get(link.pointer) : link;
      if (link.pointer && referenced?.tag !== "SOUR") { ignoredReferences++; continue; }
      const source = sourceFor(link.pointer ?? `inline-${link.line}`, referenced);
      const excerpts = [...children(link, "DATA").flatMap(data => children(data, "TEXT")), ...children(link, "TEXT")];
      source.citations!.push({
        importKey: `cite-${link.line}-${personFsId ?? "event"}`,
        personFsId, eventImportKey, field, page: clean(child(link, "PAGE")?.value),
        ...(excerpts.length === 1 && excerpts[0].value.length <= 8_000 ? { extractedText: excerpts[0].value } : {}),
      });
      for (const item of excerpts) addText(source, "extract", `cite-${link.line}-${item.line}`, item.value);
    }
  }

  function addEvents(node: Node, participants: string[]) {
    for (const event of node.children) {
      const type = EVENT_TYPES[event.tag as keyof typeof EVENT_TYPES];
      if (!type || event.value.trim() === "N" || !participants.length) continue;
      const importKey = `${fileKey}:e${event.line}`;
      const detail = vital(event);
      const description = clean(event.value.trim() === "Y" ? undefined : event.value, 4_000);
      const eventNotes = clean(notes(event), 4_000);
      for (const personFsId of participants) {
        events.push(treeEventSchema.parse({
          importKey, personFsId, type, role: "primary", date: detail?.date, place: detail?.place,
          customType: type === "custom" ? clean(child(event, "TYPE")?.value) ?? event.tag : undefined,
          description, notes: eventNotes,
        }));
        citationsFor(event, personFsId, importKey, type);
      }
    }
  }

  for (const node of individuals) {
    const fsId = peopleKeys.get(node.xref!)!;
    const names = children(node, "NAME");
    const preferred = name(names[0]);
    const sex = child(node, "SEX")?.value.trim().toUpperCase();
    const death = children(node, "DEAT").find(event => event.value.trim() === "Y" ||
      (event.value.trim() !== "N" && (event.value.trim() || event.children.length > 0)));
    people.push(treePersonSchema.parse({
      fsId, name: { given: preferred.given || (preferred.surname ? "" : "Unknown"), surname: preferred.surname },
      sex: sex === "M" ? "male" : sex === "F" ? "female" : "unknown",
      living: death ? false : undefined, death: vital(death), birth: vital(child(node, "BIRT")),
      deceasedEvidenceNote: death ? `Explicit death entry in GEDCOM (line ${death.line}).` : undefined,
      alternateNames: names.slice(1, 25).map(item => ({ ...name(item), type: clean(child(item, "TYPE")?.value) ?? "Alternate" })),
      notes: clean(notes(node), 4_000),
    }));
    if (names.length > 25) shortenedFields++;
    citationsFor(node, fsId);
    for (const item of names) citationsFor(item, fsId, undefined, "name");
    addEvents(node, [fsId]);
    for (const link of node.children.filter(item => item.tag === "FAMS" || item.tag === "FAMC")) {
      if (!link.pointer || !familyKeys.has(link.pointer)) { ignoredReferences++; continue; }
      const members = memberLinks.get(link.pointer) ?? { spouse: [], child: [] };
      (link.tag === "FAMS" ? members.spouse : members.child).push(node.xref!);
      memberLinks.set(link.pointer, members);
    }
  }

  const pairs = new Set<string>();
  let plannedRows = 0;
  function countRows(added: number) {
    plannedRows += added;
    if (plannedRows > GEDCOM_MAX_ROWS) {
      throw new GedcomError(`This GEDCOM exceeds the ${GEDCOM_MAX_ROWS.toLocaleString("en-US")}-row import limit. Split it into smaller branches.`);
    }
  }
  countRows(people.length + events.length);
  function relationship(type: Relationship["type"], first: string, second: string, childRelationType?: Relationship["childRelationType"]) {
    if (first === second) { ignoredReferences++; return; }
    const key = JSON.stringify([type, ...(type === "Couple" ? [first, second].sort() : [first, second])]);
    if (pairs.has(key)) return;
    pairs.add(key);
    countRows(1);
    relationships.push(treeRelationshipSchema.parse({
      fsId: `R${relationships.length + 1}`, type, person1FsId: first, person2FsId: second, childRelationType,
    }));
  }
  for (const family of families) {
    const linked = memberLinks.get(family.xref!);
    const validPeople = (ids: string[]) => [...new Set(ids)].filter(key => {
      if (peopleKeys.has(key)) return true;
      ignoredReferences++;
      return false;
    });
    // GEDCOM 5.5.1 and 7.0 allow at most one HUSB and one WIFE per FAM; cap total spouses at 2.
    const husbs = validPeople(family.children.filter(item => item.tag === "HUSB" && item.pointer).map(item => item.pointer!));
    const wives = validPeople(family.children.filter(item => item.tag === "WIFE" && item.pointer).map(item => item.pointer!));
    const others = validPeople([
      ...family.children.filter(item => item.tag === "_PARTNER" && item.pointer).map(item => item.pointer!),
      ...(linked?.spouse ?? []),
    ]);
    if (husbs.length > 1) ignoredReferences += husbs.length - 1;
    if (wives.length > 1) ignoredReferences += wives.length - 1;
    const rawSpouses = [...new Set([
      ...(husbs[0] ? [husbs[0]] : []),
      ...(wives[0] ? [wives[0]] : []),
      ...others,
    ])];
    const spouses = rawSpouses.slice(0, GEDCOM_MAX_FAMILY_SPOUSES);
    if (rawSpouses.length > spouses.length) ignoredReferences += rawSpouses.length - spouses.length;

    const rawKids = validPeople([
      ...family.children.filter(item => item.tag === "CHIL" && item.pointer).map(item => item.pointer!),
      ...(linked?.child ?? []),
    ]);
    const kids = rawKids.slice(0, GEDCOM_MAX_FAMILY_CHILDREN);
    if (rawKids.length > kids.length) ignoredReferences += rawKids.length - kids.length;

    for (const [i, spouse] of spouses.entries()) {
      const spouseId = peopleKeys.get(spouse)!;
      for (const partner of spouses.slice(i + 1)) relationship("Couple", spouseId, peopleKeys.get(partner)!);
      for (const kid of kids) {
        const indi = records.get(kid);
        const familyLink = children(indi, "FAMC").find(item => item.pointer === family.xref);
        const pedigree = child(familyLink, "PEDI")?.value.trim().toUpperCase();
        const adoption = children(indi, "ADOP").map(item => child(item, "FAMC")).find(item => item?.pointer === family.xref);
        const adoptiveRole = child(adoption, "ADOP")?.value.trim().toUpperCase();
        const adopted = adoption && (!adoptiveRole || adoptiveRole === "BOTH" ||
          family.children.some(item => item.tag === adoptiveRole && item.pointer === spouse));
        const lineage = adopted || pedigree === "ADOPTED" ? "Adopted"
          : pedigree === "BIRTH" ? "Biological" : pedigree === "FOSTER" ? "Foster"
            : pedigree === "SEALING" ? "Unknown" : undefined;
        relationship("ParentChild", spouseId, peopleKeys.get(kid)!, lineage);
      }
    }
    const participants = spouses.map(key => peopleKeys.get(key)!);
    const prevEvents = events.length;
    addEvents(family, participants);
    countRows(events.length - prevEvents);
    for (const id of [...participants, ...kids.map(key => peopleKeys.get(key)!)]) citationsFor(family, id);
  }

  for (const source of sources.values()) {
    countRows(1 + (source.citations?.length ?? 0) + (source.sourceContents?.length ?? 0) + (source.sourceFacts?.length ?? 0));
    const { citations = [], sourceContents = [], ...base } = source;
    if (!sourceContents.length && citations.length <= 12) {
      treeSourceSchema.parse({ ...base, citations });
    } else {
      for (let i = 0; i < Math.max(1, citations.length, sourceContents.length); i += 6) {
        treeSourceSchema.parse({
          ...base, citations: citations.slice(i, i + 6), sourceContents: sourceContents.slice(i, i + 6),
        });
      }
    }
  }

  if (!people.length && !sources.size) throw new GedcomError("The GEDCOM contains no people or sources to import.");
  function* chunkByLimit<K extends "people" | "relationships" | "events", T>(
    key: K,
    rows: readonly T[],
    maxItems: number,
    maxBytes?: number,
  ) {
    if (!maxBytes) {
      for (let i = 0; i < rows.length; i += maxItems) yield { [key]: rows.slice(i, i + maxItems) } as Record<K, T[]>;
      return;
    }
    const encoder = new TextEncoder();
    let bucket: T[] = [];
    for (const row of rows) {
      if (bucket.length >= maxItems) {
        yield { [key]: bucket } as Record<K, T[]>;
        bucket = [];
      }
      const next = [...bucket, row];
      if (bucket.length && encoder.encode(JSON.stringify({ [key]: next })).byteLength > maxBytes) {
        yield { [key]: bucket } as Record<K, T[]>;
        bucket = [row];
      } else {
        bucket = next;
      }
    }
    if (bucket.length) yield { [key]: bucket } as Record<K, T[]>;
  }
  function* batches(options?: { maxItems?: number; maxBytes?: number }) {
    const size = Math.max(1, Math.min(32, Number.isFinite(options?.maxItems) ? Math.floor(options!.maxItems!) : 32));
    const maxBytes = Number.isFinite(options?.maxBytes) && options!.maxBytes! > 0 ? Math.floor(options!.maxBytes!) : undefined;
    const encoder = maxBytes ? new TextEncoder() : null;
    yield* chunkByLimit("people", people, size, maxBytes);
    yield* chunkByLimit("relationships", relationships, size, maxBytes);
    yield* chunkByLimit("events", events, size, maxBytes);
    let smallSources: Source[] = [];
    let smallItems = 0;
    const perSourceChildren = Math.max(1, Math.min(6, size - 1));
    const packSource = (base: Omit<Source, "citations" | "sourceContents">, citations: NonNullable<Source["citations"]>, sourceContents: NonNullable<Source["sourceContents"]>): Source => ({
      ...base,
      ...(citations.length ? { citations } : {}),
      ...(sourceContents.length ? { sourceContents } : {}),
    });
    for (const source of sources.values()) {
      const { citations = [], sourceContents = [], ...base } = source;
      const singleSize = 1 + citations.length + sourceContents.length;
      const entry = packSource(base, citations, []);
      const singleFitsBytes = !encoder || !maxBytes || encoder.encode(JSON.stringify({ sources: [entry] })).byteLength <= maxBytes;
      if (!sourceContents.length && citations.length <= 12 && singleSize <= size && singleFitsBytes) {
        const exceedsBytes = Boolean(
          encoder && maxBytes && smallSources.length
            && encoder.encode(JSON.stringify({ sources: [...smallSources, entry] })).byteLength > maxBytes,
        );
        if (smallSources.length && (smallItems + singleSize > size || exceedsBytes)) {
          yield { sources: smallSources };
          smallSources = [];
          smallItems = 0;
        }
        smallSources.push(entry);
        smallItems += singleSize;
        continue;
      }
      if (smallSources.length) {
        yield { sources: smallSources };
        smallSources = [];
        smallItems = 0;
      }
      if (!citations.length && !sourceContents.length) {
        yield { sources: [packSource(base, [], [])] };
        continue;
      }
      if (size <= 2) {
        for (const citation of citations) yield { sources: [packSource(base, [citation], [])] };
        for (const content of sourceContents) yield { sources: [packSource(base, [], [content])] };
        continue;
      }
      const step = Math.max(1, Math.min(perSourceChildren, Math.floor((size - 1) / (citations.length && sourceContents.length ? 2 : 1))));
      for (let i = 0; i < Math.max(1, citations.length, sourceContents.length); i += step) {
        const sliceCitations = citations.slice(i, i + step);
        const sliceContents = sourceContents.slice(i, i + step);
        const chunk = { sources: [packSource(base, sliceCitations, sliceContents)] };
        if (
          encoder && maxBytes && (sliceCitations.length + sliceContents.length > 1)
          && encoder.encode(JSON.stringify(chunk)).byteLength > maxBytes
        ) {
          for (const citation of sliceCitations) yield { sources: [packSource(base, [citation], [])] };
          for (const content of sliceContents) yield { sources: [packSource(base, [], [content])] };
        } else {
          yield chunk;
        }
      }
    }
    if (smallSources.length) yield { sources: smallSources };
  }

  return { version, batches, ignoredReferences, shortenedFields, plannedRows };
}
