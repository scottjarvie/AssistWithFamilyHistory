export const ARCHIVE_DIRECTORY = [
  {
    region: "International",
    entries: [
      { name: "FamilySearch Catalog", era: "Varies by locality", href: "https://www.familysearch.org/en/search/catalog", focus: "Parish registers, local histories, civil records, microfilm, and digitized collections." },
    ],
  },
  {
    region: "United States",
    entries: [
      { name: "National Archives census records", era: "1790–1950", href: "https://www.archives.gov/research/census", focus: "Federal population schedules, surviving substitutes, and institutional enumerations." },
      { name: "National Archives immigration records", era: "19th and 20th centuries", href: "https://www.archives.gov/research/immigration", focus: "Passenger arrivals, naturalizations, visas, and related record groups." },
      { name: "Library of Congress Sanborn Maps", era: "1867–1981", href: "https://www.loc.gov/collections/sanborn-maps/about-this-collection/", focus: "Fire insurance maps for street addresses, building footprints, and businesses." },
    ],
  },
  {
    region: "Canada",
    entries: [
      { name: "Library and Archives Canada censuses", era: "1825–1931", href: "https://www.canada.ca/en/library-archives/collection/research-help/genealogy-family-history/censuses.html", focus: "Pre-Confederation returns, Dominion censuses, and Prairie Provinces schedules." },
    ],
  },
  {
    region: "England and Wales",
    entries: [
      { name: "The National Archives census guide", era: "1841–1921", href: "https://www.nationalarchives.gov.uk/help-with-your-research/research-guides/census-%20records/", focus: "Households, enumeration districts, street indexes, and coverage by census year." },
    ],
  },
  {
    region: "Ireland",
    entries: [
      { name: "National Archives of Ireland genealogy collections", era: "19th and early 20th centuries", href: "https://nationalarchives.ie/collections/genealogy-website/", focus: "Census returns and fragments, tithe records, wills, and other family history collections." },
    ],
  },
  {
    region: "Australia",
    entries: [
      { name: "National Archives of Australia immigration and citizenship", era: "20th century onward, with earlier holdings", href: "https://www.naa.gov.au/explore-collection/immigration-and-citizenship", focus: "Passenger arrivals, naturalization, citizenship, and post-war migration records." },
    ],
  },
] as const;
