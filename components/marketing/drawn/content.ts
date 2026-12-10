// Short lines are grounded in lib/site/ideas.ts and the Site Guide's building blocks.
export const MOTTO = "Assist your AI to assist you with your family history.";
export const KEEPS = [
  {
    name: "People",
    text: "Names over time, relationships and the evidence behind them.",
  },
  {
    name: "Sources",
    text: "Original records, photos and memories, with where they came from.",
  },
  {
    name: "Claims",
    text: "What a source says, its support, confidence and review state.",
  },
  {
    name: "Questions",
    text: "Open research problems, plans and searches that came up empty.",
  },
  {
    name: "Research",
    text: "Your AI’s saved reports, with sources and reasoning.",
  },
  {
    name: "Places",
    text: "Locations in their time, with changing names and borders.",
  },
  {
    name: "Stories",
    text: "Private drafts and versions, each with its author.",
  },
] as const;
export const PARTS = [
  {
    id: "census",
    name: "Name the household",
    ai: "Reads names, ages and relationships.",
    kept: "The record’s words, with proposed links to people.",
    tags: ["People", "Sources", "Claims"],
    picture: "household",
  },
  {
    id: "brick-wall",
    name: "Follow the question",
    ai: "Weighs the evidence; plans the next search.",
    kept: "Every source and dead end already tried.",
    tags: ["Questions", "Research"],
    picture: "question",
  },
  {
    id: "queue",
    name: "Keep work moving",
    ai: "Works a job when you open a conversation.",
    kept: "Your Queue, progress and questions waiting for you.",
    tags: ["Questions", "Research"],
    picture: "queue",
  },
  {
    id: "context",
    name: "Place and era",
    ai: "Researches a place or trade in its time.",
    kept: "Background kept separate from evidence about a person.",
    tags: ["Places", "Research"],
    picture: "place",
  },
  {
    id: "photo",
    name: "Capture what you have",
    ai: "Describes a photo; reads the writing.",
    kept: "The original, private and unreviewed until you look.",
    tags: ["Sources", "People"],
    picture: "photo",
  },
  {
    id: "story",
    name: "Tell the story",
    ai: "Drafts a life from dates, places and documents.",
    kept: "A private draft, tied to the evidence used.",
    tags: ["Stories", "Claims"],
    picture: "story",
  },
] as const;

/*
 * The homepage's example family. Every person, date and citation below is
 * invented for illustration: no real person's records, no living people.
 * Ahnentafel numbering: 1 is the subject, 2 and 3 her parents, 2n and 2n+1
 * the father and mother of n.
 */
export const SAMPLE_FAMILY_LABEL = "Example family · The Aldridge–Kerr line";
export const SAMPLE_FAMILY_NOTE =
  "Invented for illustration. These are not real people or real records.";

export type SampleStatus = "sourced" | "unsourced" | "conflict";
export type SampleLine = "pat-pat" | "pat-mat" | "mat-pat" | "mat-mat";
export type SampleCitation = {
  id: string;
  title: string;
  detail: string;
  excerpt: string;
};
export type SampleAncestor = {
  /** Ahnentafel number. */
  id: number;
  name: string;
  /** The short label drawn inside the fan wedge. */
  label: string;
  relation: string;
  born: string;
  died: string;
  birthPlace: string;
  status: SampleStatus;
  /** For a conflict: the other recorded birth year. */
  competing?: string;
  note?: string;
  citations: SampleCitation[];
};

export const SAMPLE_LINE_LABELS: Record<SampleLine, string> = {
  "pat-pat": "Father’s father’s line",
  "pat-mat": "Father’s mother’s line",
  "mat-pat": "Mother’s father’s line",
  "mat-mat": "Mother’s mother’s line",
};

const census = (id: string, year: string, place: string, excerpt: string): SampleCitation => ({
  id,
  title: `${year} census · ${place}`,
  detail: "Sample indexed household entry",
  excerpt,
});
const parish = (id: string, title: string, excerpt: string): SampleCitation => ({
  id,
  title,
  detail: "Sample parish register entry",
  excerpt,
});

export const SAMPLE_ANCESTORS: readonly SampleAncestor[] = [
  {
    id: 1, name: "Margaret Aldridge", label: "Margaret", relation: "Starting person",
    born: "1902", died: "1979", birthPlace: "Leeds, Yorkshire", status: "sourced",
    citations: [census("c-1921-margaret", "1921", "Hamilton, Ontario", "Aldridge, Margaret · daughter · 19 · born England")],
  },
  {
    id: 2, name: "Thomas Aldridge", label: "Thomas Aldridge", relation: "Father",
    born: "1874", died: "1941", birthPlace: "Leeds, Yorkshire", status: "sourced",
    citations: [
      parish("p-1874-thomas", "1874 baptisms · Leeds, Yorkshire", "Thomas, son of William & Ann Aldridge, wool comber; born 14 March 1874"),
      census("c-1881-thomas", "1881", "Leeds, Yorkshire", "Thomas Aldridge · son · 7 · scholar · born Leeds, Yorkshire"),
    ],
  },
  {
    id: 3, name: "Jean Kerr", label: "Jean Kerr", relation: "Mother",
    born: "1876", died: "1950", birthPlace: "Paisley, Renfrewshire", status: "sourced",
    citations: [parish("p-1899-jean", "1899 marriages · Paisley, Renfrewshire", "Thomas Aldridge, 25, mechanic, of Leeds, and Jean Kerr, 23, thread mill worker")],
  },
  {
    id: 4, name: "William Aldridge", label: "William Aldridge", relation: "Paternal grandfather",
    born: "1845", died: "1903", birthPlace: "Leeds, Yorkshire", status: "sourced",
    citations: [census("c-1851-william", "1851", "Leeds, Yorkshire", "William Aldridge · son · 6 · born Leeds")],
  },
  {
    id: 5, name: "Ann Hirst", label: "Ann Hirst", relation: "Paternal grandmother",
    born: "1848", died: "1911", birthPlace: "Bradford, Yorkshire", status: "sourced",
    citations: [census("c-1881-ann", "1881", "Leeds, Yorkshire", "Ann Aldridge · wife · 33 · born Bradford, Yorkshire")],
  },
  {
    id: 6, name: "Robert Kerr", label: "Robert Kerr", relation: "Maternal grandfather",
    born: "1849", died: "1915", birthPlace: "Paisley, Renfrewshire", status: "sourced",
    citations: [census("c-1881-robert", "1881", "Paisley, Renfrewshire", "Robert Kerr · head · 32 · thread twister · born Paisley")],
  },
  {
    id: 7, name: "Isabella Muir", label: "Isabella Muir", relation: "Maternal grandmother",
    born: "1851", died: "1920", birthPlace: "Kilmarnock, Ayrshire", status: "sourced",
    citations: [census("c-1881-isabella", "1881", "Paisley, Renfrewshire", "Isabella Kerr · wife · 30 · born Kilmarnock, Ayrshire")],
  },
  {
    id: 8, name: "James Aldridge", label: "James", relation: "Great-grandfather",
    born: "1818", died: "1879", birthPlace: "Leeds, Yorkshire", status: "sourced",
    citations: [census("c-1851-james", "1851", "Leeds, Yorkshire", "James Aldridge · head · 33 · cloth dresser · born Leeds")],
  },
  {
    id: 9, name: "Mary Wood", label: "Mary", relation: "Great-grandmother",
    born: "1821", died: "1890", birthPlace: "Wakefield, Yorkshire", status: "sourced",
    citations: [census("c-1851-mary", "1851", "Leeds, Yorkshire", "Mary Aldridge · wife · 30 · born Wakefield")],
  },
  {
    id: 10, name: "John Hirst", label: "John", relation: "Great-grandfather",
    born: "1820", died: "1872", birthPlace: "Bradford, Yorkshire", status: "sourced",
    citations: [census("c-1851-john", "1851", "Bradford, Yorkshire", "John Hirst · head · 31 · wool sorter · born Bradford")],
  },
  {
    id: 11, name: "Hannah Firth", label: "Hannah?", relation: "Great-grandmother (hypothesis)",
    born: "abt. 1823", died: "unknown", birthPlace: "Halifax, Yorkshire?", status: "unsourced",
    note: "A hypothesis from one family note. No record names her yet, so she stays in pencil.",
    citations: [],
  },
  {
    id: 12, name: "Alexander Kerr", label: "Alexander", relation: "Great-grandfather",
    born: "1822", died: "1880", birthPlace: "Paisley, Renfrewshire", status: "sourced",
    citations: [census("c-1851-alexander", "1851", "Paisley, Renfrewshire", "Alexander Kerr · head · 29 · weaver · born Paisley")],
  },
  {
    id: 13, name: "Margaret Shaw", label: "Margaret", relation: "Great-grandmother",
    born: "1825", died: "1898", birthPlace: "Greenock, Renfrewshire", status: "sourced",
    citations: [census("c-1851-mshaw", "1851", "Paisley, Renfrewshire", "Margaret Kerr · wife · 26 · born Greenock")],
  },
  {
    id: 14, name: "Hugh Muir", label: "Hugh", relation: "Great-grandfather",
    born: "1824", died: "1889", birthPlace: "Kilmarnock, Ayrshire", status: "conflict", competing: "1826",
    note: "The baptism says 1824; his age in the 1851 census points to 1826.",
    citations: [
      parish("p-1824-hugh", "1824 baptisms · Kilmarnock, Ayrshire", "Hugh, lawful son to Andrew Muir, shoemaker, born 2 May 1824"),
      census("c-1851-hugh", "1851", "Kilmarnock, Ayrshire", "Hugh Muir · head · 25 · shoemaker · born Kilmarnock"),
    ],
  },
  {
    id: 15, name: "Agnes Reid", label: "Agnes", relation: "Great-grandmother",
    born: "1827", died: "1901", birthPlace: "Kilmarnock, Ayrshire", status: "sourced",
    citations: [census("c-1851-agnes", "1851", "Kilmarnock, Ayrshire", "Agnes Muir · wife · 24 · born Kilmarnock")],
  },
];

/** The lineage quarter an ancestor in generation 2 or 3 belongs to. */
export function sampleLine(id: number): SampleLine | null {
  const generation = Math.floor(Math.log2(id));
  if (generation < 2) return null;
  const quarter = Math.floor((id - 2 ** generation) / 2 ** (generation - 2));
  return (["pat-pat", "pat-mat", "mat-pat", "mat-mat"] as const)[quarter];
}

/** The fact the Source Loupe preview opens: Thomas Aldridge’s birth. */
export const SAMPLE_LOUPE_FACT = {
  label: "Born",
  value: "14 Mar 1874 · Leeds, Yorkshire",
  person: "Thomas Aldridge",
} as const;

export type SampleTimelineEvent = {
  year: number;
  kind: "birth" | "marriage" | "census" | "voyage" | "death";
  text: string;
};
export type SampleTimelineTrack = {
  id: number;
  name: string;
  start: number;
  end: number;
  /** Years with no record found yet, drawn as pencil hatching. */
  gap?: [number, number];
  events: SampleTimelineEvent[];
};

export const SAMPLE_TIMELINE: readonly SampleTimelineTrack[] = [
  {
    id: 6, name: "Robert Kerr", start: 1849, end: 1915,
    events: [
      { year: 1849, kind: "birth", text: "Born in Paisley, Renfrewshire" },
      { year: 1873, kind: "marriage", text: "Married Isabella Muir in Kilmarnock" },
      { year: 1881, kind: "census", text: "1881 census: thread twister in Paisley" },
      { year: 1915, kind: "death", text: "Died in Paisley" },
    ],
  },
  {
    id: 2, name: "Thomas Aldridge", start: 1874, end: 1941, gap: [1907, 1920],
    events: [
      { year: 1874, kind: "birth", text: "Born 14 March in Leeds, Yorkshire" },
      { year: 1881, kind: "census", text: "1881 census: scholar, aged 7, in Leeds" },
      { year: 1899, kind: "marriage", text: "Married Jean Kerr in Paisley" },
      { year: 1906, kind: "voyage", text: "Sailed Liverpool to Quebec with his family" },
      { year: 1921, kind: "census", text: "1921 census: machinist in Hamilton, Ontario" },
      { year: 1941, kind: "death", text: "Died in Hamilton, Ontario" },
    ],
  },
  {
    id: 3, name: "Jean Kerr", start: 1876, end: 1950,
    events: [
      { year: 1876, kind: "birth", text: "Born in Paisley, Renfrewshire" },
      { year: 1891, kind: "census", text: "1891 census: thread mill worker in Paisley" },
      { year: 1899, kind: "marriage", text: "Married Thomas Aldridge in Paisley" },
      { year: 1950, kind: "death", text: "Died in Hamilton, Ontario" },
    ],
  },
  {
    id: 1, name: "Margaret Aldridge", start: 1902, end: 1979, gap: [1922, 1938],
    events: [
      { year: 1902, kind: "birth", text: "Born in Leeds, Yorkshire" },
      { year: 1921, kind: "census", text: "1921 census: daughter, aged 19, in Hamilton" },
      { year: 1979, kind: "death", text: "Died in Hamilton, Ontario" },
    ],
  },
];

export type SamplePlace = { id: string; name: string; lng: number; lat: number; /** Label on the left of the marker. */ labelLeft?: boolean };
export const SAMPLE_PLACES: readonly SamplePlace[] = [
  { id: "kilmarnock", name: "Kilmarnock", lng: -4.5, lat: 55.61, labelLeft: true },
  { id: "paisley", name: "Paisley", lng: -4.42, lat: 55.85 },
  { id: "leeds", name: "Leeds", lng: -1.55, lat: 53.8 },
  { id: "liverpool", name: "Liverpool", lng: -2.98, lat: 53.41, labelLeft: true },
  { id: "quebec", name: "Quebec", lng: -71.21, lat: 46.81, labelLeft: true },
  { id: "hamilton", name: "Hamilton", lng: -79.87, lat: 43.26 },
];
export type SampleMove = { id: string; year: string; from: string; to: string; text: string };
export const SAMPLE_MOVES: readonly SampleMove[] = [
  { id: "m1", year: "1873", from: "kilmarnock", to: "paisley", text: "Isabella Muir marries Robert Kerr and settles in Paisley." },
  { id: "m2", year: "1899", from: "paisley", to: "leeds", text: "Jean Kerr marries Thomas Aldridge and moves to Leeds." },
  { id: "m3", year: "1906", from: "liverpool", to: "quebec", text: "The family sails from Liverpool to Quebec." },
  { id: "m4", year: "1906", from: "quebec", to: "hamilton", text: "They settle in Hamilton, Ontario." },
];
/** Countries shaded on the example map: where the family began and ended. */
export const SAMPLE_SHADED_COUNTRIES = ["United Kingdom", "Canada"] as const;
