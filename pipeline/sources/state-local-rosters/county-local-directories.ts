// Unified table-driven county local directory reader driven by `data/county-local-directories.yaml`.
// Supports block, table, inline, place-block, voter-report, and staff-card county lists across HTML
// and PDF documents while enforcing zero-PII streaming, place-name refusal, immediate board closing
// on every new title heading, MM/YYYY and pre-election freshness checks, missing-Census-place and
// over-seat fail-closed guards, and body-by-body edition retention.
import type { BJurisdiction } from '@citizenrun/shared';
import { load } from 'cheerio';
import {
  loadCountyLocalDirectoriesSync,
  type CountyDirectoryEditionLinkRule,
  type CountyLocalDirectoryEntry,
} from '../../lib/data-files.ts';
import type { RunContext } from '../../lib/runner.ts';
import {
  compareDirectoryEditionsByBody,
  isDirectoryEditionCurrent,
  isTermCurrentForElection,
  normalizeTermEndIso,
  type BodyEditionComparison,
} from '../../stages/local/roster-retention.ts';
import {
  cleanHolder,
  finalizeDirectoryRead,
  isPdfBytes,
  normalizeCase,
  normalizeParty,
  pdfPageLines,
  streamTransient,
  type PdfLine,
} from './batch23-shared.ts';
import {
  directoryRow,
  holderName,
  officialUrl,
  readFailure,
  words,
  type DirectoryRead,
  type DirectoryRow,
  type DirectoryUnitKind,
  type HolderName,
} from './types.ts';

export const SOURCE_IDS = [
  'ca-alameda-local-directory',
  'ca-butte-local-directory',
  'ca-madera-local-directory',
  'ca-mariposa-local-directory',
  'ca-placer-local-directory',
  'ca-san-mateo-school-directory',
  'ca-san-mateo-special-district-directory',
  'ca-stanislaus-local-directory',
  'ca-yolo-local-directory',
] as const;

export type CountyLocalDirectoryId = (typeof SOURCE_IDS)[number];

/** Reader tuple compatible with `DIRECTORY_READERS` in stage 9b and per-state reader modules. */
export type CountyLocalDirectoryReader = readonly [
  directory: string,
  read: (
    ctx: RunContext,
    browser: unknown,
    units?: readonly BJurisdiction[],
  ) => Promise<DirectoryRead>,
];

let cachedEntries: readonly CountyLocalDirectoryEntry[] | null = null;

function entriesCache(): readonly CountyLocalDirectoryEntry[] {
  if (cachedEntries === null) {
    cachedEntries = loadCountyLocalDirectoriesSync();
  }
  return cachedEntries;
}

/** Returns configured county local directories, optionally filtered to a two-letter state code. */
export function countyLocalDirectories(state?: string): readonly CountyLocalDirectoryEntry[] {
  const all = entriesCache();
  if (state === undefined) return all;
  const upper = state.toUpperCase();
  return all.filter((entry) => entry.state === upper);
}

/** Returns the set of configured county local directory keys for fallback filtering. */
export function countyLocalDirectoryKeys(state?: string): ReadonlySet<string> {
  return new Set(countyLocalDirectories(state).map((entry) => entry.directory));
}

/** All configured county local directory keys, ready to pass to `leagueFallback`. */
export const COUNTY_LOCAL_DIRECTORY_KEYS: ReadonlySet<string> = countyLocalDirectoryKeys();

/**
 * Returns `[directoryKey, readerFn]` tuples for all configured county lists in `state`,
 * suitable for one-line spread into a state's reader list (`...countyLocalDirectoryReaders('CA')`).
 */
export function countyLocalDirectoryReaders(state: string): readonly CountyLocalDirectoryReader[] {
  return countyLocalDirectories(state).map((entry): CountyLocalDirectoryReader => [
    entry.directory,
    (ctx, _browser, units) => readCountyLocalDirectory(ctx, entry, { units }),
  ]);
}

// --- Edition link discovery ---

export type DiscoveredEdition = {
  readonly url: string;
  readonly year: number | null;
  readonly date: string | null;
};

function extractLinkDate(text: string): {
  readonly year: number | null;
  readonly date: string | null;
} {
  const iso = /\b(20[2-3]\d)[-_./](0?[1-9]|1[0-2])[-_./](0?[1-9]|[12]\d|3[01])\b/u.exec(text);
  if (iso?.[1] !== undefined && iso[2] !== undefined && iso[3] !== undefined) {
    const date = `${iso[1]}-${iso[2].padStart(2, '0')}-${iso[3].padStart(2, '0')}`;
    return { year: Number(iso[1]), date };
  }
  const mdy = /\b(0?[1-9]|1[0-2])[-_./](0?[1-9]|[12]\d|3[01])[-_./](20[2-3]\d)\b/u.exec(text);
  if (mdy?.[1] !== undefined && mdy[2] !== undefined && mdy[3] !== undefined) {
    const date = `${mdy[3]}-${mdy[1].padStart(2, '0')}-${mdy[2].padStart(2, '0')}`;
    return { year: Number(mdy[3]), date };
  }
  const compact = /\b(0[1-9]|1[0-2])(0[1-9]|[12]\d|3[01])(20[2-3]\d)\b/u.exec(text);
  if (compact?.[1] !== undefined && compact[2] !== undefined && compact[3] !== undefined) {
    const date = `${compact[3]}-${compact[1]}-${compact[2]}`;
    return { year: Number(compact[3]), date };
  }
  const years = [...text.matchAll(/\b(20[2-3]\d)\b/gu)].map((m) => Number(m[1]));
  if (years.length > 0) {
    return { year: Math.max(...years), date: null };
  }
  return { year: null, date: null };
}

/**
 * Finds the newest edition link on a county landing page matching `rule`.
 * Always orders candidates by year descending, then extracted file date descending,
 * never blindly picking the first matching link on the page.
 */
export function discoverEditionUrl(
  html: string,
  baseUrl: string,
  rule: CountyDirectoryEditionLinkRule,
): DiscoveredEdition | null {
  if (rule.pick === 'direct') {
    const info = extractLinkDate(rule.direct_url);
    return { url: rule.direct_url, year: info.year, date: info.date };
  }
  const hrefRe = rule.href_pattern !== null ? new RegExp(rule.href_pattern, 'iu') : null;
  const textRe = rule.text_pattern !== null ? new RegExp(rule.text_pattern, 'iu') : null;
  const $ = load(html);
  const candidates: DiscoveredEdition[] = [];
  const seen = new Set<string>();

  $('a[href]').each((_idx, el) => {
    const rawHref = $(el).attr('href')?.trim();
    if (!rawHref || rawHref.startsWith('#') || /^javascript:/iu.test(rawHref)) return;
    let resolved: string;
    try {
      resolved = new URL(rawHref, baseUrl).toString();
    } catch {
      return;
    }
    const safe = officialUrl(resolved);
    if (safe === null || seen.has(safe)) return;

    const anchorText = words($(el).text());
    const hrefMatch = hrefRe === null || hrefRe.test(safe) || hrefRe.test(rawHref);
    const textMatch = textRe === null || textRe.test(anchorText);
    if (!hrefMatch && !textMatch) return;
    if (hrefRe !== null && !hrefMatch) return;
    if (hrefRe === null && textRe !== null && !textMatch) return;

    seen.add(safe);
    const fromHref = extractLinkDate(safe);
    const fromText = extractLinkDate(anchorText);
    const year =
      fromHref.year !== null && fromText.year !== null
        ? Math.max(fromHref.year, fromText.year)
        : (fromHref.year ?? fromText.year);
    const date =
      fromHref.date !== null && fromText.date !== null
        ? fromHref.date >= fromText.date
          ? fromHref.date
          : fromText.date
        : (fromHref.date ?? fromText.date);
    candidates.push({ url: safe, year, date });
  });

  if (candidates.length === 0) return null;
  candidates.sort((a, b) => {
    const yearDiff = (b.year ?? -1) - (a.year ?? -1);
    if (yearDiff !== 0) return yearDiff;
    const dateA = a.date ?? '';
    const dateB = b.date ?? '';
    if (dateA !== dateB) return dateB.localeCompare(dateA);
    return a.url.localeCompare(b.url);
  });
  return candidates[0] ?? null;
}

// --- Term-end parsing & statutory California resolution ---

const MONTHS: Readonly<Record<string, number>> = {
  jan: 1,
  january: 1,
  feb: 2,
  february: 2,
  mar: 3,
  march: 3,
  apr: 4,
  april: 4,
  may: 5,
  jun: 6,
  june: 6,
  jul: 7,
  july: 7,
  aug: 8,
  august: 8,
  sep: 9,
  sept: 9,
  september: 9,
  oct: 10,
  october: 10,
  nov: 11,
  november: 11,
  dec: 12,
  december: 12,
};

/** Computes the Nth occurrence (1-indexed) of `weekday` (0=Sun..5=Fri..6=Sat) in `year`-`month` (1..12). */
export function nthWeekdayOfMonth(
  year: number,
  month: number,
  weekday: number,
  nth: number,
): string {
  const firstDow = new Date(Date.UTC(year, month - 1, 1)).getUTCDay();
  const offset = (weekday - firstDow + 7) % 7;
  const day = 1 + offset + (nth - 1) * 7;
  return `${String(year)}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

/**
 * Resolves a bare 4-digit year in California to its statutory December turnover date:
 * - school districts: 2nd Friday in December (Cal. Educ. Code § 5017; e.g. 2026-12-11)
 * - special districts: 1st Friday in December (Cal. Elec. Code § 10554; e.g. 2026-12-04)
 * - other CA municipal bare year 2026: 2nd Friday in December (2026-12-11)
 */
function resolveStatutoryBareYear(
  yearStr: string,
  state?: string,
  unitKind?: DirectoryUnitKind | null,
): string {
  const year = Number(yearStr);
  if (state === 'CA') {
    if (unitKind === 'school_district') return nthWeekdayOfMonth(year, 12, 5, 2);
    if (unitKind === 'special_district') return nthWeekdayOfMonth(year, 12, 5, 1);
    if (year === 2026) return nthWeekdayOfMonth(year, 12, 5, 2);
  }
  return yearStr;
}

/**
 * Parses a term-end date from text, supporting ISO dates, `M/D/YYYY`, `MM/YYYY` (such as `11/2024`),
 * named months (`December 11, 2026`, `November 2024`), `YYYY-YYYY` ranges, and bare years.
 */
export function parseCountyTermEnd(
  raw: string | null | undefined,
  context: { readonly state?: string; readonly unitKind?: DirectoryUnitKind | null } = {},
): string | null {
  if (!raw) return null;
  const text = words(
    raw.replace(
      /\b(?:appt(?:'?d)?|appointed|elected|sworn|since)\s+(?:on\s+)?(?:\d{1,2}\/\d{1,2}\/20\d\d|\d{1,2}\/20\d\d|20\d\d)\b/giu,
      ' ',
    ),
  );
  if (text === '') return null;

  const isoFull = /\b(20\d{2})-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])\b/u.exec(text);
  if (isoFull?.[0] !== undefined && normalizeTermEndIso(isoFull[0]) !== null) {
    return isoFull[0];
  }

  const slashMdy = /\b(0?[1-9]|1[0-2])\/(0?[1-9]|[12]\d|3[01])\/(20\d{2})\b/u.exec(text);
  if (slashMdy?.[1] !== undefined && slashMdy[2] !== undefined && slashMdy[3] !== undefined) {
    const iso = `${slashMdy[3]}-${slashMdy[1].padStart(2, '0')}-${slashMdy[2].padStart(2, '0')}`;
    if (normalizeTermEndIso(iso) !== null) return iso;
  }

  const slashMy = /\b(0?[1-9]|1[0-2])\/(20\d{2})\b/u.exec(text);
  if (slashMy?.[1] !== undefined && slashMy[2] !== undefined) {
    return `${slashMy[2]}-${slashMy[1].padStart(2, '0')}`;
  }

  const namedFull =
    /\b(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\.?\s+(\d{1,2}),?\s+(20\d{2})\b/iu.exec(
      text,
    );
  if (namedFull?.[1] !== undefined && namedFull[2] !== undefined && namedFull[3] !== undefined) {
    const month = MONTHS[namedFull[1].toLowerCase()];
    const day = Number(namedFull[2]);
    if (month !== undefined && day >= 1 && day <= 31) {
      const iso = `${namedFull[3]}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
      if (normalizeTermEndIso(iso) !== null) return iso;
    }
  }

  const namedMy =
    /\b(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\.?\s+(20\d{2})\b/iu.exec(
      text,
    );
  if (namedMy?.[1] !== undefined && namedMy[2] !== undefined) {
    const month = MONTHS[namedMy[1].toLowerCase()];
    if (month !== undefined) {
      return `${namedMy[2]}-${String(month).padStart(2, '0')}`;
    }
  }

  const range = /\b20\d{2}\s*[-–—]\s*(20\d{2})\b/u.exec(text);
  if (range?.[1] !== undefined) {
    return resolveStatutoryBareYear(range[1], context.state, context.unitKind);
  }

  const explicitYear =
    /\b(?:term\s+(?:ends?|ending|exp(?:ires?)?\.?)|expires?|exp\.?|until|thru|through|next\s+election)\s*:?\s*(20\d{2})\b/iu.exec(
      text,
    );
  if (explicitYear?.[1] !== undefined) {
    return resolveStatutoryBareYear(explicitYear[1], context.state, context.unitKind);
  }

  const bareYear = /\b(20[2-3]\d)\b/u.exec(text);
  if (bareYear?.[1] !== undefined) {
    return resolveStatutoryBareYear(bareYear[1], context.state, context.unitKind);
  }

  return null;
}

/** Extracts an edition/revision date printed in a directory header (`Revised: 04/18/2024`, etc.). */
export function extractEditionDateFromText(rawText: string): string | null {
  const head = rawText.slice(0, 1500);
  const pattern =
    /\b(?:revised|updated|as\s+of|edition|published|effective|printed|last\s+updated|rev\.?)\s*:?\s*([A-Za-z]+\s+\d{1,2},?\s+20\d{2}|[A-Za-z]+\s+20\d{2}|\d{1,2}\/\d{1,2}\/20\d{2}|\d{1,2}\/20\d{2}|20\d{2}-\d{2}-\d{2}|20\d{2})\b/iu;
  const match = pattern.exec(head);
  if (match?.[1] === undefined) return null;
  return parseCountyTermEnd(match[1]);
}

// --- Place-name refusal, hired firms, and unit/office classification ---

const UNIT_SUFFIX_RE =
  /\s+(?:unified\s+school\s+district|union\s+elementary\s+school\s+district|union\s+school\s+district|elementary\s+school\s+district|high\s+school\s+district|joint\s+unified\s+school\s+district|community\s+college\s+district|school\s+district|community\s+services\s+district|fire\s+protection\s+district|irrigation\s+district|water\s+district|sanitary\s+district|recreation\s+(?:and|&)\s+park\s+district|recreation\s+district|hospital\s+district|healthcare\s+district|cemetery\s+district|drainage\s+district|reclamation\s+district|municipal\s+utility\s+district|public\s+utility\s+district|township|twp\.?|borough|village|city|town|county|cdp)$/iu;

const UNIT_PREFIX_RE = /^(?:city|town|village|borough|township)\s+of\s+/iu;

/** Normalizes a place or jurisdiction name into a canonical lowercase key for matching/refusal. */
export function normalizePlaceKey(raw: string): string {
  return words(raw)
    .replace(UNIT_PREFIX_RE, '')
    .replace(UNIT_SUFFIX_RE, '')
    .replace(/[,.:;]+$/u, '')
    .toLowerCase()
    .trim();
}

const EXCLUDED_CENSUS_UNIT_RE =
  /\b(?:pension|retirement|authority|authorities|housing\s+authority|redevelopment\s+agency|redevelopment\s+authority|industrial\s+development|parking\s+authority|finance\s+authority)\b/iu;

/** True when a Census unit is a pension plan or appointed authority excluded from missing-place checks. */
export function isExcludedCensusUnit(name: string): boolean {
  return EXCLUDED_CENSUS_UNIT_RE.test(name);
}

const NON_PERSON_PLACE_WORD_RE =
  /\b(?:district|township|twp\.?|borough|village|city|town|county|school|unified|elementary|water|irrigation|fire|hospital|sanitary|sewer|cemetery|recreation|reclamation|drainage|levee|community\s+services|authority|commission|board|council|hall|municipal|pension|retirement|complex|courthouse|department|office|precinct|ward|division|region|zone|area)\b/iu;

const HIRED_FIRM_RE =
  /\b(?:llc|l\.l\.c\.?|llp|l\.l\.p\.?|p\.c\.?|p\.a\.?|cpa|c\.p\.a\.?|inc\.?|corp\.?|corporation|company|co\.|associates?|assoc\.?|partners?|group|services|solutions|consulting|consultants?|agency|bureau|collections?|berkheimer|keystone\s+collections|hab-?eit|jordan\s+tax|maher\s+duessel|turnley|auditing|accounting|tax\s+service|law\s+office|attorneys?\s+at\s+law|firm|management|advisors?)\b|&\s*(?:co\.?|associates?|sons?|partners?)\b/iu;

/** True when `raw` names a hired firm, CPA partnership, or commercial tax collection company. */
export function isHiredFirm(raw: string): boolean {
  return HIRED_FIRM_RE.test(words(raw));
}

/** True when `candidate` matches a known place/jurisdiction name or carries jurisdiction words. */
export function isPlaceOrJurisdictionName(
  candidate: string,
  placeNames: ReadonlySet<string>,
): boolean {
  const cleaned = words(candidate);
  if (cleaned === '') return false;
  if (NON_PERSON_PLACE_WORD_RE.test(cleaned)) return true;
  const fullLower = cleaned.toLowerCase();
  if (placeNames.has(fullLower)) return true;
  const normalized = normalizePlaceKey(cleaned);
  return normalized !== '' && placeNames.has(normalized);
}

export type ExpectedCensusPlace = {
  readonly name: string;
  readonly kind: DirectoryUnitKind;
};

/** Builds both the place-name refusal set and expected Census unit list from jurisdictions. */
export function buildCountyPlaceIndex(
  entry: Pick<CountyLocalDirectoryEntry, 'state' | 'county' | 'county_geoid' | 'expected_kinds'>,
  units: readonly BJurisdiction[] = [],
  extraPlaceNames: readonly string[] = [],
  extraCensusPlaces: readonly ExpectedCensusPlace[] = [],
): {
  readonly placeNames: Set<string>;
  readonly expectedPlaces: ExpectedCensusPlace[];
} {
  const placeNames = new Set<string>();
  const addPlace = (raw: string) => {
    const clean = words(raw);
    if (clean === '') return;
    placeNames.add(clean.toLowerCase());
    const norm = normalizePlaceKey(clean);
    if (norm !== '') placeNames.add(norm);
  };

  addPlace(entry.county);
  addPlace(`${entry.county} County`);
  for (const extra of extraPlaceNames) addPlace(extra);

  const expectedKinds = new Set<string>(entry.expected_kinds);
  const expectedPlaces: ExpectedCensusPlace[] = [];
  const seenExpected = new Set<string>();

  const countyParent = `county:${entry.county_geoid}`;
  const stateUnits = units.filter((u) => u.state === entry.state && u.census_active);
  for (const u of stateUnits) {
    addPlace(u.name);
    if (isExcludedCensusUnit(u.name)) continue;
    const mappedKind = mapJurisdictionKind(u.kind);
    if (mappedKind === null || !expectedKinds.has(mappedKind)) continue;
    const inCounty =
      u.parent_key === countyParent ||
      (u.county_geoid !== undefined && u.county_geoid === entry.county_geoid);
    if (!inCounty) continue;
    const norm = normalizePlaceKey(u.name);
    const dedupKey = `${mappedKind}|${norm}`;
    if (seenExpected.has(dedupKey)) continue;
    seenExpected.add(dedupKey);
    expectedPlaces.push({ name: normalizeCase(words(u.name)), kind: mappedKind });
  }

  for (const place of extraCensusPlaces) {
    addPlace(place.name);
    if (isExcludedCensusUnit(place.name)) continue;
    if (!expectedKinds.has(place.kind)) continue;
    const norm = normalizePlaceKey(place.name);
    const dedupKey = `${place.kind}|${norm}`;
    if (seenExpected.has(dedupKey)) continue;
    seenExpected.add(dedupKey);
    expectedPlaces.push(place);
  }

  return { placeNames, expectedPlaces };
}

function mapJurisdictionKind(kind: string): DirectoryUnitKind | null {
  switch (kind) {
    case 'city':
    case 'town':
    case 'village':
    case 'township':
    case 'borough':
    case 'municipality':
    case 'school_district':
    case 'special_district':
      return kind;
    default:
      return null;
  }
}

// --- Unit heading classification ---

const SKIP_SECTION_RE =
  /^(?:federal|united\s+states|u\.?s\.?\s+(?:senat|house|rep|congress)|state\s+(?:of\s+|senat|assembly|rep|officer|official|executive)|congressional|legislative|judicial|superior\s+court|court\s+of\s+appeal|supreme\s+court|county\s+(?:central\s+committee|officers?|elected\s+officials|departments?)|elected\s+officials|table\s+of\s+contents|index|page\s+\d+|municipal\s+advisory\s+council)/iu;

const APPOINTED_AUTHORITY_UNIT_RE =
  /\b(?:municipal\s+authority|water\s+authority|sewer\s+authority|sanitary\s+authority|housing\s+authority|redevelopment\s+authority|parking\s+authority|industrial\s+development\s+authority|planning\s+commission|zoning\s+(?:hearing\s+)?board|advisory\s+(?:council|board|committee)|pension\s+plan|retirement\s+board)\b/iu;

const SCHOOL_DISTRICT_RE =
  /\b(?:unified\s+school\s+district|union\s+elementary\s+school\s+district|union\s+school\s+district|elementary\s+school\s+district|high\s+school\s+district|joint\s+unified\s+school\s+district|school\s+district|community\s+college\s+district|board\s+of\s+education|isd|usd|esd|jusd|uhsd)\b/iu;

const SPECIAL_DISTRICT_RE =
  /\b(?:water\s+district|water\s+agency|water\s+control\s+district|irrigation\s+district|fire\s+protection\s+district|rural\s+fire\s+district|fire\s+district|hospital\s+district|healthcare\s+district|health\s+care\s+district|sanitary\s+district|sewer\s+district|cemetery\s+district|recreation\s+(?:and|&)\s+park\s+district|park\s+(?:and|&)\s+recreation\s+district|recreation\s+district|reclamation\s+district|levee\s+district|drainage\s+district|dike\s+district|diking\s+district|port\s+of\b|port\s+district|harbor\s+district|community\s+services\s+district|public\s+utility\s+district|municipal\s+utility\s+district|utility\s+district|transit\s+district|library\s+district|mosquito\s+(?:abatement|and\s+vector)\s+district|vector\s+control\s+district|resource\s+conservation\s+district|conservation\s+district|soil\s+(?:and|&)\s+water|mud\b|pud\b|csd\b|fpd\b|rpd\b|rcd\b)\b/iu;

export type ClassifiedUnit =
  | { readonly kind: 'unit'; readonly name: string; readonly unitKind: DirectoryUnitKind }
  | { readonly kind: 'skipped'; readonly reason: string };

function matchesSkipWord(line: string, skipWords: readonly string[]): boolean {
  if (skipWords.length === 0) return false;
  const lower = line.toLowerCase();
  return skipWords.some((word) => {
    const w = word.trim().toLowerCase();
    if (w === '') return false;
    const escaped = w.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
    return new RegExp(`\\b${escaped}\\b`, 'iu').test(lower);
  });
}

/**
 * Classifies a section heading as a local unit or skipped/non-local section.
 * Explicit municipal forms (`City of Waterford`, `Borough of Ohioville`, `Township of Brighton`)
 * are matched BEFORE special-district keywords so names like `Waterford` never misclassify as water districts.
 */
export function classifyUnitHeading(
  raw: string,
  skipWords: readonly string[] = [],
): ClassifiedUnit | null {
  const text = words(raw)
    .replace(/\s*\(landowner[^)]*\)\s*/giu, ' ')
    .replace(/[:\-–—•*]+$/u, '')
    .trim();
  if (text === '' || text.length > 140) return null;
  // Never treat a street address or email/phone line as a unit heading.
  if (
    /^\d{2,}\s+/u.test(text) ||
    /@/u.test(text) ||
    /\b\d{3}[-.)]\s*\d{3}[-.]\d{4}\b/u.test(text)
  ) {
    return null;
  }

  if (SKIP_SECTION_RE.test(text) || APPOINTED_AUTHORITY_UNIT_RE.test(text)) {
    return { kind: 'skipped', reason: text };
  }

  // 1. Explicit school district headings first (never match city/town namesake).
  if (SCHOOL_DISTRICT_RE.test(text)) {
    if (matchesSkipWord(text, skipWords) && /\b(?:county\s+office|superintendent)\b/iu.test(text)) {
      return { kind: 'skipped', reason: text };
    }
    return { kind: 'unit', name: normalizeCase(text), unitKind: 'school_district' };
  }

  // 2. Explicit municipal prefixes (`City of Waterford`, `Town of Paradise`, `Borough of Ohioville`, etc.).
  const prefix =
    /^(city|town|village|borough|township)\s+of\s+([A-Za-z][A-Za-z .'-]{1,60})$/iu.exec(text);
  if (prefix?.[1] !== undefined && prefix[2] !== undefined) {
    const kindWord = prefix[1].toLowerCase() as
      'city' | 'town' | 'village' | 'borough' | 'township';
    const placeName = normalizeCase(prefix[2]);
    return { kind: 'unit', name: placeName, unitKind: kindWord };
  }

  // 3. Explicit municipal suffixes (`Brighton Township`, `Waterford City`, `Ohioville Borough`, `Newark Valley Town Offices`).
  const suffix =
    /^([A-Za-z][A-Za-z .'-]{1,60}?)\s+(charter\s+township|township|twp\.?|borough|village|city|town)(?:\s+(?:council|offices?|government|hall|board))?$/iu.exec(
      text,
    );
  if (suffix?.[1] !== undefined && suffix[2] !== undefined) {
    const rawName = suffix[1].trim();
    if (
      !/\b(?:school|water|fire|hospital|sanitary|cemetery|recreation|irrigation)\b/iu.test(rawName)
    ) {
      const kindRaw = suffix[2].toLowerCase();
      const unitKind: DirectoryUnitKind =
        kindRaw.includes('township') || kindRaw.startsWith('twp')
          ? 'township'
          : kindRaw === 'borough'
            ? 'borough'
            : kindRaw === 'village'
              ? 'village'
              : kindRaw === 'city'
                ? 'city'
                : 'town';
      return { kind: 'unit', name: normalizeCase(rawName), unitKind };
    }
  }

  // 4. Special districts (strict word-boundary matching; never triggered by `Waterford`).
  if (SPECIAL_DISTRICT_RE.test(text)) {
    return { kind: 'unit', name: normalizeCase(text), unitKind: 'special_district' };
  }

  if (matchesSkipWord(text, skipWords)) {
    return { kind: 'skipped', reason: text };
  }

  return null;
}

// --- Office heading classification & board closing ---

export type ClassifiedOffice =
  | {
      readonly kind: 'elected';
      readonly officeTitle: string;
      readonly bodyName: string | null;
      readonly seat: string | null;
      readonly role: string | null;
    }
  | {
      readonly kind: 'closed';
      readonly reason: string;
    };

const APPOINTED_OR_CLOSING_HEADING_RE =
  /\b(?:appointed|appt\.?|contracted|planning\s+commission|planning\s+board|zoning(?:\s+hearing)?\s+board|municipal\s+authority|water\s+authority|sewer\s+authority|superintendent(?!\s+of\s+highways)|general\s+manager|city\s+manager|town\s+manager|village\s+manager|borough\s+manager|township\s+manager|solicitor|attorney|counsel|engineer|building\s+inspector|code\s+enforcement|police\s+chief|fire\s+chief|secretary|executive\s+director|administrator|deputy\s+clerk|deputy\s+treasurer|health\s+officer|dog\s+warden|historian|registrar|advisory\s+(?:council|board|committee)|municipal\s+advisory|central\s+committee|precinct\s+committee)\b/iu;

const SEAT_LABEL_RE =
  /\b((?:trustee\s+)?area\s+[A-Za-z0-9-]+|district\s+(?:no\.?\s*)?[A-Za-z0-9-]+|division\s+[A-Za-z0-9-]+|ward\s+[A-Za-z0-9-]+|zone\s+[A-Za-z0-9-]+|position\s+(?:no\.?\s*)?[A-Za-z0-9-]+|place\s+[A-Za-z0-9-]+|seat\s+[A-Za-z0-9-]+|region\s+[A-Za-z0-9-]+|at[- ]large|no\.?\s*\d+|#\d+)\b/iu;

function extractSeatLabel(text: string): string | null {
  const m = SEAT_LABEL_RE.exec(text);
  return m?.[1] !== undefined ? words(m[1]) : null;
}

/**
 * Classifies an office heading line. Returns `{ kind: 'closed' }` for EVERY appointed, non-elected,
 * or skipped title heading so the parser closes the preceding board section immediately.
 */
export function classifyOfficeHeading(
  raw: string,
  unitKind: DirectoryUnitKind | null,
  skipWords: readonly string[] = [],
): ClassifiedOffice | null {
  const text = words(raw)
    .replace(/[:\-–—•*]+$/u, '')
    .trim();
  if (text === '' || text.length > 140) return null;

  // Immediate board closing on any appointed/non-elected heading (e.g. `CLERK: (Appointed)`).
  if (
    APPOINTED_OR_CLOSING_HEADING_RE.test(text) ||
    /\(\s*(?:appointed|appt\.?|contracted|non-?elected)\s*\)/iu.test(text)
  ) {
    return { kind: 'closed', reason: text };
  }

  // Assessor is appointed/excluded outside Illinois unless explicitly configured.
  if (/^(?:town|village|city|borough)?\s*assessor$/iu.test(text)) {
    return { kind: 'closed', reason: text };
  }

  const seat = extractSeatLabel(text);

  // Town Board Chair / Chairperson / Chairman (`CDM-14`).
  if (
    /^(?:town\s+board\s+chair(?:person|man|woman)?|town\s+chair(?:person|man|woman)?)$/iu.test(text)
  ) {
    return {
      kind: 'elected',
      officeTitle: 'Town Board Chair',
      bodyName: 'Town Board',
      seat,
      role: 'Chair',
    };
  }

  if (/^(?:vice\s+mayor|deputy\s+mayor|mayor\s+pro\s+tem)$/iu.test(text)) {
    return {
      kind: 'elected',
      officeTitle: 'Councilmember',
      bodyName: unitKind === 'town' ? 'Town Council' : 'City Council',
      seat,
      role: normalizeCase(text),
    };
  }
  if (/^mayor\b/iu.test(text)) {
    return { kind: 'elected', officeTitle: 'Mayor', bodyName: null, seat, role: null };
  }

  if (/^(?:village\s+)?president\b/iu.test(text) && unitKind === 'village') {
    return {
      kind: 'elected',
      officeTitle: 'Village President',
      bodyName: 'Village Board',
      seat,
      role: 'President',
    };
  }

  if (
    /\b(?:city\s+council|town\s+council|borough\s+council|common\s+council|council\s*members?|councilmen|councilwomen|council)\b/iu.test(
      text,
    )
  ) {
    const bodyName =
      unitKind === 'town'
        ? 'Town Council'
        : unitKind === 'borough'
          ? 'Borough Council'
          : unitKind === 'village'
            ? 'Village Council'
            : 'City Council';
    return { kind: 'elected', officeTitle: 'Councilmember', bodyName, seat, role: null };
  }

  if (/\b(?:alderperson|alderman|aldermen|alderwoman|alder)\b/iu.test(text)) {
    return {
      kind: 'elected',
      officeTitle: 'Alderperson',
      bodyName: 'City Council',
      seat,
      role: null,
    };
  }

  if (/\b(?:township\s+)?(?:board\s+of\s+)?supervisors?\b/iu.test(text)) {
    const bodyName = unitKind === 'town' ? 'Town Board' : 'Board of Supervisors';
    return { kind: 'elected', officeTitle: 'Supervisor', bodyName, seat, role: null };
  }

  if (
    /\b(?:school\s+directors?|governing\s+board\s+members?|school\s+board\s+members?|board\s+of\s+education)\b/iu.test(
      text,
    )
  ) {
    return {
      kind: 'elected',
      officeTitle: unitKind === 'school_district' ? 'Board Member' : 'School Director',
      bodyName: 'School Board',
      seat,
      role: null,
    };
  }

  if (
    /\b(?:board\s+members?|board\s+of\s+trustees|board\s+of\s+directors|trustees?|directors?|commissioners?)\b/iu.test(
      text,
    )
  ) {
    if (unitKind === 'school_district') {
      return {
        kind: 'elected',
        officeTitle: 'Board Member',
        bodyName: 'School Board',
        seat,
        role: null,
      };
    }
    if (unitKind === 'special_district') {
      const isCommissioner = /\bcommissioner\b/iu.test(text);
      return {
        kind: 'elected',
        officeTitle: isCommissioner ? 'Commissioner' : 'Director',
        bodyName: 'Board of Directors',
        seat,
        role: null,
      };
    }
    if (unitKind === 'village') {
      return {
        kind: 'elected',
        officeTitle: 'Trustee',
        bodyName: 'Village Board',
        seat,
        role: null,
      };
    }
    if (unitKind === 'town' || unitKind === 'township') {
      return {
        kind: 'elected',
        officeTitle: 'Trustee',
        bodyName: unitKind === 'town' ? 'Town Board' : 'Township Board',
        seat,
        role: null,
      };
    }
    return {
      kind: 'elected',
      officeTitle: 'Board Member',
      bodyName: 'Board',
      seat,
      role: null,
    };
  }

  if (/^(?:town|village|city|borough|township)?\s*clerk\s*[-/]\s*treasurer$/iu.test(text)) {
    return { kind: 'elected', officeTitle: 'Clerk-Treasurer', bodyName: null, seat, role: null };
  }
  if (/^(?:town|village|city|borough|township)?\s*clerk$/iu.test(text)) {
    return { kind: 'elected', officeTitle: 'Clerk', bodyName: null, seat, role: null };
  }
  if (/^(?:town|village|city|borough|township)?\s*treasurer$/iu.test(text)) {
    return { kind: 'elected', officeTitle: 'Treasurer', bodyName: null, seat, role: null };
  }
  if (/\b(?:tax\s+collector|collector\s+of\s+taxes)\b/iu.test(text)) {
    return { kind: 'elected', officeTitle: 'Tax Collector', bodyName: null, seat, role: null };
  }
  if (/\bauditors?\b/iu.test(text)) {
    return { kind: 'elected', officeTitle: 'Auditor', bodyName: null, seat, role: null };
  }
  if (
    /\b(?:superintendent\s+of\s+highways|highway\s+superintendent|highway\s+commissioner)\b/iu.test(
      text,
    )
  ) {
    return {
      kind: 'elected',
      officeTitle: 'Highway Superintendent',
      bodyName: null,
      seat,
      role: null,
    };
  }
  if (/\btown\s+justice\b/iu.test(text)) {
    return { kind: 'elected', officeTitle: 'Town Justice', bodyName: null, seat, role: null };
  }

  // Check seat-only sub-headings inside an already-known board unit (e.g. `Trustee Area 5`).
  if (
    seat !== null &&
    /^(?:trustee\s+area|area|district|division|ward|zone|position|place|seat)\s+[A-Za-z0-9-]+$/iu.test(
      text,
    )
  ) {
    if (unitKind === 'school_district') {
      return {
        kind: 'elected',
        officeTitle: 'Board Member',
        bodyName: 'School Board',
        seat,
        role: null,
      };
    }
    if (unitKind === 'special_district') {
      return {
        kind: 'elected',
        officeTitle: 'Director',
        bodyName: 'Board of Directors',
        seat,
        role: null,
      };
    }
    return {
      kind: 'elected',
      officeTitle: 'Councilmember',
      bodyName: unitKind === 'town' ? 'Town Council' : 'City Council',
      seat,
      role: null,
    };
  }

  if (matchesSkipWord(text, skipWords)) {
    return { kind: 'closed', reason: text };
  }

  return null;
}

// --- Contact stripping & candidate name parsing ---

const INLINE_CONTACT_CUT_RE =
  /(?:\.{3,}|\b(?:p\.?o\.?\s*box|box\s+\d+|cell|home|tel|phone|fax|email|e-mail|office|work|mailing|address)\s*:?|\b[HWC]\s*:\s*|\(\d{3}\)\s*\d{3}[-.\s]\d{4}\b|\b\d{3}[-.)]\s*\d{3}[-.]\d{4}\b|\S+@\S+|\b\d{1,5}\s+[A-Za-z][A-Za-z.\s]+(?:st(?:reet)?|rd|road|ave(?:nue)?|blvd|dr(?:ive)?|ln|lane|way|ct|court|pl|place|cir|circle|hwy|highway|pkwy|trl|trail)\b|\b[A-Z]{2}\s+\d{5}(?:-\d{4})?\b)/iu;

/**
 * Extracts term end and party before dropping all trailing contact data (addresses, phones, emails,
 * dot leaders, brackets) from a holder line.
 */
export function extractHolderLineFields(
  raw: string,
  opts: {
    readonly state?: string;
    readonly unitKind?: DirectoryUnitKind | null;
    readonly nameOrder?: 'first_last' | 'last_first';
  } = {},
): {
  readonly nameText: string;
  readonly termEnd: string | null;
  readonly party: string | null;
  readonly selection: 'elected' | 'appointed';
} {
  const partyMatch =
    /\(\s*([RDILC]|Rep\.?|Dem\.?|Ind\.?)\s*\)|\b(Republican|Democratic|Democrat)\b/iu.exec(raw);
  const party = normalizeParty(partyMatch?.[1] ?? partyMatch?.[2] ?? null);
  const selection: 'elected' | 'appointed' = /\b(?:appointed|appt\.?)\b/iu.test(raw)
    ? 'appointed'
    : 'elected';

  // Extract term end before stripping trailing digits/addresses.
  // Strip phone numbers and 5-digit ZIP codes first so they never look like years.
  const withoutPhoneZip = raw
    .replace(/\(\d{3}\)\s*\d{3}[-.\s]\d{4}\b/gu, ' ')
    .replace(/\b\d{3}[-.)]\s*\d{3}[-.]\d{4}\b/gu, ' ')
    .replace(/\b\d{5}(?:-\d{4})?\b/gu, ' ')
    .replace(/^\d{1,5}\s+[A-Za-z]/u, ' ');
  const termEnd = parseCountyTermEnd(withoutPhoneZip, {
    state: opts.state,
    unitKind: opts.unitKind,
  });

  // Cut everything from the first contact token, dot leader, email, or bracketed note onward.
  let cleaned = raw;
  const cut = INLINE_CONTACT_CUT_RE.exec(cleaned);
  if (cut !== null && cut.index > 0) {
    cleaned = cleaned.slice(0, cut.index);
  } else if (cut !== null && cut.index === 0) {
    cleaned = '';
  }

  cleaned = cleaned
    .replace(
      /\b(?:term\s+(?:ends?|ending|exp(?:ires?)?\.?)|expires?|exp\.?|until|thru|through)\s*:?\s*(?:[A-Za-z]+\s+\d{1,2},?\s+20\d{2}|[A-Za-z]+\s+20\d{2}|\d{1,2}\/\d{1,2}\/20\d{2}|\d{1,2}\/20\d{2}|20\d{2}-\d{2}-\d{2}|20\d{2}\s*[-–—]\s*20\d{2}|20\d{2})/giu,
      ' ',
    )
    .replace(/\b20\d{2}\s*[-–—]\s*20\d{2}\b/gu, ' ')
    .replace(/\b\d{1,2}\/\d{1,2}\/20\d{2}\b/gu, ' ')
    .replace(/\b(?:0?[1-9]|1[0-2])\/20\d{2}\b/gu, ' ')
    .replace(/\b20\d{2}-\d{2}-\d{2}\b/gu, ' ')
    .replace(/\b20[2-3]\d\b/gu, ' ')
    .replace(/\[[^\]]*\]/gu, ' ')
    .replace(
      /\(\s*(?:[RDILCN]|Rep\.?|Dem\.?|Ind\.?|Appointed|Appt\.?[^)]*|Elected|Chair(?:man|person)?|Vice\s+Chair|President|Vice\s+President|Mayor|Trustee|Director|Member|\d{4}|\d{1,2}\/\d{4})\s*\)/giu,
      ' ',
    )
    .replace(
      /\b(?:Republican|Democratic|Democrat|Nonpartisan|Appointed|Elected|Incumbent)\b/giu,
      ' ',
    )
    .replace(
      /,\s*(?:President|Vice\s+President|Chair(?:man|person)?|Vice\s+Chair|Mayor|Clerk|Treasurer|Member|Director|Trustee|Supervisor)\b.*$/iu,
      '',
    )
    .replace(/\s*[-–—|•*([\s]+\s*$/u, '')
    .replace(/^\s*[-–—|•*]+\s*/u, '');

  cleaned = words(cleaned);

  if (opts.nameOrder === 'last_first' && cleaned.includes(',')) {
    const parts = cleaned.split(',').map((p) => words(p));
    if (
      parts.length === 2 &&
      parts[0] !== undefined &&
      parts[1] !== undefined &&
      parts[0] !== '' &&
      parts[1] !== '' &&
      !/^(?:Jr\.?|Sr\.?|II|III|IV|V)$/iu.test(parts[1])
    ) {
      cleaned = `${parts[1]} ${parts[0]}`;
    }
  }

  return { nameText: cleaned, termEnd, party, selection };
}

function parseGuardedHolder(
  nameText: string,
  placeNames: ReadonlySet<string>,
  diagnostics: { refusedPlaceNames: string[]; rejectedFirms: string[] },
): HolderName | null {
  if (nameText === '') return null;
  if (isHiredFirm(nameText)) {
    diagnostics.rejectedFirms.push(nameText);
    return null;
  }
  if (isPlaceOrJurisdictionName(nameText, placeNames)) {
    diagnostics.refusedPlaceNames.push(nameText);
    return null;
  }
  const holder = cleanHolder(nameText) ?? holderName(normalizeCase(nameText));
  if (holder === null) return null;
  if (isHiredFirm(holder.full)) {
    diagnostics.rejectedFirms.push(holder.full);
    return null;
  }
  if (isPlaceOrJurisdictionName(holder.full, placeNames)) {
    diagnostics.refusedPlaceNames.push(holder.full);
    return null;
  }
  return holder;
}

// --- Guards: Missing Census places in text & over-seat boards ---

export type MissingPlaceAlarm = {
  readonly place: string;
  readonly kind: DirectoryUnitKind;
  readonly precedingUnit: string | null;
};

export type OverSeatAlarm = {
  readonly unitName: string;
  readonly unitKind: DirectoryUnitKind | null;
  readonly officeTitle: string;
  readonly count: number;
  readonly maxSeats: number;
};

export type CountyDirectoryParseDiagnostics = {
  readonly editionDate: string | null;
  readonly refusedPreElectionEdition: boolean;
  readonly heldFutureEdition: boolean;
  readonly expiredTermRows: number;
  readonly refusedPlaceNames: readonly string[];
  readonly rejectedFirms: readonly string[];
  readonly missingPlacesInText: readonly MissingPlaceAlarm[];
  readonly overSeatBodies: readonly OverSeatAlarm[];
  readonly guardFailed: boolean;
};

export type CountyDirectoryParseResult = {
  readonly rows: readonly DirectoryRow[];
  readonly unreadLines: readonly string[];
  readonly diagnostics: CountyDirectoryParseDiagnostics;
};

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
}

function findPlaceMentionInLines(
  placeName: string,
  placeKind: DirectoryUnitKind,
  lines: readonly string[],
): number {
  const norm = normalizePlaceKey(placeName);
  if (norm === '' || norm.length < 3) return -1;

  const patterns: RegExp[] = [];
  if (placeKind === 'city') {
    patterns.push(new RegExp(`\\bcity\\s+of\\s+${escapeRegExp(norm)}\\b`, 'iu'));
    patterns.push(new RegExp(`\\b${escapeRegExp(norm)}\\s+city\\b`, 'iu'));
  } else if (placeKind === 'town') {
    patterns.push(new RegExp(`\\btown\\s+of\\s+${escapeRegExp(norm)}\\b`, 'iu'));
    patterns.push(new RegExp(`\\b${escapeRegExp(norm)}\\s+town\\b`, 'iu'));
  } else if (placeKind === 'borough') {
    patterns.push(new RegExp(`\\bborough\\s+of\\s+${escapeRegExp(norm)}\\b`, 'iu'));
    patterns.push(new RegExp(`\\b${escapeRegExp(norm)}\\s+borough\\b`, 'iu'));
  } else if (placeKind === 'village') {
    patterns.push(new RegExp(`\\bvillage\\s+of\\s+${escapeRegExp(norm)}\\b`, 'iu'));
    patterns.push(new RegExp(`\\b${escapeRegExp(norm)}\\s+village\\b`, 'iu'));
  } else if (placeKind === 'township') {
    patterns.push(new RegExp(`\\btownship\\s+of\\s+${escapeRegExp(norm)}\\b`, 'iu'));
    patterns.push(new RegExp(`\\b${escapeRegExp(norm)}\\s+(?:township|twp\\.?)\\b`, 'iu'));
  }
  patterns.push(
    new RegExp(
      `^\\s*${escapeRegExp(norm)}(?:\\s*[-–—:,(\\[]|\\s+(?:borough|township|twp\\.?|city|town|village)\\b|$)`,
      'iu',
    ),
  );
  patterns.push(new RegExp(`^\\s*${escapeRegExp(placeName)}\\s*$`, 'iu'));

  for (let i = 0; i < lines.length; i++) {
    const line = words(lines[i] ?? '');
    if (line === '') continue;
    // Skip mailing address lines containing ZIP codes or street numbers.
    if (/^\d{1,5}\s+/u.test(line) || /\b[A-Z]{2}\s+\d{5}\b/u.test(line)) continue;
    if (patterns.some((re) => re.test(line))) return i;
  }
  return -1;
}

/**
 * Checks parsed rows against expected Census places in the county and known seat limits.
 * Finds every Census place that stood in the raw text but got zero rows, plus any body exceeding
 * its seat limit, identifying the unit printed immediately before each missing place.
 */
export function evaluateCountyDirectoryGuards(input: {
  readonly state: string;
  readonly lines: readonly string[];
  readonly rows: readonly DirectoryRow[];
  readonly expectedPlaces: readonly ExpectedCensusPlace[];
  readonly seatLimits?: ReadonlyMap<string, number>;
}): {
  readonly missingPlacesInText: readonly MissingPlaceAlarm[];
  readonly overSeatBodies: readonly OverSeatAlarm[];
} {
  const { state, lines, rows, expectedPlaces, seatLimits } = input;

  // Map each parsed unit's first line occurrence and verify which expected places received rows.
  const rowsByUnitKey = new Map<string, number>();
  for (const row of rows) {
    if (row.holder === null) continue;
    const norm = normalizePlaceKey(row.unit.name);
    const exactKey = `${row.unit.kind ?? ''}|${norm}`;
    rowsByUnitKey.set(exactKey, (rowsByUnitKey.get(exactKey) ?? 0) + 1);
  }

  // Locate heading positions of units that DID get rows so we can report `precedingUnit`.
  const unitHeadingPositions: { readonly lineIndex: number; readonly unitName: string }[] = [];
  for (let i = 0; i < lines.length; i++) {
    const classified = classifyUnitHeading(lines[i] ?? '');
    if (classified?.kind === 'unit') {
      unitHeadingPositions.push({ lineIndex: i, unitName: classified.name });
    }
  }

  const missingPlacesInText: MissingPlaceAlarm[] = [];
  for (const place of expectedPlaces) {
    if (isExcludedCensusUnit(place.name)) continue;
    const norm = normalizePlaceKey(place.name);
    const hasRows = (rowsByUnitKey.get(`${place.kind}|${norm}`) ?? 0) > 0;
    if (hasRows) continue;

    const lineIdx = findPlaceMentionInLines(place.name, place.kind, lines);
    if (lineIdx < 0) continue;

    let precedingUnit: string | null = null;
    for (const pos of unitHeadingPositions) {
      if (pos.lineIndex < lineIdx && normalizePlaceKey(pos.unitName) !== norm) {
        precedingUnit = pos.unitName;
      }
    }
    missingPlacesInText.push({
      place: place.name,
      kind: place.kind,
      precedingUnit,
    });
  }

  // Check over-seat bodies (explicit seat limits + statutory town board limits like WI <= 5).
  const holdersByBody = new Map<
    string,
    {
      readonly unitName: string;
      readonly unitKind: DirectoryUnitKind | null;
      readonly officeTitle: string;
      readonly names: Set<string>;
    }
  >();
  for (const row of rows) {
    if (row.holder === null || row.officeTitle === null) continue;
    const key = `${normalizePlaceKey(row.unit.name)}|${row.unit.kind ?? ''}|${row.officeTitle.toLowerCase()}`;
    const group = holdersByBody.get(key) ?? {
      unitName: row.unit.name,
      unitKind: row.unit.kind,
      officeTitle: row.officeTitle,
      names: new Set<string>(),
    };
    group.names.add(row.holder.full.toLowerCase());
    holdersByBody.set(key, group);
  }

  const overSeatBodies: OverSeatAlarm[] = [];
  for (const group of holdersByBody.values()) {
    const normUnit = normalizePlaceKey(group.unitName);
    const explicitLimit =
      seatLimits?.get(`${normUnit}|${group.officeTitle.toLowerCase()}`) ??
      seatLimits?.get(normUnit);
    // Wis. Stat. 60.21(1): town boards never exceed 5 members.
    const statutoryLimit =
      state === 'WI' &&
      group.unitKind === 'town' &&
      (group.officeTitle === 'Supervisor' || group.officeTitle === 'Town Board Chair')
        ? 5
        : undefined;
    const maxSeats = explicitLimit ?? statutoryLimit;
    if (maxSeats !== undefined && group.names.size > maxSeats) {
      overSeatBodies.push({
        unitName: group.unitName,
        unitKind: group.unitKind,
        officeTitle: group.officeTitle,
        count: group.names.size,
        maxSeats,
      });
    }
  }

  return { missingPlacesInText, overSeatBodies };
}

// --- Core table-driven parser (all shapes) ---

export type ParseCountyDirectoryOptions = {
  readonly entry: CountyLocalDirectoryEntry;
  readonly lines: readonly string[];
  readonly sourceUrl: string;
  readonly readOn: string;
  readonly units?: readonly BJurisdiction[];
  readonly extraPlaceNames?: readonly string[];
  readonly expectedPlaces?: readonly ExpectedCensusPlace[];
  readonly seatLimits?: ReadonlyMap<string, number>;
};

/**
 * Parses lines extracted from a county local directory according to its table profile (`entry`),
 * applying all shared guards (pre-election edition refusal, `MM/YYYY` & CA statutory term-end
 * expiration, place-name refusal, immediate board closing, hired-firm rejection, missing-place
 * alarm, and over-seat board alarm).
 */
export function parseCountyLocalDirectory(
  options: ParseCountyDirectoryOptions,
): CountyDirectoryParseResult {
  const { entry, lines, sourceUrl, readOn, units, extraPlaceNames, expectedPlaces, seatLimits } =
    options;
  const rawText = lines.join('\n');
  const editionDate = entry.edition_date ?? extractEditionDateFromText(rawText);

  const diagnosticsMut = {
    refusedPlaceNames: [] as string[],
    rejectedFirms: [] as string[],
  };

  // Hold future editions whose effective date has not arrived yet (e.g. Warren NY for 2027).
  if (entry.effective_from !== null && entry.effective_from > readOn) {
    return {
      rows: [],
      unreadLines: [],
      diagnostics: {
        editionDate,
        refusedPreElectionEdition: false,
        heldFutureEdition: true,
        expiredTermRows: 0,
        refusedPlaceNames: [],
        rejectedFirms: [],
        missingPlacesInText: [],
        overSeatBodies: [],
        guardFailed: true,
      },
    };
  }

  // Refuse editions strictly older than the configured last election date (`CDM-09`).
  if (
    entry.last_election_date !== null &&
    editionDate !== null &&
    !isDirectoryEditionCurrent(editionDate, entry.last_election_date)
  ) {
    return {
      rows: [],
      unreadLines: [],
      diagnostics: {
        editionDate,
        refusedPreElectionEdition: true,
        heldFutureEdition: false,
        expiredTermRows: 0,
        refusedPlaceNames: [],
        rejectedFirms: [],
        missingPlacesInText: [],
        overSeatBodies: [],
        guardFailed: true,
      },
    };
  }

  const { placeNames, expectedPlaces: censusPlaces } = buildCountyPlaceIndex(
    entry,
    units,
    extraPlaceNames,
    expectedPlaces,
  );

  // Pre-scan all unit headings in the document and add them to the place-name refusal set so no
  // unit/place name printed in the file can ever be read as a person.
  for (const line of lines) {
    const classified = classifyUnitHeading(line, entry.skip_words);
    if (classified?.kind === 'unit') {
      placeNames.add(classified.name.toLowerCase());
      const norm = normalizePlaceKey(classified.name);
      if (norm !== '') placeNames.add(norm);
    }
  }

  const rows: DirectoryRow[] = [];
  const unreadLines: string[] = [];
  let expiredTermRows = 0;

  let currentUnit: { readonly name: string; readonly kind: DirectoryUnitKind } | null = null;
  let currentOffice: {
    readonly officeTitle: string;
    readonly bodyName: string | null;
    readonly seat: string | null;
    readonly role: string | null;
  } | null = null;
  let pendingTermEnd: string | null = null;

  const emitHolder = (
    unit: { readonly name: string; readonly kind: DirectoryUnitKind },
    office: {
      readonly officeTitle: string;
      readonly bodyName: string | null;
      readonly seat: string | null;
      readonly role: string | null;
    },
    rawHolderText: string,
    explicitTermEnd: string | null = null,
    explicitParty: string | null = null,
  ) => {
    const fields = extractHolderLineFields(rawHolderText, {
      state: entry.state,
      unitKind: unit.kind,
      nameOrder: entry.name_order,
    });
    const termEnd = explicitTermEnd ?? fields.termEnd ?? pendingTermEnd;
    const party = explicitParty ?? fields.party;
    if (fields.selection === 'appointed') return;

    if (termEnd !== null && !isTermCurrentForElection(termEnd, entry.last_election_date, readOn)) {
      expiredTermRows += 1;
      return;
    }

    const holder = parseGuardedHolder(fields.nameText, placeNames, diagnosticsMut);
    if (holder === null) {
      if (
        fields.nameText !== '' &&
        !/^(?:vacant|open|none|tbd|n\/a|unfilled)$/iu.test(fields.nameText)
      ) {
        unreadLines.push(`${unit.name} | ${office.officeTitle} | ${fields.nameText}`);
      }
      return;
    }

    const quoteParts = [
      unit.name,
      office.officeTitle,
      office.seat,
      holder.full,
      party,
      termEnd ? `term ends ${termEnd}` : null,
    ].filter((part): part is string => part !== null && part !== '');

    rows.push(
      directoryRow({
        directory: entry.directory,
        unit: {
          state: entry.state,
          name: unit.name,
          kind: unit.kind,
          county: entry.county,
        },
        officeTitle: office.officeTitle,
        bodyName: office.bodyName,
        seat: office.seat,
        holder,
        role: office.role,
        party,
        termEnd: entry.term_date_order === 'none' ? null : termEnd,
        selection: 'elected',
        sourceUrl,
        quote: words(quoteParts.join(' | ')),
        readOn,
        asOf: editionDate,
      }),
    );
  };

  for (let i = 0; i < lines.length; i++) {
    const line = words(lines[i] ?? '');
    if (line === '') continue;

    // Tabular shape (`table` / `voter_report`) with pipe or tab-separated columns.
    if ((entry.shape === 'table' || entry.shape === 'voter_report') && /\t|\|/u.test(line)) {
      const cells = line.split(/\t|\|/u).map((c) => words(c));
      if (cells.length >= 3) {
        const maybeUnit = classifyUnitHeading(cells[0] ?? '', entry.skip_words);
        if (maybeUnit?.kind === 'skipped') {
          currentUnit = null;
          currentOffice = null;
          continue;
        }
        if (maybeUnit?.kind === 'unit') {
          currentUnit = { name: maybeUnit.name, kind: maybeUnit.unitKind };
        }
        const unit = currentUnit;
        if (unit !== null) {
          const officeCell = cells[1] ?? '';
          const holderCell = cells[2] ?? '';
          const termCell = cells[3] ?? '';
          const partyCell = cells[4] ?? '';
          const officeClass = classifyOfficeHeading(officeCell, unit.kind, entry.skip_words);
          if (officeClass?.kind === 'closed') {
            currentOffice = null;
            continue;
          }
          if (officeClass?.kind === 'elected') {
            currentOffice = officeClass;
            const term =
              termCell !== ''
                ? parseCountyTermEnd(termCell, { state: entry.state, unitKind: unit.kind })
                : null;
            const party = normalizeParty(partyCell);
            emitHolder(unit, officeClass, holderCell, term, party);
            continue;
          }
        }
      }
    }

    // Staff-cards shape (`name` line above `title` line).
    if (entry.shape === 'staff_cards' && currentUnit !== null && i + 1 < lines.length) {
      const nextLine = words(lines[i + 1] ?? '');
      const nextOffice = classifyOfficeHeading(nextLine, currentUnit.kind, entry.skip_words);
      if (nextOffice?.kind === 'elected') {
        const unitCheck = classifyUnitHeading(line, entry.skip_words);
        const officeCheck = classifyOfficeHeading(line, currentUnit.kind, entry.skip_words);
        if (unitCheck === null && officeCheck === null) {
          emitHolder(currentUnit, nextOffice, line);
          i += 1;
          continue;
        }
      } else if (nextOffice?.kind === 'closed') {
        currentOffice = null;
        i += 1;
        continue;
      }
    }

    // Check unit heading first.
    const unitHeading = classifyUnitHeading(line, entry.skip_words);
    if (unitHeading !== null) {
      if (unitHeading.kind === 'skipped') {
        currentUnit = null;
        currentOffice = null;
        pendingTermEnd = null;
      } else {
        currentUnit = { name: unitHeading.name, kind: unitHeading.unitKind };
        currentOffice = null;
        pendingTermEnd = null;
      }
      continue;
    }

    if (currentUnit === null) continue;

    // Handle `before_name` term-end lines standing above an office or name.
    if (
      entry.term_date_order === 'before_name' &&
      /^(?:term\s+(?:ends?|exp(?:ires?)?\.?)|next\s+election|expires?)\s*:?\s*(?:\d{1,2}\/\d{1,2}\/20\d{2}|\d{1,2}\/20\d{2}|20\d{2})/iu.test(
        line,
      )
    ) {
      pendingTermEnd = parseCountyTermEnd(line, {
        state: entry.state,
        unitKind: currentUnit.kind,
      });
      continue;
    }

    // Handle standalone term-end line following a holder in `after_name` block layout.
    if (
      entry.term_date_order === 'after_name' &&
      rows.length > 0 &&
      /^(?:term\s+(?:ends?|ending|exp(?:ires?)?\.?)|expires?|exp\.?|term)\s*:?\s*(?:[A-Za-z]+\s+\d{1,2},?\s+20\d{2}|[A-Za-z]+\s+20\d{2}|\d{1,2}\/\d{1,2}\/20\d{2}|\d{1,2}\/20\d{2}|20\d{2}-\d{2}-\d{2}|20\d{2}\s*[-–—]\s*20\d{2}|20\d{2})$/iu.test(
        line,
      )
    ) {
      const term = parseCountyTermEnd(line, {
        state: entry.state,
        unitKind: currentUnit.kind,
      });
      const last = rows.at(-1);
      if (
        term !== null &&
        last !== undefined &&
        last.unit.name === currentUnit.name &&
        last.termEnd === null
      ) {
        if (!isTermCurrentForElection(term, entry.last_election_date, readOn)) {
          rows.pop();
          expiredTermRows += 1;
        } else {
          rows[rows.length - 1] = {
            ...last,
            termEnd: term,
            quote: words(`${last.quote} | term ends ${term}`),
          };
        }
      }
      continue;
    }

    // Inline `Office: Name` or `Office - Name` line (works across `inline`, `block`, `place_blocks`).
    const inlineColon = /^([^:]{2,70}):\s+(.+)$/u.exec(line);
    if (inlineColon?.[1] !== undefined && inlineColon[2] !== undefined) {
      const left = words(inlineColon[1]);
      const right = words(inlineColon[2]);
      const officeClass = classifyOfficeHeading(left, currentUnit.kind, entry.skip_words);
      if (officeClass !== null) {
        if (officeClass.kind === 'closed') {
          // Immediately close the active board section at every appointed/non-elected title heading!
          currentOffice = null;
          pendingTermEnd = null;
          continue;
        }
        // If the right-hand side explicitly marks `(Appointed)`, close the board and drop the row.
        if (/\(\s*(?:appointed|appt\.?)\s*\)|\bappointed\b/iu.test(right)) {
          currentOffice = null;
          pendingTermEnd = null;
          continue;
        }
        currentOffice = officeClass;
        emitHolder(currentUnit, officeClass, right);
        pendingTermEnd = null;
        continue;
      }
    }

    // Inline `Office - Name` (require ` - ` or ` – ` delimiter and an office on the left).
    const inlineDash = /^([A-Za-z][A-Za-z0-9 ./#&'-]{2,60}?)\s+[-–—]\s+(.+)$/u.exec(line);
    if (inlineDash?.[1] !== undefined && inlineDash[2] !== undefined) {
      const left = words(inlineDash[1]);
      const right = words(inlineDash[2]);
      const officeClass = classifyOfficeHeading(left, currentUnit.kind, entry.skip_words);
      if (officeClass !== null) {
        if (officeClass.kind === 'closed') {
          currentOffice = null;
          pendingTermEnd = null;
          continue;
        }
        if (/\(\s*(?:appointed|appt\.?)\s*\)|\bappointed\b/iu.test(right)) {
          currentOffice = null;
          pendingTermEnd = null;
          continue;
        }
        // Only treat right as a holder if right is NOT itself a seat label (like `Board Member - Area 4`).
        const combinedOffice = classifyOfficeHeading(line, currentUnit.kind, entry.skip_words);
        if (
          combinedOffice?.kind === 'elected' &&
          combinedOffice.seat !== null &&
          extractSeatLabel(right) !== null &&
          words(right).toLowerCase() === combinedOffice.seat.toLowerCase()
        ) {
          currentOffice = combinedOffice;
          continue;
        }
        currentOffice = officeClass;
        emitHolder(currentUnit, officeClass, right);
        pendingTermEnd = null;
        continue;
      }
    }

    // Standalone office heading (closes previous board immediately!).
    const standaloneOffice = classifyOfficeHeading(line, currentUnit.kind, entry.skip_words);
    if (standaloneOffice !== null) {
      if (standaloneOffice.kind === 'closed') {
        currentOffice = null;
        pendingTermEnd = null;
      } else {
        currentOffice = standaloneOffice;
      }
      continue;
    }

    // Skip pure contact/mailing lines below a name without closing the office.
    if (
      /^(?:\d{1,5}\s+|p\.?o\.?\s*box|\(\d{3}\)|\d{3}[-.]\d{3}|\S+@\S+|https?:\/\/|www\.|phone|fax|email|tel|address|meets|meeting)/iu.test(
        line,
      )
    ) {
      continue;
    }

    // Holder line inside an active elected office section.
    if (currentOffice !== null) {
      emitHolder(currentUnit, currentOffice, line);
      if (entry.term_date_order === 'before_name') pendingTermEnd = null;
    }
  }

  const { missingPlacesInText, overSeatBodies } = evaluateCountyDirectoryGuards({
    state: entry.state,
    lines,
    rows,
    expectedPlaces: censusPlaces,
    seatLimits,
  });

  const guardFailed = missingPlacesInText.length > 0 || overSeatBodies.length > 0;

  return {
    rows: guardFailed ? [] : rows,
    unreadLines,
    diagnostics: {
      editionDate,
      refusedPreElectionEdition: false,
      heldFutureEdition: false,
      expiredTermRows,
      refusedPlaceNames: diagnosticsMut.refusedPlaceNames,
      rejectedFirms: diagnosticsMut.rejectedFirms,
      missingPlacesInText,
      overSeatBodies,
      guardFailed,
    },
  };
}

// --- Body-by-body edition comparison (`CDR-10`) ---

/** Stable body key for edition-by-edition comparison (`CDR-10`). */
export function countyDirectoryBodyKey(row: DirectoryRow): string {
  return [
    row.unit.state,
    (row.unit.county ?? '').toLowerCase(),
    row.unit.kind ?? '',
    normalizePlaceKey(row.unit.name),
    (row.bodyName ?? row.officeTitle ?? '').toLowerCase(),
  ].join('|');
}

/**
 * Compares previous and current county directory editions body by body so a missing or collapsed
 * single board is retained on its own and flagged rather than hidden behind other boards.
 */
export function compareCountyDirectoryEditions(
  previousRows: readonly DirectoryRow[],
  currentRows: readonly DirectoryRow[],
): BodyEditionComparison<DirectoryRow> {
  return compareDirectoryEditionsByBody(previousRows, currentRows, countyDirectoryBodyKey);
}

// --- HTML & PDF line extraction ---

/** Extracts ordered text lines from HTML while keeping table rows pipe-delimited. */
export function extractHtmlLines(html: string): string[] {
  const $ = load(html);
  $('script, style, noscript, nav, footer, header').remove();
  const lines: string[] = [];

  const pushText = (raw: string) => {
    for (const part of raw.split(/\r?\n/u)) {
      const clean = words(part);
      if (clean !== '') lines.push(clean);
    }
  };

  $('h1, h2, h3, h4, h5, h6, p, li, tr, dt, dd, div').each((_idx, el) => {
    const tag = el.tagName.toLowerCase();
    if (tag === 'tr') {
      const cells = $(el)
        .children('th, td')
        .toArray()
        .map((c) => words($(c).text()))
        .filter((c) => c !== '');
      if (cells.length >= 2) {
        lines.push(cells.join(' | '));
      } else if (cells.length === 1 && cells[0] !== undefined) {
        lines.push(cells[0]);
      }
      return;
    }
    if (
      tag === 'div' &&
      $(el).children('h1, h2, h3, h4, h5, h6, p, li, tr, table, div').length > 0
    ) {
      return;
    }
    if (tag === 'li' && $(el).children('ul, ol, table').length > 0) {
      return;
    }
    pushText($(el).text());
  });

  return lines;
}

/** Extracts text lines from PDF pages, optionally splitting two-column pages left-then-right. */
export function extractPdfTextLines(
  pages: readonly (readonly PdfLine[])[],
  columnSplit = false,
): string[] {
  const lines: string[] = [];
  for (const page of pages) {
    if (!columnSplit) {
      for (const row of page) {
        const text = words(row.map((it) => it.str).join(' '));
        if (text !== '') lines.push(text);
      }
      continue;
    }

    const xs = page.flatMap((row) => row.map((it) => it.x));
    const minX = xs.length > 0 ? Math.min(...xs) : 0;
    const maxX = xs.length > 0 ? Math.max(...xs) : 600;
    const midX = (minX + maxX) / 2;

    const leftLines: string[] = [];
    const rightLines: string[] = [];
    for (const row of page) {
      const left = words(
        row
          .filter((it) => it.x < midX)
          .map((it) => it.str)
          .join(' '),
      );
      const right = words(
        row
          .filter((it) => it.x >= midX)
          .map((it) => it.str)
          .join(' '),
      );
      if (left !== '') leftLines.push(left);
      if (right !== '') rightLines.push(right);
    }
    lines.push(...leftLines, ...rightLines);
  }
  return lines;
}

// --- Networked reader entry point ---

export type ReadCountyDirectoryOptions = {
  readonly units?: readonly BJurisdiction[];
  readonly previousRows?: readonly DirectoryRow[];
  readonly seatLimits?: ReadonlyMap<string, number>;
};

/**
 * Reads one configured county local directory through the fetcher, streaming PDFs transiently so
 * personal contact details are never persisted, running all shared guards, and optionally merging
 * body-by-body against `previousRows`.
 */
export async function readCountyLocalDirectory(
  ctx: RunContext,
  entry: CountyLocalDirectoryEntry,
  options: ReadCountyDirectoryOptions = {},
): Promise<DirectoryRead> {
  const readOn = ctx.now.toISOString().slice(0, 10);
  let targetUrl = entry.edition_link.direct_url;
  let documents = 0;

  if (entry.edition_link.pick === 'newest_year') {
    const landing = await streamTransient(ctx, entry.landing_url, entry.state);
    if (landing.kind !== 'ok') return readFailure(entry.directory, landing);
    documents += 1;
    const discovered = discoverEditionUrl(
      landing.bytes.toString('utf8'),
      landing.finalUrl,
      entry.edition_link,
    );
    if (discovered === null) {
      return { kind: 'not_found', directory: entry.directory, url: entry.landing_url };
    }
    targetUrl = discovered.url;
  }

  const fetched = await streamTransient(ctx, targetUrl, entry.state);
  if (fetched.kind !== 'ok') return readFailure(entry.directory, fetched);
  documents += 1;

  let lines: string[];
  if (entry.format === 'pdf') {
    if (!isPdfBytes(fetched.bytes)) {
      return { kind: 'format', directory: entry.directory, url: fetched.finalUrl };
    }
    const pages = await pdfPageLines(fetched.bytes);
    lines = extractPdfTextLines(pages, entry.column_split);
  } else {
    lines = extractHtmlLines(fetched.bytes.toString('utf8'));
  }

  const parsed = parseCountyLocalDirectory({
    entry,
    lines,
    sourceUrl: fetched.finalUrl,
    readOn,
    units: options.units,
    seatLimits: options.seatLimits,
  });

  if (parsed.diagnostics.guardFailed) {
    return { kind: 'format', directory: entry.directory, url: fetched.finalUrl };
  }

  const finalRows =
    options.previousRows !== undefined && options.previousRows.length > 0
      ? compareCountyDirectoryEditions(options.previousRows, parsed.rows).merged
      : parsed.rows;

  return finalizeDirectoryRead(
    entry.directory,
    fetched.finalUrl,
    finalRows,
    documents,
    parsed.unreadLines,
  );
}
