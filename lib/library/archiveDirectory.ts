export type ArchiveDirectoryEntry = {
  name: string;
  era: string;
  href: string;
  focus: string;
  needsLogin: boolean;
  needsBrowserJS: boolean;
  freeImages: boolean;
};

export type ArchiveDirectoryRegion = {
  region: string;
  entries: readonly ArchiveDirectoryEntry[];
};

export const ARCHIVE_DIRECTORY: readonly ArchiveDirectoryRegion[] = [
  {
    region: "International",
    entries: [
      {
        name: "Find a Grave",
        era: "17th century–present",
        href: "https://www.findagrave.com/memorial/search",
        focus: "Free searchable memorials, headstone photos, family links, and obituary clippings; works well without login or JS.",
        needsLogin: false,
        needsBrowserJS: false,
        freeImages: true,
      },
      {
        name: "BillionGraves",
        era: "18th century–present",
        href: "https://billiongraves.com/search",
        focus: "GPS-tagged headstone records worldwide. Use a signed-in browser for people search, which may present reCAPTCHA. Full images depend on account access and collection.",
        needsLogin: true,
        needsBrowserJS: true,
        freeImages: false,
      },
      {
        name: "FamilySearch Catalog",
        era: "Varies by locality",
        href: "https://www.familysearch.org/en/search/catalog",
        focus: "Parish registers, local histories, civil records, microfilm, and digitized collections (requires signed-in FamilySearch browser).",
        needsLogin: true,
        needsBrowserJS: true,
        freeImages: true,
      },
      {
        name: "WikiTree",
        era: "Historical–present",
        href: "https://www.wikitree.com/",
        focus: "Collaborative single-family-tree profiles, source citations, and cross-referenced research notes (free to browse subject to living-person privacy and copyright rules). Web requests may encounter WAF/browser checks and strict HTTP 429 rate limits; pace requests and schedule 429 retries in the Queue with nextRetryAt.",
        needsLogin: false,
        needsBrowserJS: true,
        freeImages: true,
      },
    ],
  },
  {
    region: "United States",
    entries: [
      {
        name: "NARA 1950 U.S. Census",
        era: "1950",
        href: "https://1950census.archives.gov/",
        focus: "Direct free name search and downloadable 1950 federal population schedule images.",
        needsLogin: false,
        needsBrowserJS: true,
        freeImages: true,
      },
      {
        name: "Chronicling America (Library of Congress)",
        era: "1756–1963",
        href: "https://www.loc.gov/collections/chronicling-america/",
        focus: "Free searchable historic U.S. newspapers with obituaries, marriage notices, and local news via the Library of Congress collection (supports the loc.gov ?fo=json API).",
        needsLogin: false,
        needsBrowserJS: false,
        freeImages: true,
      },
      {
        name: "Utah State Archives — Death Certificates",
        era: "1905–1970",
        href: "https://archives.utah.gov/research/index-death/",
        focus: "Free online Utah death certificate index and downloadable certificate scans for 1905–1970 (later years require a separate request; interactive search uses browser JS).",
        needsLogin: false,
        needsBrowserJS: true,
        freeImages: true,
      },
      {
        name: "Utah Cemeteries & Burials Database (Utah SHPO)",
        era: "19th century–present",
        href: "https://ushpo.utah.gov/cemetery/",
        focus: "Free statewide Utah cemetery and burial plot index (Utah SHPO / Division of State History, including Salt Lake City Cemetery plots). Basic name search loads in HTML; Advanced Search and cemetery filters require browser JS.",
        needsLogin: false,
        needsBrowserJS: true,
        freeImages: false,
      },
      {
        name: "Missouri Digital Heritage — Death Certificates",
        era: "1910–1975",
        href: "https://s1.sos.mo.gov/records/Archives/ArchivesMvc/DeathCertificates",
        focus: "Free searchable Missouri death certificate index (50+ years after death) and downloadable certificate scans.",
        needsLogin: false,
        needsBrowserJS: false,
        freeImages: true,
      },
      {
        name: "National Archives census records",
        era: "1790–1950",
        href: "https://www.archives.gov/research/census",
        focus: "Federal population schedules, surviving substitutes, and institutional enumerations.",
        needsLogin: false,
        needsBrowserJS: false,
        freeImages: true,
      },
      {
        name: "National Archives immigration records",
        era: "19th and 20th centuries",
        href: "https://www.archives.gov/research/immigration",
        focus: "Passenger arrivals, naturalizations, visas, and related record groups.",
        needsLogin: false,
        needsBrowserJS: false,
        freeImages: true,
      },
      {
        name: "Library of Congress Sanborn Maps",
        era: "1867–1981",
        href: "https://www.loc.gov/collections/sanborn-maps/about-this-collection/",
        focus: "Fire insurance maps for street addresses, building footprints, and businesses.",
        needsLogin: false,
        needsBrowserJS: false,
        freeImages: true,
      },
    ],
  },
  {
    region: "Canada",
    entries: [
      {
        name: "Library and Archives Canada censuses",
        era: "1825–1931",
        href: "https://www.canada.ca/en/library-archives/collection/research-help/genealogy-family-history/censuses.html",
        focus: "Pre-Confederation returns, Dominion censuses, and Prairie Provinces schedules.",
        needsLogin: false,
        needsBrowserJS: true,
        freeImages: true,
      },
    ],
  },
  {
    region: "England and Wales",
    entries: [
      {
        name: "FreeBMD",
        era: "1837–1999, coverage varies",
        href: "https://www.freebmd.org.uk/",
        focus: "Volunteer transcriptions of the civil registration indexes for births, marriages, and deaths in England and Wales.",
        needsLogin: false,
        needsBrowserJS: false,
        freeImages: false,
      },
      {
        name: "The National Archives census guide",
        era: "1841–1921",
        href: "https://www.nationalarchives.gov.uk/help-with-your-research/research-guides/census-records/",
        focus: "Households, enumeration districts, street indexes, and coverage by census year.",
        needsLogin: false,
        needsBrowserJS: false,
        freeImages: false,
      },
    ],
  },
  {
    region: "United Kingdom",
    entries: [
      {
        name: "FreeCEN",
        era: "1841–1911, coverage varies",
        href: "https://www.freecen.org.uk/",
        focus: "Free census transcriptions with household details and coverage by county and census year.",
        needsLogin: false,
        needsBrowserJS: false,
        freeImages: false,
      },
      {
        name: "FreeREG",
        era: "16th century onward",
        href: "https://www.freereg.org.uk/",
        focus: "Free transcriptions of baptisms, marriages, and burials from parish and other church registers.",
        needsLogin: false,
        needsBrowserJS: false,
        freeImages: false,
      },
    ],
  },
  {
    region: "Scotland",
    entries: [
      {
        name: "ScotlandsPeople",
        era: "16th century onward",
        href: "https://www.scotlandspeople.gov.uk/",
        focus: "National Records of Scotland indexes for statutory registers, churches, censuses, and more. Many image views and downloads require credits.",
        needsLogin: true,
        needsBrowserJS: true,
        freeImages: false,
      },
    ],
  },
  {
    region: "Ireland",
    entries: [
      {
        name: "National Archives of Ireland genealogy collections",
        era: "19th and early 20th centuries",
        href: "https://nationalarchives.ie/collections/genealogy-website/",
        focus: "Census returns, tithe records, and wills — note: online genealogy microsites are currently offline for redevelopment (check page for restoration status or Reading Room access).",
        needsLogin: false,
        needsBrowserJS: false,
        freeImages: false,
      },
    ],
  },
  {
    region: "Australia",
    entries: [
      {
        name: "National Archives of Australia immigration and citizenship",
        era: "20th century onward, with earlier holdings",
        href: "https://www.naa.gov.au/explore-collection/immigration-and-citizenship",
        focus: "Passenger arrivals, naturalization, citizenship, and post-war migration records.",
        needsLogin: false,
        needsBrowserJS: true,
        freeImages: true,
      },
    ],
  },
] as const;
