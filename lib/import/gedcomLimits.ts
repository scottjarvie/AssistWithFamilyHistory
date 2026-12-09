export const GEDCOM_MAX_BYTES = 3 * 1024 * 1024;
/** Decoded UTF-8 allowance so a 3 MiB ANSEL/Windows-1252 file does not fail after decoding. */
export const GEDCOM_MAX_UTF8_BYTES = 4 * 1024 * 1024;
export const GEDCOM_MAX_ROWS = 20_000;
export const GEDCOM_MAX_FAMILY_SPOUSES = 2;
export const GEDCOM_MAX_FAMILY_CHILDREN = 100;
