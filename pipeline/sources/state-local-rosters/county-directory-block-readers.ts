// Shared county-directory helpers and secondary layout readers:
// - County-scoped jurisdiction membership matching (checking parent_key plus office-list county GEOIDs).
// - Unified embedded document date extraction (PDF metadata + HTML modified metadata) that treats
//   dynamic site clock dates matching `readOn` as undated.
// - Unified old-edition post-vote seat filter (emitting only seats proven not voted since the
//   edition date).
// - Census-anchored block, multi-column, title-above-name, repeated-cell, and dotted-title reader
//   for municipal county directories, strictly excluding mixed two-column / old-edition lists.
// - County district table reader (4 layouts + county-scoped unit aliaser) for school boards,
//   cities, and special districts, excluding non-commissioner Secretary and staff lines.
import type { BJurisdiction } from '@citizenrun/shared';
import type { CountyLocalDirectoryEntry } from '../../lib/data-files.ts';
import {
  isTermCurrentForElection,
  normalizeTermEndIso,
} from '../../stages/local/roster-retention.ts';
import { isPdfBytes, normalizeCase } from './batch23-shared.ts';
import {
  directoryRow,
  holderName,
  isNonPersonDirectoryPhrase,
  rowCarriesContact,
  words,
  type DirectoryRow,
  type DirectoryUnitKind,
  type HolderName,
} from './types.ts';

/**
 * Jurisdiction record optionally enriched with county GEOIDs from the office inventory so
 * municipalities, townships, and districts whose `parent_key` points to `state:*` still resolve
 * cleanly to every county they belong to.
 */
export type CountyScopedJurisdiction = BJurisdiction & {
  readonly county_geoid?: string | null;
  readonly county_geoids?: readonly string[];
};

/**
 * True when `unit` belongs to the 5-digit `countyGeoid`, checking `parent_key` first and falling
 * back to office-inventory county GEOIDs attached before the reader runs.
 */
export function unitBelongsToCounty(unit: CountyScopedJurisdiction, countyGeoid: string): boolean {
  const countyParent = `county:${countyGeoid}`;
  if (unit.parent_key === countyParent) return true;
  if (unit.county_geoid === countyGeoid) return true;
  if (unit.county_geoids !== undefined && unit.county_geoids.includes(countyGeoid)) return true;
  return false;
}

// --- Unified undated-page & embedded document date helpers ---

const MONTHS_MAP: Readonly<Record<string, string>> = {
  jan: '01',
  january: '01',
  feb: '02',
  february: '02',
  mar: '03',
  march: '03',
  apr: '04',
  april: '04',
  may: '05',
  jun: '06',
  june: '06',
  jul: '07',
  july: '07',
  aug: '08',
  august: '08',
  sep: '09',
  sept: '09',
  september: '09',
  oct: '10',
  october: '10',
  nov: '11',
  november: '11',
  dec: '12',
  december: '12',
};

/** Standard undated-page provenance marker appended to `quote` when `asOf` is null. */
export function formatUndatedProvenanceNote(readOn: string): string {
  return `[undated page; read ${readOn}]`;
}

/** Directories whose live HTML pages print today's dynamic server/client clock date. */
export const DYNAMIC_CLOCK_DATE_DIRECTORIES: ReadonlySet<string> = new Set([
  'sd-davison-townships-directory',
]);

/** Extracts an ISO `YYYY-MM-DD` date from PDF XMP or `/ModDate` / `/CreationDate` metadata. */
export function extractEmbeddedPdfDate(bytes: Buffer): string | null {
  const latin = bytes.toString('latin1');
  const xmp = /xmp:(?:Modify|Create)Date>(\d{4}-\d{2}-\d{2})/u.exec(latin);
  if (xmp?.[1]) return xmp[1];
  const meta = /\/(?:ModDate|CreationDate)\s*\(D:(\d{4})(\d{2})(\d{2})/u.exec(latin);
  if (meta?.[1] && meta[2] && meta[3]) return `${meta[1]}-${meta[2]}-${meta[3]}`;
  return null;
}

function parseIsoOrWrittenDate(raw: string): string | null {
  const trimmed = words(raw);
  const iso = /(?<!\d)(20\d{2})-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])(?!\d)/u.exec(trimmed);
  if (iso?.[1] && iso[2] && iso[3]) return `${iso[1]}-${iso[2]}-${iso[3]}`;

  const slash = /\b(0?[1-9]|1[0-2])\/(0?[1-9]|[12]\d|3[01])\/(20\d{2})\b/u.exec(trimmed);
  if (slash?.[1] && slash[2] && slash[3]) {
    return `${slash[3]}-${slash[1].padStart(2, '0')}-${slash[2].padStart(2, '0')}`;
  }

  const mdy = /\b([A-Za-z]+)\.?\s+(\d{1,2}),?\s+(20\d{2})\b/u.exec(trimmed);
  if (mdy?.[1] && mdy[2] && mdy[3]) {
    const m = MONTHS_MAP[mdy[1].toLowerCase()];
    if (m !== undefined) {
      return `${mdy[3]}-${m}-${mdy[2].padStart(2, '0')}`;
    }
  }
  return null;
}

/**
 * Extracts an embedded last-modified date from HTML metadata (OpenGraph `article:modified_time`,
 * Dublin Core `dcterms.modified`, `last-modified` meta tag, JSON-LD `dateModified`, or explicit
 * `Last Updated:` / `Modified:` markup).
 *
 * Dynamic clock dates matching `readOn` (for example a page footer printing today's clock date
 * like Davison County SD) are rejected and treated as undated (`null`).
 */
export function extractHtmlModifiedDate(
  html: string,
  readOn: string,
  opts?: { readonly directory?: string },
): string | null {
  if (opts?.directory !== undefined && DYNAMIC_CLOCK_DATE_DIRECTORIES.has(opts.directory)) {
    return null;
  }

  const metaPatterns: readonly RegExp[] = [
    /<meta[^>]+(?:property|name)\s*=\s*["'](?:article:modified_time|og:updated_time|dcterms\.modified|dc\.date\.modified|last-modified|revised)["'][^>]+content\s*=\s*["']([^"']+)["']/iu,
    /<meta[^>]+content\s*=\s*["']([^"']+)["'][^>]+(?:property|name)\s*=\s*["'](?:article:modified_time|og:updated_time|dcterms\.modified|dc\.date\.modified|last-modified|revised)["']/iu,
    /"dateModified"\s*:\s*"([^"]+)"/iu,
  ];
  for (const re of metaPatterns) {
    const m = re.exec(html);
    if (m?.[1] !== undefined) {
      const parsed = parseIsoOrWrittenDate(m[1]);
      if (parsed !== null && parsed < readOn) return parsed;
    }
  }

  // Fallback: explicit "Last Updated / Revised / Modified" notice in HTML text, never accepting
  // today's clock date (`parsed === readOn`) or future dates.
  const textNotice =
    /\b(?:last\s+(?:updated|modified)|revised|updated\s+on|page\s+updated)\s*:?\s*([A-Za-z]+\.?\s+\d{1,2},?\s+20\d{2}|\d{1,2}\/\d{1,2}\/20\d{2}|20\d{2}-\d{2}-\d{2})/iu.exec(
      html.replace(/<[^>]+>/gu, ' '),
    );
  if (textNotice?.[1] !== undefined) {
    const parsed = parseIsoOrWrittenDate(textNotice[1]);
    if (parsed !== null && parsed < readOn) return parsed;
  }

  return null;
}

/**
 * Extracts an embedded document date from raw bytes (PDF metadata or HTML modified metadata),
 * treating dynamic clock dates matching `readOn` as undated (`null`).
 */
export function extractEmbeddedDocumentDate(input: {
  readonly format: CountyLocalDirectoryEntry['format'];
  readonly bytes: Buffer;
  readonly readOn: string;
  readonly directory?: string;
}): string | null {
  if (input.format === 'pdf' && isPdfBytes(input.bytes)) {
    const pdfDate = extractEmbeddedPdfDate(input.bytes);
    if (pdfDate === null) return null;
    if (
      input.directory !== undefined &&
      DYNAMIC_CLOCK_DATE_DIRECTORIES.has(input.directory) &&
      pdfDate === input.readOn
    ) {
      return null;
    }
    return pdfDate;
  }
  if (input.format === 'html') {
    return extractHtmlModifiedDate(
      input.bytes.toString('utf8'),
      input.readOn,
      input.directory !== undefined ? { directory: input.directory } : undefined,
    );
  }
  return null;
}

function toComparableDate(raw: string): string | null {
  const trimmed = raw.trim();
  if (/^\d{4}-\d{2}-\d{2}$/u.test(trimmed)) return trimmed;
  if (/^\d{4}-\d{2}$/u.test(trimmed)) return `${trimmed}-01`;
  if (/^\d{4}$/u.test(trimmed)) return `${trimmed}-01-01`;
  return null;
}

/**
 * Seven older county editions whose staggered or multi-year seats are read while filtering out
 * every seat that stood for vote since the edition date.
 */
export const OLD_EDITION_PARTIAL_READ_DIRECTORIES: ReadonlySet<string> = new Set([
  'ca-san-bernardino-local-directory',
  'tx-brazoria-local-directory',
  'mn-wabasha-local-directory',
  'mn-kittson-local-directory',
  'mn-traverse-local-directory',
  'nd-pembina-townships-directory',
  'mn-olmsted-march-2024-townships',
  'pa-lawrence-township-supervisors',
  'pa-lawrence-school-boards',
  'pa-lawrence-mayors',
  'pa-lawrence-tax-collectors',
]);

/**
 * True when an office seat from an older edition (`editionDate < lastElectionDate`) can still be
 * safely emitted because an explicit `termEnd` proves it was NOT up for election at
 * `lastElectionDate` and remains current on `readOn`.
 *
 * Rows without an explicit `termEnd`, or rows whose term ended on/before `lastElectionDate` or
 * `readOn`, return `false` so contested post-edition winners are never overwritten by stale boards.
 */
export function isSeatNotVotedSinceEdition(input: {
  readonly editionDate: string | null;
  readonly lastElectionDate: string | null;
  readonly termEnd: string | null;
  readonly termStart?: string | null;
  readonly readOn: string;
  readonly state: string;
  readonly unitKind: DirectoryUnitKind;
}): boolean {
  if (input.lastElectionDate === null || input.editionDate === null) return true;
  const ed = toComparableDate(input.editionDate);
  if (ed === null || ed >= input.lastElectionDate) return true;
  if (input.termEnd === null) return false;

  const normalizedEnd = normalizeTermEndIso(input.termEnd, {
    state: input.state,
    unitKind: input.unitKind,
  });
  if (normalizedEnd === null) return false;

  // Reject any seat whose term ended on/before the election year handover window or before readOn.
  if (normalizedEnd <= input.readOn) return false;
  if (normalizedEnd <= input.lastElectionDate) return false;

  // If the term ends in the same calendar year as the election (e.g., Nov 2026 election for a
  // seat ending Dec 2026 or Jan 2027), that seat was on the post-edition ballot!
  const electionYear = Number(input.lastElectionDate.slice(0, 4));
  const electionMonth = Number(input.lastElectionDate.slice(5, 7));
  const endYear = Number(normalizedEnd.slice(0, 4));
  const endMonth = Number(normalizedEnd.slice(5, 7));
  if (Number.isFinite(electionYear) && Number.isFinite(endYear)) {
    if (endYear < electionYear) return false;
    if (endYear === electionYear) return false;
    // November election -> January handover of the following year (e.g. Nov 2026 -> Jan 2027).
    if (electionMonth >= 10 && endYear === electionYear + 1 && endMonth <= 1) {
      return false;
    }
  }

  // Also ensure the term does not claim to start after the edition date.
  if (input.termStart !== null && input.termStart !== undefined) {
    const startComp = toComparableDate(input.termStart);
    if (startComp !== null && startComp > ed) return false;
  }

  return isTermCurrentForElection(input.termEnd, input.lastElectionDate, input.readOn);
}

// --- Part 8: Census-anchored municipal block / column / title-over-name reader ---

/**
 * Directories explicitly excluded from the Census-anchored municipal block reader because they
 * are old editions, mixed two-column layouts, or have parser faults requiring dedicated readers.
 */
export const BLOCK_HEADING_READER_EXCLUDED_DIRECTORIES: ReadonlySet<string> = new Set([
  'mi-oakland-county-directory',
  'mi-benzie-directory',
  'il-vermilion-local-directory',
  'wi-iowa-local-directory',
  'ny-essex-local-directory',
  'ny-herkimer-local-directory',
  'mi-chippewa-local-directory',
  'mo-boonslick-region-municipal-directory',
  'wv-region3-regional-directory',
  'mo-carroll-municipal-directory',
  'oh-ottawa-local-directory',
  'oh-defiance-townships-directory',
  'ks-smith-townships-directory',
  'ny-cattaraugus-local-directory',
  'oh-hardin-townships-directory',
  'oh-warren-local-directory',
  'wi-jefferson-local-directory',
  'mi-shiawassee-directory',
]);

const KIND_KEYWORDS: Readonly<Record<string, readonly string[]>> = {
  town: ['town'],
  township: ['township', 'twp'],
  village: ['village'],
  city: ['city'],
  borough: ['borough'],
};

const MUNICIPAL_KINDS: ReadonlySet<DirectoryUnitKind> = new Set([
  'town',
  'township',
  'village',
  'city',
  'borough',
]);

function normHeading(s: string): string {
  return s
    .toLowerCase()
    .replace(/\bst\b\.?/gu, 'saint')
    .replace(/\bmt\b\.?/gu, 'mount')
    .replace(/&/gu, ' and ')
    .replace(/[^a-z0-9]+/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim();
}

function squashHeading(s: string): string {
  return normHeading(s).replace(/ /gu, '');
}

function corePlaceName(name: string): string {
  return name.replace(/\b(charter township|township|town|village|city|borough)\b\s*$/iu, '').trim();
}

const BLOCK_BAD_NAME_WORD_RE =
  /\b(election|districts?|road|service|services|control|city|county|town|towns|township|village|poll\w*|place|office|officer|officers|hall|term|expires?|vacan\w*|appoint\w*|vote|voters?|phone|email|fax|website|board|members?|council\w*|mayor|clerk|treasurer|trustees?|supervisors?|assess\w*|appraisal\w*|inspect\w*|animal|dog|registrar|records?|statistics|year|next|schools?|water|fire|sewer|sanitary|library|parks?|hours|monday|tuesday|wednesday|thursday|friday|saturday|sunday|meetings?|street|avenue|ave|box|suite|rights|click|contact|information|home|cell|work|department|dept|public|works|health|police|chief|manager|administrator|attorney|judge|court|state|senate|senator|governor|representative|commission\w*|director|chair\w*|secretary|deputy|garage|highway|hwy|drive|lane|route|rural|llc|inc|same|above|open|none|ward|wards|population|p\.?\s*o\.?|fiscal|bookkeeper|budget|historian|constable|zoning|building|weed|engineer|marshal|justice|recycl\w*|maintenance|patrol|operator|webpage|collector)\b/iu;

const BLOCK_OTHER_SECTION_RE =
  /\b(school|schools|fire (?:protection )?district|fire department|library|sanitary|committee|commission\b|county board|departments?|cemetery|hospital|lake district|drainage|court|sheriff|state of|congress|assembly|index|page)\b/iu;

const BLOCK_SINGLE_SEAT_RE =
  /^(?:Clerk|Treasurer|Clerk-Treasurer|Mayor|Village President|Fiscal Officer|Town Board Chair|Highway Commissioner)$/;

/** Parses a clean person name for the Census-anchored block and district-table readers. */
export function parseBlockPersonName(raw: string): string | null {
  let s = raw
    .replace(/\s*term\s*exp.*$/iu, '')
    .replace(/\([^)]*\)/gu, ' ')
    .replace(/\*+/gu, ' ')
    .replace(/\s[-–—]\s.*$/u, '')
    .replace(/,\s*(?:[NSEW]?\d).*$/u, '')
    .replace(/\s+(?:[NSEW]?\d).*$/u, '')
    .replace(
      /,\s*(?:chair\w*|chm|supervisor|clerk|treasurer|president|trustee|appointed|appt|interim)\b.*$/iu,
      '',
    )
    .replace(/[;:,.\s]+$/u, '')
    .replace(/^[;:,.\s-]+/u, '')
    .replace(/\s+/gu, ' ')
    .trim();
  s = s.replace(/(Jr|Sr)$/u, '$1.');

  if (s === '' || /[\d@/|]/u.test(s) || BLOCK_BAD_NAME_WORD_RE.test(s)) return null;
  if (isNonPersonDirectoryPhrase(s)) return null;

  const tokens = s.replace(/,/gu, '').split(' ');
  if (tokens.length < 2 || tokens.length > 5) return null;
  if (
    !tokens.every(
      (w) =>
        /^["“(]?[A-Z][\p{L}.'’"”)-]*$/u.test(w) ||
        /^(de|van|von|der|den|la|le|du|ter|dos)$/u.test(w),
    )
  ) {
    return null;
  }
  if (tokens.filter((w) => w.replace(/[^\p{L}]/gu, '').length > 1).length < 2) return null;

  if (s === s.toUpperCase()) {
    s = s
      .toLowerCase()
      .replace(/(^|[\s'’"“-])(\p{L})/gu, (m) => m.toUpperCase())
      .replace(/\bMc(\p{L})/gu, (_m, c: string) => `Mc${c.toUpperCase()}`);
  }
  return s;
}

export type BlockTitleSpec =
  | { readonly skip: true; readonly villageHint?: true }
  | {
      readonly skip?: false;
      readonly officeTitle: string;
      readonly role?: string;
      readonly many?: boolean;
    };

/**
 * Classifies a title fragment (with dotted/dashed tails already trimmed) into an elected
 * municipal office or an explicit skip signal. Returns `null` when the text is not a title.
 */
export function classifyBlockTitle(
  raw: string,
  kind: DirectoryUnitKind,
  state: string,
): { readonly spec: BlockTitleSpec; readonly rest: string } | null {
  const s = raw
    .replace(/^[\s•*-]+/u, '')
    .replace(
      /^(?:town(?:ship)?|village|city|twp\.?)\s+(?=clerk|treas|chair|superv|trust|presid|council|assess|board|mayor|highway|road)/iu,
      '',
    )
    .replace(/[.…·_\-–—]{2,}(?=\s|$)/gu, ' ')
    .trim();
  if (s === '') return null;

  const isTown = kind === 'town' || kind === 'township';
  const st = state.toUpperCase();

  if (
    /^(?:chief\b|secretary|bookkeeper|budget|registrar|historian|code\s+enf|planning|court|dog\s+control|deputy|asst|assistant|constable|zoning|building|fire|weed|attorney|engineer|animal|police|librar|water|sewer|street|inspector|emergency|garage|meets|meeting|website|office\s+hours|hours|office|hall|polling|assess(?:or|ment)|appraiser|superintendent|administrator|manager|public\s+works|marshal|municipal\s+judge|justice|park|recycl|health|maintenance|patrol|operator|webpage|contact|phone|address|city-zip|email|cell|fax|tax\s+collector)\b/iu.test(
      s,
    )
  ) {
    return { spec: { skip: true }, rest: '' };
  }

  let m: RegExpExecArray | null;
  if (
    (m = /^clerk\s*[/&\s-]+\s*(?:and\s+)?treas(?:urer|\.)?\b[\s:.\-–—]*(.*)$/iu.exec(s)) !== null ||
    (m = /^(?:clk\s*[/ -]?\s*trea?s\.?)[\s:.\-–—]*(.*)$/iu.exec(s)) !== null
  ) {
    return { spec: { officeTitle: 'Clerk-Treasurer' }, rest: m[1] ?? '' };
  }
  if (
    (m =
      /^(?:supervisor\s*[-–,/]\s*)?(?:board\s+)?(?:chair(?:man|person|woman)?|chm\.?)\b(?:\s*of\s+(?:the\s+)?board)?[\s:.\-–—]*(.*)$/iu.exec(
        s,
      )) !== null
  ) {
    return {
      spec: isTown
        ? st === 'WI'
          ? { officeTitle: 'Town Board Chair', role: 'Chair' }
          : { officeTitle: 'Supervisor', role: 'Chair' }
        : { skip: true },
      rest: m[1] ?? '',
    };
  }
  if ((m = /^(?:vice[-\s]*chair\w*)\b[\s:.\-–—]*(.*)$/iu.exec(s)) !== null) {
    return {
      spec: isTown ? { officeTitle: 'Supervisor', role: 'Vice Chair' } : { skip: true },
      rest: m[1] ?? '',
    };
  }
  if (
    (m =
      /^(?:township\s+)?(?:superv(?:isors?|\.)?|supv?s?\.?)[-\s]*(?:#?\s*\d\b|i{1,3}\b|(?:seat|position|pos\.?)\s*\w\b|[A-E]\b(?=\s*[|:]|\s*$))?[\s:.\-–—]*(.*)$/iu.exec(
        s,
      )) !== null
  ) {
    return {
      spec: isTown
        ? { officeTitle: 'Supervisor', many: st !== 'IL' && st !== 'MI' }
        : { skip: true },
      rest: m[1] ?? '',
    };
  }
  if ((m = /^clerk\b[\s:.\-–—]*(.*)$/iu.exec(s)) !== null) {
    return { spec: { officeTitle: 'Clerk' }, rest: m[1] ?? '' };
  }
  if ((m = /^treas(?:urer|\.)?\b[\s:.\-–—]*(.*)$/iu.exec(s)) !== null) {
    return { spec: { officeTitle: 'Treasurer' }, rest: m[1] ?? '' };
  }
  if ((m = /^president\b(?!\s*pro)[\s:.\-–—]*(.*)$/iu.exec(s)) !== null) {
    return {
      spec:
        kind === 'village'
          ? { officeTitle: 'Village President', role: 'President' }
          : { skip: true },
      rest: m[1] ?? '',
    };
  }
  if ((m = /^mayor\b(?!\s*pro)[\s:.\-–—]*(.*)$/iu.exec(s)) !== null) {
    return { spec: { officeTitle: 'Mayor' }, rest: m[1] ?? '' };
  }
  if ((m = /^trustees?\b\s*(?:#?\s*\d\b)?[\s:.\-–—]*(.*)$/iu.exec(s)) !== null) {
    return {
      spec:
        kind === 'city'
          ? { skip: true }
          : kind === 'town'
            ? { skip: true, villageHint: true }
            : { officeTitle: 'Trustee', many: true },
      rest: m[1] ?? '',
    };
  }
  if ((m = /^(?:board\s+members?)\b[\s:.\-–—]*(.*)$/iu.exec(s)) !== null) {
    return {
      spec: kind === 'village' ? { officeTitle: 'Trustee', many: true } : { skip: true },
      rest: m[1] ?? '',
    };
  }
  if (
    (m =
      /^(?:council\s*(?:members?|m[ae]n|wom[ae]n|persons?|people)?|councill?ors?|alder(?:m[ae]n|persons?|wom[ae]n|people)?s?)\b\s*(?:#?\s*\d\b)?[\s:.\-–—]*(.*)$/iu.exec(
        s,
      )) !== null
  ) {
    return {
      spec:
        kind === 'city'
          ? {
              officeTitle: st === 'WI' || st === 'IL' ? 'Alderperson' : 'Councilmember',
              many: true,
            }
          : kind === 'village'
            ? { officeTitle: 'Trustee', many: true }
            : { skip: true },
      rest: m[1] ?? '',
    };
  }
  if ((m = /^(?:highway|hwy|road)\s+comm(?:issioner|\.)?\b[\s:.\-–—]*(.*)$/iu.exec(s)) !== null) {
    return {
      spec: isTown && st === 'IL' ? { officeTitle: 'Highway Commissioner' } : { skip: true },
      rest: m[1] ?? '',
    };
  }
  if ((m = /^fiscal\s+officer\b[\s:.\-–—]*(.*)$/iu.exec(s)) !== null) {
    return { spec: { officeTitle: 'Fiscal Officer' }, rest: m[1] ?? '' };
  }

  return null;
}

export type BlockExpectedUnit = {
  readonly source_key: string;
  readonly name: string;
  readonly kind: DirectoryUnitKind;
};

type BlockEmittedRecord = {
  u: BlockExpectedUnit | null;
  readonly wait: readonly BlockExpectedUnit[] | null;
  readonly spec: Exclude<BlockTitleSpec, { readonly skip: true }>;
  readonly holderFull: string;
  readonly rawLine: string;
  readonly fresh: number;
  termEnd?: string | null;
};

function blockBodyNameFor(officeTitle: string, kind: DirectoryUnitKind): string | null {
  switch (officeTitle) {
    case 'Town Board Chair':
      return 'Town Board';
    case 'Supervisor':
      return kind === 'town' ? 'Town Board' : 'Board of Supervisors';
    case 'Trustee':
      return kind === 'village' ? 'Village Board' : 'Township Board';
    case 'Village President':
      return 'Village Board';
    case 'Alderperson':
    case 'Councilmember':
      return kind === 'village' ? 'Village Council' : 'City Council';
    default:
      return null;
  }
}

/**
 * Census-anchored block, multi-column, title-above-name, repeated-cell, and dotted-title reader.
 * Uses ONLY the county's own municipal places from our inventory as valid unit headings.
 * Strictly separates titles from names so a title on another line can never slip through as a
 * person name.
 */
export function parseCensusAnchoredBlockDirectory(options: {
  readonly entry: CountyLocalDirectoryEntry;
  readonly lines: readonly string[];
  readonly countyUnits: readonly BlockExpectedUnit[];
  readonly placeNames: ReadonlySet<string>;
  readonly sourceUrl: string;
  readonly readOn: string;
  readonly editionDate: string | null;
  readonly undated?: boolean;
}): {
  readonly rows: readonly DirectoryRow[];
  readonly placesPrinted: number;
  readonly expiredTermRows: number;
} {
  const { entry, lines: lines0, placeNames, sourceUrl, readOn, editionDate, undated } = options;
  if (BLOCK_HEADING_READER_EXCLUDED_DIRECTORIES.has(entry.directory)) {
    return { rows: [], placesPrinted: 0, expiredTermRows: 0 };
  }

  const st = entry.state.toUpperCase();
  const allowedKinds = new Set<DirectoryUnitKind>(entry.expected_kinds);
  const normalizedUnits: BlockExpectedUnit[] = options.countyUnits
    .map((u) => {
      const m = /\b(charter township|township|town|village|city|borough)\s*$/iu
        .exec(u.name)?.[1]
        ?.toLowerCase();
      const inferred = (m === 'charter township' ? 'township' : m) as DirectoryUnitKind | undefined;
      let kind =
        inferred !== undefined &&
        inferred !== u.kind &&
        !(inferred === 'town' && u.kind === 'township' && st !== 'WI' && st !== 'NY')
          ? inferred
          : u.kind;
      if (kind === 'township' && !allowedKinds.has('township') && allowedKinds.has('town')) {
        kind = 'town';
      }
      return { ...u, kind };
    })
    .filter((u) => MUNICIPAL_KINDS.has(u.kind) && allowedKinds.has(u.kind));

  if (normalizedUnits.length === 0) {
    return { rows: [], placesPrinted: 0, expiredTermRows: 0 };
  }

  // Repair PDFs that split every word into its own ` | ` cell.
  const multiCellLines = lines0.filter((l) => l.split(' | ').length > 3);
  const singleWordSplitLines = multiCellLines.filter((l) => {
    const cells = l.split(' | ');
    return (
      cells.length > 5 && cells.filter((x) => /^\S+$/u.test(x.trim())).length / cells.length > 0.8
    );
  }).length;
  const lines =
    multiCellLines.length > 20 && singleWordSplitLines > multiCellLines.length * 0.5
      ? lines0.map((l) => l.replace(/ \| /gu, ' '))
      : lines0;

  const squashedPlaces = new Set<string>();
  for (const p of placeNames) squashedPlaces.add(squashHeading(p));
  for (const u of normalizedUnits) squashedPlaces.add(squashHeading(corePlaceName(u.name)));

  const parsePerson = (raw: string): string | null => {
    const trimmed = raw.trim();
    if (trimmed === '') return null;
    if (/^[\p{L} .'-]+,\s*[A-Z]{2}\.?,?\s+\d{5}/u.test(trimmed)) return null;
    // Strict title/name separation: never let a standalone title (even a skipped title) pass as a name!
    if (
      classifyBlockTitle(trimmed, 'township', st) !== null ||
      classifyBlockTitle(trimmed, 'village', st) !== null ||
      classifyBlockTitle(trimmed, 'city', st) !== null
    ) {
      return null;
    }

    let candidate = trimmed;
    if (entry.name_order === 'last_first' || /^[A-Z' -]+\s*,\s*[A-Z][A-Z. '-]+$/u.test(trimmed)) {
      const flipped = /^([\p{L}'’ -]+?)\s*,\s*(?!Jr|Sr|II|III|IV)([\p{L}.'’" -]+)/u.exec(trimmed);
      if (flipped?.[1] && flipped[2]) {
        candidate = `${flipped[2]} ${flipped[1]}`;
      }
    }
    const parsed = parseBlockPersonName(candidate);
    if (parsed === null) return null;
    const sq = squashHeading(parsed.replace(/,.*$/u, ''));
    if (
      squashedPlaces.has(sq) ||
      /^at large|, ?(?:WI|IL|MN|NY|OH|ND|SD|MI|New York|Wisconsin)\b/iu.test(parsed)
    ) {
      return null;
    }
    return parsed;
  };

  // Build heading index strictly from county's own municipal units.
  const headingIndex = new Map<string, BlockExpectedUnit[]>();
  const addHeading = (key: string, u: BlockExpectedUnit) => {
    if (key === '') return;
    const arr = headingIndex.get(key) ?? [];
    if (!arr.includes(u)) arr.push(u);
    headingIndex.set(key, arr);
  };
  for (const u of normalizedUnits) {
    const core = corePlaceName(u.name);
    const q = squashHeading(core);
    if (q.length < 3) continue;
    addHeading(`b|${q}`, u);
    for (const kw of KIND_KEYWORDS[u.kind] ?? []) {
      addHeading(squashHeading(`${kw} of ${core}`), u);
      addHeading(squashHeading(`${core} ${kw}`), u);
    }
    if (u.kind === 'township') {
      addHeading(squashHeading(`town of ${core}`), u);
      addHeading(squashHeading(`${core} town`), u);
    }
    if (u.kind === 'town') {
      addHeading(squashHeading(`township of ${core}`), u);
      addHeading(squashHeading(`${core} township`), u);
    }
  }

  const cleanHeading = (s: string): string =>
    s
      .replace(/[.…·_\-–—]{3,}.*$/u, '')
      .replace(/^\s*(?:#?\s*\d{1,2}[.)\s-]+)/u, '')
      .replace(/\([^)]*\)/gu, ' ')
      .replace(/[*:]+/gu, ' ')
      .trim();

  const emitted: BlockEmittedRecord[] = [];
  const seenUnits = new Set<string>();
  let headCount = 0;

  // 1. Column-by-column PDF tables: one line of places, one of titles, one of names with identical cell counts.
  for (let i = 0; i < lines0.length; i++) {
    const placeCells = (lines0[i] ?? '').split(' | ').map((x) => x.trim());
    if (placeCells.length < 10) continue;
    const unitMatches = placeCells.map(
      (x) => headingIndex.get(`b|${squashHeading(cleanHeading(x))}`) ?? [],
    );
    if (unitMatches.filter((x) => x.length > 0).length < placeCells.length * 0.8) continue;

    let titleCells: string[] | null = null;
    let nameCells: string[] | null = null;
    for (let j = Math.max(0, i - 2); j < Math.min(lines0.length, i + 3); j++) {
      if (j === i) continue;
      const cells = (lines0[j] ?? '').split(' | ').map((x) => x.trim());
      if (cells.length !== placeCells.length) continue;
      if (
        titleCells === null &&
        cells.filter((x) => classifyBlockTitle(x, 'township', st) !== null).length >
          cells.length * 0.7
      ) {
        titleCells = cells;
      } else if (
        nameCells === null &&
        cells.filter((x) => parsePerson(x) !== null).length > cells.length * 0.7
      ) {
        nameCells = cells;
      }
    }
    if (titleCells !== null && nameCells !== null) {
      for (let q = 0; q < placeCells.length; q++) {
        const candidates = unitMatches[q] ?? [];
        const unit =
          candidates.find((x) => x.kind === 'township' || x.kind === 'town') ??
          (candidates.length === 1 ? candidates[0] : null);
        const person = parsePerson(nameCells[q] ?? '');
        if (!unit || person === null) continue;
        const classified = classifyBlockTitle(titleCells[q] ?? '', unit.kind, st);
        if (classified !== null && !classified.spec.skip) {
          headCount += 1;
          seenUnits.add(unit.source_key);
          emitted.push({
            u: unit,
            wait: null,
            spec: classified.spec,
            holderFull: person,
            rawLine: lines0[i] ?? '',
            fresh: -1,
          });
        }
      }
    }
  }

  // 2. Line-by-line block, table-header, repeated-cell, title-above-name, and dotted-title pass.
  let tableHeader: string[] | null = null;
  let lastTableRowRecords: (BlockEmittedRecord | null)[] | null = null;
  let sectionKind: DirectoryUnitKind | null = null;
  let activeUnit: BlockExpectedUnit | null = null;
  let candidateUnits: readonly BlockExpectedUnit[] = [];
  let activeRepeatingTitle: Exclude<BlockTitleSpec, { readonly skip: true }> | null = null;
  let pendingSingleTitle: Exclude<BlockTitleSpec, { readonly skip: true }> | null = null;
  let firstOrder: 'title' | 'name' | null = null;

  const setActiveUnit = (matches: readonly BlockExpectedUnit[]) => {
    candidateUnits = matches;
    activeUnit =
      matches.length === 1
        ? (matches[0] ?? null)
        : sectionKind !== null
          ? (matches.find(
              (x) =>
                x.kind === sectionKind ||
                (sectionKind === 'town' && x.kind === 'township') ||
                (sectionKind === 'township' && x.kind === 'town'),
            ) ?? null)
          : null;
    activeRepeatingTitle = null;
    pendingSingleTitle = null;
    firstOrder = null;
    lastTableRowRecords = null;
    headCount += 1;
    if (activeUnit !== null) seenUnits.add(activeUnit.source_key);
  };

  let singleSeatSeen = new Map<string, string>();
  let singleSeatUnitRef: BlockExpectedUnit | readonly BlockExpectedUnit[] | null = null;

  const recordMatch = (
    spec: Exclude<BlockTitleSpec, { readonly skip: true }>,
    person: string,
    rawLine: string,
  ) => {
    const unitRef = activeUnit ?? candidateUnits;
    if (
      singleSeatUnitRef !== unitRef &&
      !(
        Array.isArray(singleSeatUnitRef) &&
        activeUnit !== null &&
        singleSeatUnitRef.includes(activeUnit)
      )
    ) {
      singleSeatSeen = new Map();
    }
    singleSeatUnitRef = unitRef;

    const singleId =
      spec.role === 'Chair'
        ? 'chair'
        : BLOCK_SINGLE_SEAT_RE.test(spec.officeTitle)
          ? spec.officeTitle
          : null;
    if (singleId !== null) {
      const prior = singleSeatSeen.get(singleId);
      if (prior !== undefined && prior !== person) {
        // Conflicting second person for a single-seat office signals an unheaded boundary: close unit.
        activeUnit = null;
        candidateUnits = [];
        activeRepeatingTitle = null;
        pendingSingleTitle = null;
        headCount -= 1;
        return;
      }
      singleSeatSeen.set(singleId, person);
    }

    let resolvedUnit = activeUnit;
    if (resolvedUnit === null && candidateUnits.length > 1) {
      const wantedKinds: readonly DirectoryUnitKind[] = /Town Board Chair|Supervisor/.test(
        spec.officeTitle,
      )
        ? ['town', 'township']
        : /Village President|Trustee/.test(spec.officeTitle)
          ? ['village', 'township']
          : /Mayor|Alder|Council/.test(spec.officeTitle)
            ? ['city']
            : [];
      const filtered = candidateUnits.filter((x) => wantedKinds.includes(x.kind));
      if (filtered.length === 1 && filtered[0] !== undefined) {
        activeUnit = resolvedUnit = filtered[0];
        seenUnits.add(resolvedUnit.source_key);
        for (const r of emitted) {
          if (r.wait === candidateUnits && r.fresh === headCount) {
            r.u = resolvedUnit;
          }
        }
      }
    }

    const rec: BlockEmittedRecord = {
      u: resolvedUnit,
      wait: resolvedUnit !== null ? null : candidateUnits,
      spec,
      holderFull: person,
      rawLine,
      fresh: headCount,
    };
    emitted.push(rec);
    return rec;
  };

  for (const raw of lines) {
    const line = raw
      .replace(/[\u00a0\t]/gu, ' ')
      .trim()
      .replace(/^(.{3,40}? (?:Township|Town|City|Village))\s+[-–]\s+[A-Z][\w. ]+\(\d+\)$/u, '$1');
    if (line === '' || line === '\f') continue;

    const cells = line
      .replace(/(?:\s*[.…·_\-–—]){4,}/gu, ' | ')
      .split(' | ')
      .map((x) => x.trim())
      .filter(Boolean);
    if (cells.length === 0) continue;

    const whole = cleanHeading(cells.join(' '));
    const sq = squashHeading(whole);

    // Heading followed solely by website URL cells.
    if (
      cells.length > 1 &&
      cells.length <= 3 &&
      cells
        .slice(1)
        .every((c) => /^(?:https?:|www\.)?\S+\.(?:com|org|gov|net|us|info)\S*$/iu.test(c))
    ) {
      const q = squashHeading(cleanHeading(cells[0] ?? ''));
      const found = headingIndex.get(q) ?? headingIndex.get(`b|${q}`);
      if (found !== undefined) {
        setActiveUnit(found);
        continue;
      }
    }

    // Section divider ("Towns", "Townships", "Villages", "Cities").
    const secMatch =
      /^(?:the\s+)?(towns|townships|villages|cities|city|village|town|township)(?:\s+(?:officials|officers|government|directory|boards?|offices))?s?$/iu.exec(
        whole,
      );
    if (secMatch?.[1] !== undefined) {
      const w = secMatch[1].toLowerCase();
      sectionKind = w.startsWith('cit')
        ? 'city'
        : w.startsWith('village')
          ? 'village'
          : w.startsWith('township')
            ? 'township'
            : 'town';
      activeUnit = null;
      candidateUnits = [];
      activeRepeatingTitle = null;
      pendingSingleTitle = null;
      continue;
    }

    // Repeated-cell heading (e.g. `Alma | Alma | Alma`).
    if (
      cells.length >= 3 &&
      cells.every((c) => squashHeading(c) === squashHeading(cells[0] ?? ''))
    ) {
      const q = squashHeading(cleanHeading(cells[0] ?? ''));
      const found = headingIndex.get(q) ?? headingIndex.get(`b|${q}`);
      if (found !== undefined) {
        setActiveUnit(found);
        continue;
      }
    }

    // Multi-column title header row (at least 3 pure non-skipped titles).
    // Trim trailing non-title metadata flags (e.g., `MB` mail-ballot tag) so aligned name rows match.
    const titleCells = cells.map(
      (c) =>
        classifyBlockTitle(c, 'township', st) ??
        classifyBlockTitle(c, 'village', st) ??
        classifyBlockTitle(c, 'city', st),
    );
    const pureTitleCount = titleCells.filter(
      (x) => x !== null && !x.spec.skip && x.rest.trim() === '',
    ).length;
    if (pureTitleCount >= 3) {
      let endIdx = cells.length;
      while (endIdx > 0 && titleCells[endIdx - 1] === null) {
        endIdx -= 1;
      }
      tableHeader = cells.slice(0, endIdx);
      continue;
    }

    // Per-column term expiration row (`term expires | 2028 | 2026 | ...` or `Current Term | 2016-2028 | ...`)
    // aligned to the most recent multi-column name row in the active unit.
    if (
      lastTableRowRecords !== null &&
      cells.length >= 2 &&
      /^(?:term\s+expires?|current\s+term)$/iu.test(cells[0] ?? '')
    ) {
      const termCells = cells.slice(1);
      if (termCells.length === lastTableRowRecords.length) {
        for (let idx = 0; idx < termCells.length; idx++) {
          const rec = lastTableRowRecords[idx];
          if (rec === null || rec === undefined) continue;
          const cell = (termCells[idx] ?? '').trim();
          const yearRange = /^(?:20\d\d\s*[-–—]\s*)?(20\d\d)$/u.exec(cell);
          if (yearRange?.[1] !== undefined) {
            rec.termEnd = yearRange[1];
          }
        }
        lastTableRowRecords = null;
        continue;
      }
    }

    // Multi-column name row underneath a remembered title header row.
    if (tableHeader !== null) {
      const offset = tableHeader.length - cells.length;
      const c0 = squashHeading(cleanHeading(cells[0] ?? '').replace(/\W+$/u, ''));
      const unitFromFirst = headingIndex.get(c0) ?? headingIndex.get(`b|${c0}`);
      const personCells = cells.map(parsePerson);
      const personCount = personCells.filter((p) => p !== null).length;

      if (unitFromFirst !== undefined && personCount >= 3) {
        setActiveUnit(unitFromFirst);
        const names = cells.slice(1);
        const activeKind = activeUnit?.kind ?? 'township';
        const headers =
          classifyBlockTitle(tableHeader[0] ?? '', activeKind, st) !== null
            ? tableHeader
            : tableHeader.slice(1);
        if (names.length === headers.length) {
          const rowRecords: (BlockEmittedRecord | null)[] = [];
          for (let idx = 0; idx < names.length; idx++) {
            const person = parsePerson(names[idx] ?? '');
            const classified = classifyBlockTitle(headers[idx] ?? '', activeKind, st);
            if (person !== null && classified !== null && !classified.spec.skip) {
              rowRecords.push(recordMatch(classified.spec, person, line) ?? null);
            } else {
              rowRecords.push(null);
            }
          }
          lastTableRowRecords = rowRecords;
        }
        continue;
      }

      const trailingBlankTreasurerAfterCombined =
        offset === 1 &&
        cells.length >= 3 &&
        /\bclerk\s*[/&-]\s*treasurer\b/iu.test(tableHeader[tableHeader.length - 2] ?? '') &&
        /^treasurer$/iu.test((tableHeader[tableHeader.length - 1] ?? '').trim());

      if (
        (activeUnit !== null || candidateUnits.length > 0) &&
        personCount >= 3 &&
        (offset === 0 || trailingBlankTreasurerAfterCombined)
      ) {
        const activeKind = activeUnit?.kind ?? candidateUnits[0]?.kind ?? 'township';
        const rowRecords: (BlockEmittedRecord | null)[] = [];
        for (let idx = 0; idx < cells.length; idx++) {
          const person = parsePerson(cells[idx] ?? '');
          const classified = classifyBlockTitle(tableHeader[idx] ?? '', activeKind, st);
          if (person !== null && classified !== null && !classified.spec.skip) {
            rowRecords.push(recordMatch(classified.spec, person, line) ?? null);
          } else {
            rowRecords.push(null);
          }
        }
        lastTableRowRecords = rowRecords;
        tableHeader = null;
        continue;
      }
    }

    let restCells = cells;
    const fullUnitMatch =
      headingIndex.get(sq) ?? (sq.length > 2 ? headingIndex.get(`b|${sq}`) : undefined);
    if (fullUnitMatch !== undefined && cells.length <= 2) {
      setActiveUnit(fullUnitMatch);
      continue;
    }

    // Unit heading with metadata columns (term / pop / short code).
    if (cells.length > 1 && cells.length <= 5) {
      const q = squashHeading(cleanHeading(cells[0] ?? ''));
      const found = headingIndex.get(q) ?? headingIndex.get(`b|${q}`);
      const firstMatch = found?.[0];
      if (
        found !== undefined &&
        firstMatch !== undefined &&
        cells
          .slice(1)
          .every(
            (c) =>
              /^(?:term|exp\w*|[\w-]{1,8}|(?:pop\w*|november|march) .{0,20}|mb)$/iu.test(c) &&
              classifyBlockTitle(c, firstMatch.kind, st) === null,
          )
      ) {
        setActiveUnit(found);
        continue;
      }
    }

    // Inline `Unit | Title | Name` row.
    if (cells.length > 1) {
      const q = squashHeading(cleanHeading(cells[0] ?? ''));
      const found = headingIndex.get(q) ?? headingIndex.get(`b|${q}`);
      if (
        found !== undefined &&
        found[0] !== undefined &&
        classifyBlockTitle(cells[1] ?? '', found[0].kind, st) !== null
      ) {
        setActiveUnit(found);
        restCells = cells.slice(1);
      }
    }

    // Unrecognized colon-terminated subheading closes active title cleanly.
    if (
      (activeUnit !== null || candidateUnits.length > 0) &&
      cells.length === 1 &&
      /:\s*$/u.test(line) &&
      !/\d/u.test(line) &&
      line.length < 60 &&
      classifyBlockTitle(line, 'town', st) === null &&
      classifyBlockTitle(line, 'village', st) === null &&
      classifyBlockTitle(line, 'city', st) === null &&
      parsePerson(line) === null
    ) {
      activeRepeatingTitle = null;
      pendingSingleTitle = null;
      continue;
    }

    if (activeUnit === null && candidateUnits.length === 0) continue;

    const currentKind: DirectoryUnitKind =
      activeUnit?.kind ?? candidateUnits[0]?.kind ?? sectionKind ?? 'town';
    const classifyForActive = (text: string) => {
      if (activeUnit !== null) return classifyBlockTitle(text, activeUnit.kind, st);
      for (const c of candidateUnits) {
        const hit = classifyBlockTitle(text, c.kind, st);
        if (hit !== null && !hit.spec.skip) return hit;
      }
      return classifyBlockTitle(text, currentKind, st);
    };

    const t0 = classifyForActive(restCells[0] ?? '');
    if (t0 !== null && t0.spec.skip && t0.spec.villageHint && activeUnit !== null) {
      const activeForVillage: BlockExpectedUnit = activeUnit;
      const villages: readonly BlockExpectedUnit[] = (
        headingIndex.get(`b|${squashHeading(corePlaceName(activeForVillage.name))}`) ?? []
      ).filter((x) => x.kind === 'village' || x.kind === 'city');
      const onlyVillage = villages.length === 1 ? villages[0] : undefined;
      if (onlyVillage !== undefined) {
        activeUnit = onlyVillage;
        seenUnits.add(onlyVillage.source_key);
        for (const r of emitted) {
          if (r.u === activeForVillage && r.fresh === headCount) r.u = onlyVillage;
        }
        const person = parsePerson(t0.rest) ?? (restCells[1] ? parsePerson(restCells[1]) : null);
        if (person !== null) {
          recordMatch({ officeTitle: 'Trustee', many: true }, person, line);
        }
        activeRepeatingTitle = { officeTitle: 'Trustee', many: true };
        pendingSingleTitle = null;
        continue;
      }
    }

    if (t0 !== null) {
      if (t0.spec.skip) {
        activeRepeatingTitle = null;
        pendingSingleTitle = null;
        continue;
      }
      if (firstOrder === null) firstOrder = 'title';
      const person =
        parsePerson(t0.rest) ??
        (t0.rest.replace(/[\s:.\-–—]+/gu, '') === ''
          ? (restCells
              .slice(1)
              .map(parsePerson)
              .find((x) => x !== null) ?? null)
          : null);
      if (person !== null) {
        recordMatch(t0.spec, person, line);
        activeRepeatingTitle = t0.spec.many ? t0.spec : null;
        pendingSingleTitle = null;
      } else {
        activeRepeatingTitle = t0.spec.many ? t0.spec : null;
        pendingSingleTitle = restCells.length === 1 && firstOrder === 'title' ? t0.spec : null;
      }
      continue;
    }

    const p0 = parsePerson(restCells[0] ?? '');
    if (p0 !== null) {
      const sfx = /,\s*([A-Za-z][A-Za-z\s/.-]+)$/u.exec(
        (restCells[0] ?? '').replace(/\([^)]*\)/gu, '').trim(),
      );
      const t1 =
        (sfx?.[1] !== undefined ? classifyForActive(sfx[1]) : null) ??
        (restCells[1] !== undefined ? classifyForActive(restCells[1]) : null);
      if (firstOrder === null) firstOrder = 'name';
      if (t1 !== null) {
        if (!t1.spec.skip && parsePerson(t1.rest) === null) {
          recordMatch(t1.spec, p0, line);
        }
        activeRepeatingTitle = null;
        pendingSingleTitle = null;
        continue;
      }
      if (pendingSingleTitle !== null) {
        recordMatch(pendingSingleTitle, p0, line);
        pendingSingleTitle = null;
        continue;
      }
      if (activeRepeatingTitle !== null && restCells.length >= 1 && firstOrder === 'title') {
        recordMatch(activeRepeatingTitle, p0, line);
        continue;
      }
      continue;
    }

    // Close unit on an unambiguous non-municipal section header (schools, fire district, etc.).
    const firstCell = cells[0] ?? '';
    if (
      (BLOCK_OTHER_SECTION_RE.test(whole) &&
        whole.length < 70 &&
        cells.length <= 2 &&
        !/\d/u.test(whole)) ||
      (BLOCK_OTHER_SECTION_RE.test(firstCell) &&
        firstCell.length < 50 &&
        firstCell === firstCell.toUpperCase() &&
        !/\d/u.test(firstCell))
    ) {
      activeUnit = null;
      candidateUnits = [];
      activeRepeatingTitle = null;
      pendingSingleTitle = null;
    }
  }

  // Convert resolved block records into zero-PII DirectoryRows.
  const rows: DirectoryRow[] = [];
  const dedup = new Set<string>();
  const undatedNote = undated ? formatUndatedProvenanceNote(readOn) : null;
  let expiredTermRows = 0;

  for (const rec of emitted) {
    if (rec.u === null) continue;
    const holder = holderName(rec.holderFull);
    if (holder === null || holder.first === null || holder.last === null) continue;
    if (isNonPersonDirectoryPhrase(holder.full)) continue;
    const termEnd = rec.termEnd ?? null;
    if (termEnd !== null && !isTermCurrentForElection(termEnd, entry.last_election_date, readOn)) {
      expiredTermRows += 1;
      continue;
    }

    const unitName = normalizeCase(words(corePlaceName(rec.u.name) || rec.u.name));
    const dedupKey = `${rec.u.kind}|${unitName.toLowerCase()}|${rec.spec.officeTitle.toLowerCase()}|${holder.full.toLowerCase()}`;
    if (dedup.has(dedupKey)) continue;
    dedup.add(dedupKey);

    const quoteParts = [
      `${unitName} (${rec.u.kind})`,
      rec.spec.officeTitle,
      rec.spec.role ?? null,
      holder.full,
      termEnd !== null ? `term ends ${termEnd}` : null,
      undatedNote,
    ].filter((p): p is string => p !== null && p !== '');

    const built = directoryRow({
      directory: entry.directory,
      unit: {
        state: entry.state,
        name: unitName,
        kind: rec.u.kind,
        county: entry.county,
      },
      officeTitle: rec.spec.officeTitle,
      bodyName: blockBodyNameFor(rec.spec.officeTitle, rec.u.kind),
      seat: null,
      holder,
      role: rec.spec.role ?? null,
      termEnd,
      selection: 'elected',
      sourceUrl,
      quote: words(quoteParts.join(' | ')),
      readOn,
      asOf: undated ? null : editionDate,
    });
    if (!rowCarriesContact(built)) {
      rows.push(built);
    }
  }

  return { rows, placesPrinted: seenUnits.size, expiredTermRows };
}

// --- Part 7 & Part 9: County-scoped unit aliaser + 4-layout district table reader ---

const DISTRICT_ABBREV: Readonly<Record<string, string>> = {
  dist: 'district',
  dt: 'district',
  d: 'district',
  comm: 'community',
  cmty: 'community',
  serv: 'service',
  services: 'service',
  svc: 'service',
  svcs: 'service',
  protec: 'protection',
  prot: 'protection',
  pro: 'protection',
  sch: 'school',
  schools: 'school',
  cons: 'conservation',
  conserv: 'conservation',
  conserva: 'conservation',
  jt: 'joint',
  el: 'elementary',
  elem: 'elementary',
  co: 'county',
  st: 'saint',
  mt: 'mount',
  isd: 'independent school district',
  usd: 'unified school district',
  hosp: 'hospital',
  rec: 'recreation',
  mem: 'memorial',
  lib: 'library',
  cem: 'cemetery',
  dept: 'department',
  colleges: 'college',
  citizens: 'citizen',
  buttes: 'butte',
  authorities: 'authority',
  twp: 'township',
  mud: 'municipal utility district',
  csd: 'community service district',
};

const DISTRICT_GENERIC_WORDS: ReadonlySet<string> = new Set([
  'district',
  'protection',
  'public',
  'special',
  'service',
  'rural',
  'local',
  'system',
  'community',
  'control',
  'area',
  'maintenance',
  'independent',
  'city',
  'town',
  'township',
  'village',
  'sanitary',
  'regional',
  'school',
  'department',
  'rescue',
  'emergency',
  'medical',
]);

const DISTRICT_TYPE_TAGS: readonly string[] = [
  'fire',
  'cemetery',
  'library',
  'water',
  'sewer',
  'hospital',
  'school',
  'college',
  'conservation',
  'recreation',
  'park',
  'drainage',
  'dike',
  'port',
  'highway',
  'road',
  'health',
  'ambulance',
  'irrigation',
  'museum',
  'watershed',
  'utility',
];

/**
 * Tier 1 spelling normalization for district and municipal names within a county.
 * Deliberately preserves words like `staff` so staff headings never match a governing body.
 */
export function normalizeDistrictAliasKey(raw: string, county: string): string {
  const s = (raw.toLowerCase().split(' | ')[0] ?? '')
    .replace(/healthcare/gu, 'health care')
    .replace(/\bdiking\b/gu, 'dike')
    .replace(/\bdrainage and irrigation(?: improvement)?\b/gu, 'drainage')
    .replace(/\([^)]*\)/gu, ' ')
    .replace(/&/gu, ' and ')
    .replace(
      /[-–—,\s]*\b(?:continued|alderpersons?|officials|elected officials|trustees?|council|mayor|administration building)\s*$/u,
      '',
    )
    .replace(/n\.\s*i\.\s*c\.\s*e\.?/u, 'nice')
    .replace(/['’.]/gu, '')
    .replace(/#|\bno\b\.?|\bnumber\b/gu, ' ')
    .replace(/\b0+(\d)/gu, '$1')
    .replace(/[^a-z0-9]+/gu, ' ')
    .trim();

  const expanded = s
    .split(' ')
    .flatMap((w) => (DISTRICT_ABBREV[w] ?? w).split(' '))
    .filter((w) => w !== '' && w !== 'the' && w !== 'of' && w !== 'and' && w !== 'a');

  const countyEscaped = county
    .toLowerCase()
    .split(/\s+/u)
    .filter(Boolean)
    .map((p) => p.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&'))
    .join(' ');
  const joined = expanded.join(' ');
  const cut =
    countyEscaped !== ''
      ? joined
          .replace(new RegExp(`^${countyEscaped} county\\b\\s*`, 'u'), '')
          .replace(/\s*\bcounty\b/gu, '')
      : joined.replace(/\s*\bcounty\b/gu, '');
  return (cut.replace(/^district\b|^school district\b/u, '').trim() !== '' ? cut : joined).trim();
}

/** Tier 2 generic-word stripped key, paired with `districtTypeSignature` for unique county matches. */
export function districtGenericStripKey(key: string): string {
  return key
    .split(' ')
    .filter((w) => w !== '' && !DISTRICT_GENERIC_WORDS.has(w))
    .sort()
    .join(' ');
}

/** District-type signature preventing cross-type alias collisions (e.g. fire vs water district). */
export function districtTypeSignature(key: string): string {
  return DISTRICT_TYPE_TAGS.filter((t) => key.includes(t)).join('+');
}

export type AliasMatch<T> = { readonly unit: T; readonly tier: 1 | 2 };

/**
 * Builds a county-scoped unit aliaser using only units in the county (never crossing into another
 * county and never matching the county government itself).
 */
export function createCountyUnitAliaser<T extends { readonly name: string; readonly kind: string }>(
  countyUnits: readonly T[],
  county: string,
): (printedName: string, kind: string | null) => AliasMatch<T> | null {
  const tier1 = new Map<string, T[]>();
  const tier2 = new Map<string, T[]>();
  const put = (map: Map<string, T[]>, key: string, unit: T) => {
    if (key === '') return;
    const arr = map.get(key) ?? [];
    if (!arr.includes(unit)) arr.push(unit);
    map.set(key, arr);
  };

  for (const unit of countyUnits) {
    if (unit.kind === 'county') continue;
    const k = normalizeDistrictAliasKey(unit.name, county);
    put(tier1, k, unit);
    put(tier2, `${districtGenericStripKey(k)}|${districtTypeSignature(k)}`, unit);
  }

  return (printedName: string, kind: string | null): AliasMatch<T> | null => {
    const k = normalizeDistrictAliasKey(printedName, county);
    const pickUnique = (arr: readonly T[] | undefined): T | null => {
      if (arr === undefined) return null;
      const filtered = arr.filter(
        (u) =>
          kind === null ||
          u.kind === kind ||
          (kind === 'township' && u.kind === 'town') ||
          (kind === 'village' && u.kind === 'city') ||
          (kind === 'city' && u.kind === 'village') ||
          (kind === 'town' && (u.kind === 'township' || u.kind === 'city')),
      );
      return filtered.length === 1 ? (filtered[0] ?? null) : null;
    };

    const t1 = pickUnique(tier1.get(k));
    if (t1 !== null) return { unit: t1, tier: 1 };
    const q = districtGenericStripKey(k);
    if (q !== '') {
      const t2 = pickUnique(tier2.get(`${q}|${districtTypeSignature(k)}`));
      if (t2 !== null) return { unit: t2, tier: 2 };
    }
    return null;
  };
}

/** Directories explicitly targeted by the 4-layout county district table reader. */
export const DISTRICT_TABLE_READER_DIRECTORIES: ReadonlySet<string> = new Set([
  'wa-skagit-local-directory',
  'ca-stanislaus-local-directory',
  'ca-ventura-local-directory',
  'ca-sacramento-local-directory',
  'tx-brazoria-local-directory',
]);

const DISTRICT_SEAT_RE =
  /\b(trustee area|area|division|director(?:ial)? (?:zone|district)|zone|ward|district|position|place|seat|precinct)\s*(?:no\.?|#)?\s*(\d{1,2}|[A-H])\b(?!\s*J)/iu;

/**
 * Non-elected staff / non-commissioner position lines that MUST be excluded from district tables.
 * In Skagit County WA, `Secretary` lines on special-district tables are staff secretaries, not
 * elected commissioners.
 */
const DISTRICT_NON_ELECTED_POSITION_RE =
  /^(?:secretary(?:\s*\/\s*treasurer)?|board\s+secretary|district\s+secretary|recording\s+secretary|asst\.?\s+secretary|assistant\s+secretary|superintendent|general\s+manager|district\s+manager|manager|executive\s+director|administrator|chief|fire\s+chief|clerk\s+of\s+the\s+board|deputy|staff)\b/iu;

function capAllCapsName(s: string): string {
  return s === s.toUpperCase()
    ? s
        .toLowerCase()
        .replace(/(^|[\s'’"“(-])(\p{L})/gu, (m) => m.toUpperCase())
        .replace(/\bMc(\p{L})/gu, (_m, c: string) => `Mc${c.toUpperCase()}`)
        .replace(/\b(Ii|Iii|Iv)\b/gu, (m) => m.toUpperCase())
    : s;
}

function parseDistrictTablePerson(raw: string): HolderName | null {
  const cleaned = capAllCapsName(
    raw
      .replace(/\s[–-]\s.*$/u, '')
      .replace(/\s*\(.*$/u, '')
      .trim(),
  );
  const full = parseBlockPersonName(cleaned);
  if (full === null) return null;
  const parsed = holderName(full);
  if (parsed === null || parsed.first === null || parsed.last === null) return null;
  return parsed;
}

function parseDistrictLastFirst(raw: string): HolderName | null {
  const m = /^([\p{L}'’. -]+?)(?:\s+(JR|SR|II|III)\.?)?\s*,\s*([\p{L}.'’" “”-]+)$/iu.exec(
    raw.trim(),
  );
  if (!m?.[1] || !m[3]) return null;
  const base = parseDistrictTablePerson(`${capAllCapsName(m[3])} ${capAllCapsName(m[1])}`);
  if (base === null) return null;
  if (m[2] !== undefined) {
    const suffix = `${capAllCapsName(m[2])}${/^[js]r$/iu.test(m[2]) ? '.' : ''}`;
    return holderName(`${base.full}, ${suffix}`) ?? base;
  }
  return base;
}

function resolveDistrictTableRole(
  rawTitle: string,
  unitKind: DirectoryUnitKind,
): { readonly officeTitle: string; readonly bodyName: string | null } | null {
  const trimmed = words(rawTitle);
  if (DISTRICT_NON_ELECTED_POSITION_RE.test(trimmed)) return null;

  const lower = trimmed.toLowerCase();
  if (unitKind === 'school_district') {
    return { officeTitle: 'Board Member', bodyName: 'School Board' };
  }
  if (unitKind === 'special_district') {
    if (/commissioner/u.test(lower)) {
      return { officeTitle: 'Commissioner', bodyName: 'Board of Commissioners' };
    }
    if (/trustee/u.test(lower)) {
      return { officeTitle: 'Trustee', bodyName: 'Board of Trustees' };
    }
    if (/supervisor/u.test(lower)) {
      return { officeTitle: 'Supervisor', bodyName: 'Board of Supervisors' };
    }
    return { officeTitle: 'Director', bodyName: 'Board of Directors' };
  }
  if (/\bmayor\b/u.test(lower) && !/\bpro\b/u.test(lower)) {
    return { officeTitle: 'Mayor', bodyName: null };
  }
  if (/clerk/u.test(lower)) {
    return { officeTitle: 'City Clerk', bodyName: null };
  }
  if (/treasurer/u.test(lower)) {
    return { officeTitle: 'City Treasurer', bodyName: null };
  }
  if (/council|alder|commission|ward|position|at.large/u.test(lower)) {
    return { officeTitle: 'Councilmember', bodyName: 'City Council' };
  }
  return null;
}

function normalizeDistrictTableEndDate(
  rawEnd: string | null,
  readOn: string,
): {
  readonly iso: string | null;
  readonly expired: boolean;
} {
  if (rawEnd === null || rawEnd.trim() === '') return { iso: null, expired: false };
  const slash = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/u.exec(rawEnd.trim());
  const monthYear = /^(0?[1-9]|1[0-2])[-/](20\d{2})$/u.exec(rawEnd.trim());
  const yearOnly = /(20\d{2})\D*$/u.exec(rawEnd.trim());

  let iso: string | null = null;
  let isBareYear = false;
  if (slash?.[1] && slash[2] && slash[3]) {
    iso = `${slash[3]}-${slash[1].padStart(2, '0')}-${slash[2].padStart(2, '0')}`;
  } else if (monthYear?.[1] && monthYear[2]) {
    iso = `${monthYear[2]}-${monthYear[1].padStart(2, '0')}`;
  } else if (yearOnly?.[1]) {
    iso = `${yearOnly[1]}-12-31`;
    isBareYear = !/[-/]/u.test(rawEnd);
  }
  if (iso === null) return { iso: null, expired: false };

  const compIso = iso.length === 7 ? `${iso}-28` : iso;
  const expired = compIso < readOn || (isBareYear && iso.slice(0, 4) <= readOn.slice(0, 4));
  return { iso, expired };
}

/**
 * Parses county district tables across four layouts (OIMR011/number-prefixed tables, Skagit
 * `Position | Last Name | First Name` tables, Stanislaus pipe-separated tables with area/year,
 * and stacked `Member, Board of Directors Division N` + `LAST, FIRST` tables).
 *
 * Units are matched exclusively against our county's own inventory via `createCountyUnitAliaser`.
 * Non-commissioner `Secretary` and staff lines are strictly excluded.
 */
export function parseDistrictTableDirectory(options: {
  readonly entry: CountyLocalDirectoryEntry;
  readonly lines: readonly string[];
  readonly countyUnits: readonly CountyScopedJurisdiction[];
  readonly sourceUrl: string;
  readonly readOn: string;
  readonly editionDate: string | null;
  readonly undated?: boolean;
}): {
  readonly rows: readonly DirectoryRow[];
  readonly placesPrinted: number;
  readonly expiredTermRows: number;
} {
  const { entry, lines, countyUnits, sourceUrl, readOn, editionDate, undated } = options;
  const allowedKinds = new Set<string>(entry.expected_kinds);
  const eligibleUnits = countyUnits
    .filter((u) => u.state === entry.state && u.census_active !== false && u.kind !== 'county')
    .filter((u) => allowedKinds.has(u.kind) || (u.kind === 'city' && allowedKinds.has('town')));

  if (eligibleUnits.length === 0) {
    return { rows: [], placesPrinted: 0, expiredTermRows: 0 };
  }

  const aliasOf = createCountyUnitAliaser(eligibleUnits, entry.county);
  const unitCache = new Map<string, CountyScopedJurisdiction | null>();

  const resolveUnit = (raw: string): CountyScopedJurisdiction | null => {
    const cleaned = raw
      .replace(/ \| /gu, ' ')
      .replace(/^(?:the )?(?:city|town|village) of (.+)$/iu, '$1 city')
      .replace(
        /\s+board(?: board)? of (?:comm?iss.*|directors.*|supervisors.*|trustees.*|education)$/iu,
        '',
      )
      .replace(/\s+member,? .*$/iu, '')
      .replace(/\b(Division|Trustee Area|Zone|Director)\b.*$/iu, '')
      .replace(/\((?:short term|landowner)\)/giu, '')
      .replace(/\s*-?\s*board$/iu, '')
      .replace(/[\s|,:–-]+$/u, '')
      .trim();
    if (cleaned.length < 4 || cleaned.length > 95) return null;
    if (unitCache.has(cleaned)) return unitCache.get(cleaned) ?? null;

    let hit = aliasOf(cleaned, null)?.unit ?? null;
    if (hit === null) {
      const bare = cleaned.replace(/ city$/u, '');
      if (bare !== cleaned) {
        const matches = eligibleUnits.filter(
          (u) =>
            (u.kind === 'city' || u.kind === 'township') &&
            u.name.toLowerCase().replace(/\s+(city|town|village)$/u, '') === bare.toLowerCase(),
        );
        if (matches.length === 1) hit = matches[0] ?? null;
      }
    }
    unitCache.set(cleaned, hit);
    return hit;
  };

  const rows: DirectoryRow[] = [];
  const dedup = new Set<string>();
  const heads = new Set<string>();
  let expiredTermRows = 0;
  const undatedNote = undated ? formatUndatedProvenanceNote(readOn) : null;

  const pushRow = (
    unit: CountyScopedJurisdiction,
    rawTitle: string,
    holder: HolderName | null,
    seatSource: string,
    rawEnd: string | null = null,
  ) => {
    if (holder === null) return;
    const unitKind = (unit.kind === 'township' ? 'township' : unit.kind) as DirectoryUnitKind;
    const role = resolveDistrictTableRole(rawTitle, unitKind);
    if (role === null) return;

    const { iso: termEnd, expired } = normalizeDistrictTableEndDate(rawEnd, readOn);
    if (expired) {
      expiredTermRows += 1;
      return;
    }
    if (termEnd !== null && !isTermCurrentForElection(termEnd, entry.last_election_date, readOn)) {
      expiredTermRows += 1;
      return;
    }
    if (
      entry.last_election_date !== null &&
      editionDate !== null &&
      !isSeatNotVotedSinceEdition({
        editionDate,
        lastElectionDate: entry.last_election_date,
        termEnd,
        readOn,
        state: entry.state,
        unitKind,
      })
    ) {
      expiredTermRows += 1;
      return;
    }

    const seatMatch = DISTRICT_SEAT_RE.exec(seatSource);
    const seat =
      seatMatch?.[1] && seatMatch[2]
        ? `${seatMatch[1]
            .replace(/^trustee /iu, '')
            .replace(/^director(?:ial)? /iu, '')
            .replace(/^\w/u, (c) => c.toUpperCase())} ${seatMatch[2]}`
        : null;

    const dedupKey = `${unit.source_key}|${role.officeTitle}|${seat ?? ''}|${holder.full.toLowerCase()}`;
    if (dedup.has(dedupKey)) return;
    dedup.add(dedupKey);

    const quoteParts = [
      unit.name,
      role.officeTitle,
      seat,
      holder.full,
      termEnd !== null ? `term ends ${termEnd}` : null,
      undatedNote,
    ].filter((p): p is string => p !== null && p !== '');

    const built = directoryRow({
      directory: entry.directory,
      unit: {
        state: entry.state,
        name: unit.name,
        kind: unitKind,
        county: entry.county,
      },
      officeTitle: role.officeTitle,
      bodyName: role.bodyName,
      seat,
      holder,
      termEnd,
      selection: 'elected',
      sourceUrl,
      quote: words(quoteParts.join(' | ')),
      readOn,
      asOf: undated ? null : editionDate,
    });
    if (!rowCarriesContact(built)) {
      rows.push(built);
    }
  };

  let currentUnit: CountyScopedJurisdiction | null = null;
  let currentLabel = '';
  let inPosLastFirstTable = false;
  let idHeading = '';

  for (const raw of lines) {
    const line = raw.replace(/\u00a0/gu, ' ').trim();
    if (line === '') continue;
    const cells = line
      .split(' | ')
      .map((x) => x.trim())
      .filter(Boolean);
    if (cells.length === 0) continue;

    // Layout 1: "3150 | Unit Trustee Area 1" followed by "3150 | - | 1 | Name | Incumbent ... to MM/DD/YYYY"
    const l1Head = /^(\d{4}) \| ([A-Z].{5,})$/u.exec(line);
    if (l1Head?.[2] !== undefined && !/ \| [-–] \| /u.test(line)) {
      idHeading = l1Head[2];
      const cityMatch = /^(.*?) (City (?:Council|Mayor|Clerk|Treasurer))\b(.*)$/u.exec(idHeading);
      const target =
        cityMatch?.[1] !== undefined
          ? `City of ${cityMatch[1]}`
          : idHeading.replace(
              / (?:District|Trustee Area|Division|Zone|Area) (?:\d+|[A-H])\b.*$/u,
              '',
            );
      currentUnit = resolveUnit(target);
      if (currentUnit !== null) heads.add(currentUnit.source_key);
      continue;
    }
    const l1Row = /^\d{4} \| [-–] \| \d+ \| (.+?) \| (?:Incumbent|Appoint)/u.exec(line);
    if (l1Row?.[1] !== undefined) {
      if (currentUnit !== null) {
        const endMatch = / to (\d{1,2})\/(\d{1,2})\/(\d{4})/u.exec(line);
        const endStr =
          endMatch?.[1] && endMatch[2] && endMatch[3]
            ? `${endMatch[1]}/${endMatch[2]}/${endMatch[3]}`
            : null;
        pushRow(
          currentUnit,
          idHeading,
          parseDistrictTablePerson(l1Row[1]),
          idHeading.slice(8),
          endStr,
        );
      }
      continue;
    }

    // Layout 2: "Position | Last Name | First Name" (Skagit WA — strictly excluding Secretary & staff!)
    if (/^position \| last name \| first name/iu.test(line)) {
      inPosLastFirstTable = true;
      continue;
    }
    if (
      inPosLastFirstTable &&
      currentUnit !== null &&
      cells.length >= 3 &&
      /^(?:president|vice|treasurer|member|board|director|commissioner|chair|mayor|council|trustee|position|supervisor|place|alder)/iu.test(
        cells[0] ?? '',
      )
    ) {
      if (DISTRICT_NON_ELECTED_POSITION_RE.test(cells[0] ?? '')) continue;
      const holder = parseDistrictTablePerson(
        `${capAllCapsName(cells[2] ?? '')} ${capAllCapsName(cells[1] ?? '')}`,
      );
      const endCell =
        cells
          .slice(3)
          .filter((x) => /20\d{2}/u.test(x))
          .pop() ?? null;
      pushRow(currentUnit, cells[0] ?? '', holder, cells[0] ?? '', endCell);
      continue;
    }

    // Layout 3: "Board Member | - | Area 1 | Name | 2028", "Commissioner Position 1 | Name | 1-2026 | 12-2031"
    if (
      currentUnit !== null &&
      cells.length >= 2 &&
      /^(?:board member|director|commissioner|council|mayor|trustee|governing|city (?:clerk|treasurer)|member)/iu.test(
        cells[0] ?? '',
      ) &&
      (cells[0]?.length ?? 0) < 60
    ) {
      if (DISTRICT_NON_ELECTED_POSITION_RE.test(cells[0] ?? '')) continue;
      const nameIdx = cells.findIndex((x, j) => j > 0 && parseDistrictTablePerson(x) !== null);
      if (nameIdx > 0 && nameIdx <= 3) {
        const endCell =
          cells
            .slice(nameIdx + 1)
            .filter((x) => /20\d{2}/u.test(x))
            .pop() ?? null;
        pushRow(
          currentUnit,
          cells[0] ?? '',
          parseDistrictTablePerson(cells[nameIdx] ?? ''),
          cells.slice(0, nameIdx).join(' '),
          endCell,
        );
        continue;
      }
    }

    // Layout 4: "Member, Board of Directors Division 1" followed by "LAST, FIRST"
    if (
      /^(?:member|directors?|council|mayor|trustee)\b/iu.test(line) &&
      cells.length === 1 &&
      line.length < 80
    ) {
      currentLabel = line;
      continue;
    }
    if (currentUnit !== null && currentLabel !== '' && cells.length === 1) {
      const holder = parseDistrictLastFirst(line);
      if (holder !== null) {
        pushRow(currentUnit, currentLabel, holder, currentLabel);
        continue;
      }
    }

    // Unit heading transition.
    if (cells.length <= 3 && !/^\d/u.test(cells[0] ?? '') && !/@|http|www\./iu.test(line)) {
      const probe =
        cells.length > 1 && !/\b(?:board|name)\b/iu.test(cells[1] ?? '')
          ? (cells[0] ?? '')
          : line.replace(/ \| NAME$/u, '');
      const found = resolveUnit(probe);
      if (found !== null) {
        currentUnit = found;
        currentLabel = '';
        inPosLastFirstTable = false;
        heads.add(found.source_key);
      } else if (
        /\b(?:district|city of|town of|isd|mud|agency|authority)\b/iu.test(line) &&
        cells.length <= 2 &&
        line.length < 80 &&
        !/^(?:phone|address|email|member|director)/iu.test(line)
      ) {
        currentUnit = null;
        currentLabel = '';
        inPosLastFirstTable = false;
      }
    }
  }

  return { rows, placesPrinted: heads.size, expiredTermRows };
}
