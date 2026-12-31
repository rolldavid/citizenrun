// Parsers and guards for 2027 Illinois county consolidated-election candidate filing feeds:
// - Kankakee County school board filing PDFs (tracks editions, preserves unknown term lengths,
//   records explicit "No Candidates Filed" districts without fabricating candidates);
// - Peoria County school board filing PDFs (marks explicit "- WITHDRAWN" candidates as `withdrawn`
//   without erasing the race, preserves cross-county school districts such as Fulton/Farmington 265);
// - Pike County Platinum VRMS HTML listings (preserves ordinary vs unexpired rows on the same ward,
//   holds one-seat placeholders and ambiguous aliases, and rejects single-token-only feeds);
// - LaSalle County regular and write-in filing lists (keeps regular and write-in nomination routes
//   strictly separate so an empty regular/independent track never erases an active write-in track);
// - Ogle County rotated-column school filing PDFs (validates rotated x-coordinate alignment and
//   preserves unknown term splits without guessing).
import { looksPersonal } from '@citizenrun/shared';
import type { AllowedFilingRow } from '@citizenrun/shared';
import { load } from 'cheerio';
import { filingKey } from '../../filing-key.ts';
import { nameParts } from '../../name-parts.ts';
import { FilingFormatError } from '../../types.ts';
import type { ParseResult, ParsedFiling } from '../../types.ts';

export const IL_2027_CONSOLIDATED_DATE = '2027-04-06';

export const KANKAKEE_SOURCE_ID = 'il-kankakee-school-2027';
export const KANKAKEE_FILINGS_URL =
  'https://www.kankakeecountyclerk.gov/wp-content/uploads/School-Board-Filings-as-of-5pm-nov-23.pdf';

export const PEORIA_SOURCE_ID = 'il-peoria-school-2027';
export const PEORIA_FILINGS_URL =
  'https://www.peoriaelections.gov/DocumentCenter/View/1498/2027-School-Board-Filings---FINAL-with-Withdraws?bidId=';

export const PIKE_SOURCE_ID = 'il-pike-vrms-2027';
export const PIKE_VRMS_URL = 'https://vr.platinumvrms.com/county/rslrequest/103?t=2';

export const LASALLE_REGULAR_SOURCE_ID = 'il-lasalle-regular-2027';
export const LASALLE_WRITEIN_SOURCE_ID = 'il-lasalle-writein-2027';
export const LASALLE_REGULAR_URL =
  'https://lasallecountyil.gov/DocumentCenter/View/4247/2027-Candidate-Filings';
export const LASALLE_WRITEIN_URL =
  'https://lasallecountyil.gov/DocumentCenter/View/5344/Write-in-list-for-April-6-2027';

export const OGLE_SOURCE_ID = 'il-ogle-school-2027';
export const OGLE_FILINGS_URL =
  'https://www.oglecountyil.gov/document_center/County%20Clerk/Elections/2027/Website%2012-10-2026.pdf?t=202612101716560';

function clean(raw: string): string {
  return raw.replace(/\s+/gu, ' ').trim();
}

function parseSlashDate(raw: string): string | null {
  const m = /^(\d{1,2})[/-](\d{1,2})[/-](\d{2}|\d{4})$/u.exec(clean(raw));
  if (m === null) return null;
  const month = Number(m[1]);
  const day = Number(m[2]);
  const yearRaw = Number(m[3]);
  const year = yearRaw < 100 ? 2000 + yearRaw : yearRaw;
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  return `${String(year)}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

const MONTHS: Readonly<Record<string, string>> = {
  jan: '01',
  feb: '02',
  mar: '03',
  apr: '04',
  may: '05',
  jun: '06',
  jul: '07',
  aug: '08',
  sep: '09',
  oct: '10',
  nov: '11',
  dec: '12',
};

function parseDayMonthShort(raw: string, year: number): string | null {
  const m = /^(\d{1,2})-([A-Za-z]{3})(?:-(\d{4}))?$/u.exec(clean(raw));
  if (m === null) return null;
  const day = Number(m[1]);
  const month = MONTHS[(m[2] ?? '').toLowerCase()];
  const parsedYear = m[3] !== undefined ? Number(m[3]) : year;
  if (month === undefined || day < 1 || day > 31) return null;
  return `${String(parsedYear)}-${month}-${String(day).padStart(2, '0')}`;
}

function parseFiledMonthDayYear(raw: string): string | null {
  const m = /^Filed:\s*([A-Za-z]{3})\s+(\d{1,2}),\s*(\d{4})$/iu.exec(clean(raw));
  if (m === null) return null;
  const month = MONTHS[(m[1] ?? '').toLowerCase()];
  const day = Number(m[2]);
  const year = Number(m[3]);
  if (month === undefined || day < 1 || day > 31) return null;
  return `${String(year)}-${month}-${String(day).padStart(2, '0')}`;
}

function isValidCandidateName(raw: string): boolean {
  const name = clean(raw);
  if (name === '' || looksPersonal(name)) return false;
  if (/\d|@|:|\/|www\./iu.test(name)) return false;
  if (/\b(?:no\s+candidates?\s+filed|vacant|none|withdrawn|district|school|board)\b/iu.test(name)) {
    return false;
  }
  return name.split(' ').length >= 2;
}

// ---------------------------------------------------------------------------------------------
// 1. Kankakee County school board filing parser.

export type KankakeeFilingRowInput = {
  readonly district: string;
  readonly candidate: string;
  readonly filedOn?: string | null;
};

export type KankakeeParseOutput = ParseResult & {
  readonly noCandidateDistricts: readonly string[];
  readonly termPrintedByKey: ReadonlyMap<string, number | null>;
};

/**
 * Parses Kankakee County school board filing rows (supporting split-line candidate names,
 * preserving null when term length is not printed, and recording explicit "No Candidates Filed"
 * districts such as St. George 258 without fabricating candidates).
 */
export function parseKankakeeSchoolFilings(
  rowsInput: readonly KankakeeFilingRowInput[],
  options?: {
    readonly officeSlugByDistrictNumber?: ReadonlyMap<string, string>;
    readonly sourceUrl?: string;
  },
): KankakeeParseOutput {
  const sourceUrl = options?.sourceUrl ?? KANKAKEE_FILINGS_URL;
  const rows: ParsedFiling[] = [];
  const noCandidateDistricts: string[] = [];
  const termPrintedByKey = new Map<string, number | null>();
  const seen = new Set<string>();
  let errors = 0;

  let currentDistrict = '';
  let currentDistrictNum: string | null = null;
  let pendingNameFrag = '';

  for (const item of rowsInput) {
    const dist = clean(item.district);
    if (dist !== '') {
      const numMatch = /#(\d+)/u.exec(dist);
      if (numMatch?.[1] !== undefined) {
        currentDistrict = dist;
        currentDistrictNum = numMatch[1];
      } else {
        currentDistrict = dist;
      }
    }

    const candRaw = clean(item.candidate);
    const dateRaw = clean(item.filedOn ?? '');

    if (/^no\s+candidates?\s+filed$/iu.test(candRaw)) {
      if (currentDistrict !== '' && !noCandidateDistricts.includes(currentDistrict)) {
        noCandidateDistricts.push(currentDistrict);
      }
      pendingNameFrag = '';
      continue;
    }

    if (dateRaw === '') {
      if (candRaw !== '') {
        pendingNameFrag =
          pendingNameFrag === ''
            ? candRaw
            : `${pendingNameFrag}${pendingNameFrag.endsWith('-') ? '' : ' '}${candRaw}`;
      }
      continue;
    }

    const combinedName =
      pendingNameFrag === ''
        ? candRaw
        : `${pendingNameFrag}${pendingNameFrag.endsWith('-') ? '' : ' '}${candRaw}`;
    pendingNameFrag = '';

    const termMatch = /\((\d+)\s*(?:yr|year)\s+term\)/iu.exec(combinedName);
    const termYears = termMatch?.[1] !== undefined ? Number(termMatch[1]) : null;
    const candidateName = clean(combinedName.replace(/\s*\(\d+\s*(?:yr|year)\s+term\)/giu, ''));
    const filedOn = parseSlashDate(dateRaw);

    if (currentDistrict === '' || !isValidCandidateName(candidateName)) {
      errors += 1;
      continue;
    }

    const row: AllowedFilingRow = {
      name: candidateName,
      ...nameParts(candidateName, 'first_last'),
      office_text: `${currentDistrict} Board of Education`,
      district_text: currentDistrictNum !== null ? `District ${currentDistrictNum}` : null,
      jurisdiction_text: currentDistrict,
      party: null,
      filed_on: filedOn,
      status: 'filed',
      election_date: IL_2027_CONSOLIDATED_DATE,
      source_url: sourceUrl,
    };

    const key = filingKey({
      state: 'IL',
      source: KANKAKEE_SOURCE_ID,
      electionDate: row.election_date,
      officeText: row.office_text,
      rawName: row.name,
    });
    if (seen.has(key)) continue;
    seen.add(key);

    termPrintedByKey.set(key, termYears);
    const officeHint =
      currentDistrictNum !== null
        ? (options?.officeSlugByDistrictNumber?.get(currentDistrictNum) ?? null)
        : null;

    rows.push({
      row,
      electionKind: 'general',
      officeHint,
      facts: [],
    });
  }

  return {
    rows,
    errors,
    partyLabels: [],
    statusLabels: ['filed'],
    noCandidateDistricts,
    termPrintedByKey,
  };
}

// ---------------------------------------------------------------------------------------------
// 2. Peoria County school board filing parser (withdrawn & cross-county school district guards).

export type PeoriaDistrictMapping = {
  readonly officeSlug: string;
  /** County GEOID that owns the district in the base inventory (e.g. Fulton `17057` for Farmington 265). */
  readonly ownerCountyGeoid: string;
};

export type PeoriaSchoolFilingInput = {
  readonly districtHeading: string;
  readonly districtNumber: string;
  readonly termLabel: string;
  readonly candidateName: string;
  readonly filedOn: string;
  readonly geographyNote?: string | null;
};

export type PeoriaParseOutput = ParseResult & {
  readonly withdrawnCount: number;
  readonly crossCountyDistricts: readonly {
    readonly districtNumber: string;
    readonly officeSlug: string;
    readonly ownerCountyGeoid: string;
  }[];
};

const PEORIA_WITHDRAWN_SUFFIX_RE = /\s*[-–—]\s*WITHDRAWN$/iu;

/**
 * Known cross-county school districts appearing on Peoria County's filing list whose home office
 * lives under an adjacent county in the statewide inventory (such as Farmington Central District
 * 265 under Fulton County `17057`).
 */
export const PEORIA_CROSS_COUNTY_SCHOOL_DISTRICTS: Readonly<Record<string, PeoriaDistrictMapping>> =
  Object.freeze({
    '265': {
      officeSlug: 'il-farmington-central-community-unit-school-district-265-board-of-education',
      ownerCountyGeoid: '17057',
    },
  });

/**
 * Parses Peoria County school board filing entries:
 * - Marks explicit `- WITHDRAWN` candidates with `status: 'withdrawn'` WITHOUT erasing the race
 *   or dropping other candidates in the same contest;
 * - Preserves full vs unexpired term splits (e.g., Brimfield) and Central/5-year geography (Dist 150);
 * - Resolves cross-county school districts by district number across county lines (e.g., Farmington
 *   Central District 265 mapped to Fulton County `17057`).
 */
export function parsePeoriaSchoolFilings(
  entries: readonly PeoriaSchoolFilingInput[],
  options?: {
    readonly districtMappings?: ReadonlyMap<string, PeoriaDistrictMapping>;
    readonly sourceUrl?: string;
    readonly filingYear?: number;
  },
): PeoriaParseOutput {
  const sourceUrl = options?.sourceUrl ?? PEORIA_FILINGS_URL;
  const filingYear = options?.filingYear ?? 2026;
  const rows: ParsedFiling[] = [];
  const seen = new Set<string>();
  const statusLabels = new Set<string>();
  const crossCountySeen = new Map<
    string,
    {
      readonly districtNumber: string;
      readonly officeSlug: string;
      readonly ownerCountyGeoid: string;
    }
  >();
  let errors = 0;
  let withdrawnCount = 0;

  for (const entry of entries) {
    const rawName = clean(entry.candidateName);
    const isWithdrawn = PEORIA_WITHDRAWN_SUFFIX_RE.test(rawName);
    const candidateName = clean(rawName.replace(PEORIA_WITHDRAWN_SUFFIX_RE, ''));
    if (!isValidCandidateName(candidateName)) {
      errors += 1;
      continue;
    }

    const districtNum = clean(entry.districtNumber).replace(/^#/u, '');
    const termLabel = clean(entry.termLabel);
    const isUnexpired = /\bunexpired\b/iu.test(termLabel);
    const geoNote = clean(entry.geographyNote ?? '');
    const officeText = [clean(entry.districtHeading), geoNote, termLabel]
      .filter(Boolean)
      .join(' — ');

    const mapping =
      options?.districtMappings?.get(districtNum) ??
      PEORIA_CROSS_COUNTY_SCHOOL_DISTRICTS[districtNum] ??
      null;

    if (mapping !== null && mapping.ownerCountyGeoid !== '17143') {
      crossCountySeen.set(districtNum, {
        districtNumber: districtNum,
        officeSlug: mapping.officeSlug,
        ownerCountyGeoid: mapping.ownerCountyGeoid,
      });
    }

    const filedOn = parseSlashDate(entry.filedOn) ?? parseDayMonthShort(entry.filedOn, filingYear);
    const status = isWithdrawn ? 'withdrawn' : 'filed';
    if (isWithdrawn) withdrawnCount += 1;
    statusLabels.add(status);

    const row: AllowedFilingRow = {
      name: candidateName,
      ...nameParts(candidateName, 'first_last'),
      office_text: officeText,
      district_text: [districtNum !== '' ? `District ${districtNum}` : '', geoNote, termLabel]
        .filter(Boolean)
        .join(' | '),
      jurisdiction_text: clean(entry.districtHeading),
      party: null,
      filed_on: filedOn,
      status,
      election_date: IL_2027_CONSOLIDATED_DATE,
      source_url: sourceUrl,
    };

    const key = filingKey({
      state: 'IL',
      source: PEORIA_SOURCE_ID,
      electionDate: row.election_date,
      officeText: row.office_text,
      rawName: row.name,
    });
    if (seen.has(key)) continue;
    seen.add(key);

    rows.push({
      row,
      electionKind: isUnexpired ? 'special' : 'general',
      officeHint: mapping?.officeSlug ?? null,
      facts: [],
    });
  }

  return {
    rows,
    errors,
    partyLabels: [],
    statusLabels: [...statusLabels].sort(),
    withdrawnCount,
    crossCountyDistricts: [...crossCountySeen.values()],
  };
}

// ---------------------------------------------------------------------------------------------
// 3. Pike County Platinum VRMS HTML parser (plus DeKalb single-token guard).

export type PlatinumVrmsHeldReason =
  | 'single_token_name'
  | 'placeholder_office'
  | 'ambiguous_jurisdiction'
  | 'ward_absent'
  | 'competing_ward_cycle';

export type PlatinumVrmsHeldRow = {
  readonly rawName: string;
  readonly officeTitle: string;
  readonly area: string;
  readonly filedOn: string | null;
  readonly reason: PlatinumVrmsHeldReason;
};

export type PlatinumVrmsParseOutput = ParseResult & {
  readonly held: readonly PlatinumVrmsHeldRow[];
};

/**
 * Parses Platinum VRMS HTML candidate tables (used by Pike County `rslrequest/103?t=2`).
 * - Verifies county & April 6, 2027 Consolidated Election headers;
 * - Preserves separate ordinary vs unexpired rows for the same ward (e.g., Griggsville Ward 2);
 * - Refuses single-token-only candidate labels (such as DeKalb's surname-only feed), holding them
 *   so first names are never fabricated;
 * - Holds one-seat placeholder offices (such as Water District 1) and ambiguous jurisdiction aliases.
 */
export function parsePikePlatinumVrmsHtml(
  html: string,
  options?: {
    readonly expectedCountyHeading?: string;
    readonly sourceUrl?: string;
    readonly officeSlugFor?: (
      title: string,
      area: string,
    ) => {
      readonly slug: string | null;
      readonly holdReason?: PlatinumVrmsHeldReason;
    };
  },
): PlatinumVrmsParseOutput {
  const expectedCounty = options?.expectedCountyHeading ?? 'PIKE COUNTY, IL';
  const sourceUrl = options?.sourceUrl ?? PIKE_VRMS_URL;
  const $ = load(html);
  const fullText = clean($.text());

  if (!fullText.toUpperCase().includes(expectedCounty.toUpperCase())) {
    throw new FilingFormatError(`Platinum VRMS HTML does not name ${expectedCounty}`);
  }
  if (!/APRIL\s+6,\s*2027\s+CONSOLIDATED\s+ELECTION/iu.test(fullText)) {
    throw new FilingFormatError(
      'Platinum VRMS HTML does not name April 6, 2027 Consolidated Election',
    );
  }

  const rows: ParsedFiling[] = [];
  const held: PlatinumVrmsHeldRow[] = [];
  const seen = new Set<string>();
  const statusLabels = new Set<string>();
  let errors = 0;

  $('tr').each((_, tr) => {
    const tds = $(tr).find('td');
    if (tds.length < 4) return;

    const firstSpans = $(tds[0])
      .find('span')
      .map((__, sp) => clean($(sp).text()))
      .get()
      .filter(Boolean);
    const secondSpans = $(tds[1])
      .find('span')
      .map((__, sp) => clean($(sp).text()))
      .get()
      .filter(Boolean);
    const rawStatus = clean($(tds[3]).text());

    const rawName = firstSpans[0] ?? '';
    const filedRaw = firstSpans[1] ?? '';
    const title = secondSpans[0] ?? '';
    const area = secondSpans[1] ?? '';
    if (rawName === '' || title === '') return;

    const filedOn = filedRaw !== '' ? parseFiledMonthDayYear(filedRaw) : null;

    // Single-token guard (e.g., DeKalb's surname-only VRMS feed): withhold rather than guess.
    if (rawName.split(' ').length < 2) {
      held.push({
        rawName,
        officeTitle: title,
        area,
        filedOn,
        reason: 'single_token_name',
      });
      return;
    }

    if (!isValidCandidateName(rawName)) {
      errors += 1;
      return;
    }

    // Built-in placeholder guard for Water District 1 and explicit caller-supplied hold rules.
    const resolved = options?.officeSlugFor?.(title, area);
    const builtInHold: PlatinumVrmsHeldReason | undefined = /water\s+district\s+#?1\b/iu.test(
      `${title} ${area}`,
    )
      ? 'placeholder_office'
      : undefined;
    const holdReason = resolved?.holdReason ?? builtInHold;
    if (holdReason !== undefined) {
      held.push({
        rawName,
        officeTitle: title,
        area,
        filedOn,
        reason: holdReason,
      });
      return;
    }

    const isUnexpired = /\bunexpired\b/iu.test(title);
    const isWithdrawn = /^withdrawn$/iu.test(rawStatus);
    const status = isWithdrawn ? 'withdrawn' : 'filed';
    statusLabels.add(rawStatus || 'Active');

    const officeText = area !== '' ? `${title} | ${area}` : title;
    const row: AllowedFilingRow = {
      name: rawName,
      ...nameParts(rawName, 'first_last'),
      office_text: officeText,
      district_text: area || null,
      jurisdiction_text: area || null,
      party: null,
      filed_on: filedOn,
      status,
      election_date: IL_2027_CONSOLIDATED_DATE,
      source_url: sourceUrl,
    };

    const key = filingKey({
      state: 'IL',
      source: PIKE_SOURCE_ID,
      electionDate: row.election_date,
      officeText: row.office_text,
      rawName: row.name,
    });
    if (seen.has(key)) return;
    seen.add(key);

    rows.push({
      row,
      electionKind: isUnexpired ? 'special' : 'general',
      officeHint: resolved?.slug ?? null,
      facts: [],
    });
  });

  return {
    rows,
    errors,
    partyLabels: [],
    statusLabels: [...statusLabels].sort(),
    withheld: held.length,
    held,
  };
}

// ---------------------------------------------------------------------------------------------
// 4. LaSalle County separate regular & write-in filing tracks.

export type LaSalleTrackKind = 'regular' | 'write_in';

export type LaSalleContestEntry = {
  readonly officeScope: string;
  readonly officeSlug: string | null;
  readonly termLabel?: string | null;
  readonly candidateName: string; // may be "NO CANDIDATE FILED" on regular list
  readonly filedOn?: string | null;
};

export type LaSalleTrackRecord = {
  readonly officeScope: string;
  readonly officeSlug: string | null;
  readonly track: LaSalleTrackKind;
  readonly filing: ParsedFiling | null;
  readonly explicitNoCandidate: boolean;
};

export type LaSalleMergedContestTracks = {
  readonly officeScope: string;
  readonly officeSlug: string | null;
  readonly regularFilings: readonly ParsedFiling[];
  readonly regularExplicitNoCandidate: boolean;
  readonly writeInFilings: readonly ParsedFiling[];
  readonly hasActiveWriteInRoute: boolean;
};

const NO_CANDIDATE_RE = /^no\s+candidate(?:\s+filed)?$/iu;

/** Parses LaSalle County regular or write-in candidate rows, keeping track identity explicit. */
export function parseLaSalleFilingTrack(
  entries: readonly LaSalleContestEntry[],
  track: LaSalleTrackKind,
  sourceUrl?: string,
): {
  readonly rows: readonly ParsedFiling[];
  readonly records: readonly LaSalleTrackRecord[];
  readonly explicitNoCandidateScopes: readonly string[];
  readonly errors: number;
} {
  const url = sourceUrl ?? (track === 'write_in' ? LASALLE_WRITEIN_URL : LASALLE_REGULAR_URL);
  const sourceId = track === 'write_in' ? LASALLE_WRITEIN_SOURCE_ID : LASALLE_REGULAR_SOURCE_ID;
  const rows: ParsedFiling[] = [];
  const records: LaSalleTrackRecord[] = [];
  const explicitNoCandidateScopes: string[] = [];
  const seen = new Set<string>();
  let errors = 0;

  for (const entry of entries) {
    const scope = clean(entry.officeScope);
    const term = clean(entry.termLabel ?? '');
    const rawName = clean(entry.candidateName);
    if (scope === '') continue;

    if (NO_CANDIDATE_RE.test(rawName)) {
      if (!explicitNoCandidateScopes.includes(scope)) {
        explicitNoCandidateScopes.push(scope);
      }
      records.push({
        officeScope: scope,
        officeSlug: entry.officeSlug,
        track,
        filing: null,
        explicitNoCandidate: true,
      });
      continue;
    }

    if (!isValidCandidateName(rawName)) {
      errors += 1;
      continue;
    }

    const isUnexpired = /\bunexpired\b/iu.test(`${scope} ${term}`);
    const officeText = [scope, term, track === 'write_in' ? '(Write-In)' : '']
      .filter(Boolean)
      .join(' ');
    const filedOn = entry.filedOn ? parseSlashDate(entry.filedOn) : null;

    const row: AllowedFilingRow = {
      name: rawName,
      ...nameParts(rawName, 'first_last'),
      office_text: officeText,
      district_text: term || null,
      jurisdiction_text: scope,
      party: null,
      filed_on: filedOn,
      status: 'filed',
      election_date: IL_2027_CONSOLIDATED_DATE,
      source_url: url,
    };

    const key = filingKey({
      state: 'IL',
      source: sourceId,
      electionDate: row.election_date,
      officeText: row.office_text,
      rawName: row.name,
    });
    if (seen.has(key)) continue;
    seen.add(key);

    const parsed: ParsedFiling = {
      row,
      electionKind: isUnexpired ? 'special' : 'general',
      officeHint: entry.officeSlug,
      facts: [],
    };
    rows.push(parsed);
    records.push({
      officeScope: scope,
      officeSlug: entry.officeSlug,
      track,
      filing: parsed,
      explicitNoCandidate: false,
    });
  }

  return { rows, records, explicitNoCandidateScopes, errors };
}

/**
 * Combines LaSalle regular and write-in filing tracks per office scope without letting an empty
 * regular/independent route (`NO CANDIDATE FILED`) erase or suppress active write-in declarations
 * (the Somonauk 5-position pattern).
 */
export function mergeLaSalleFilingTracks(
  regularRecords: readonly LaSalleTrackRecord[],
  writeInRecords: readonly LaSalleTrackRecord[],
): readonly LaSalleMergedContestTracks[] {
  const byScope = new Map<
    string,
    {
      officeScope: string;
      officeSlug: string | null;
      regularFilings: ParsedFiling[];
      regularExplicitNoCandidate: boolean;
      writeInFilings: ParsedFiling[];
    }
  >();

  const ensure = (scope: string, slug: string | null) => {
    const key = scope.toLowerCase();
    let bucket = byScope.get(key);
    if (bucket === undefined) {
      bucket = {
        officeScope: scope,
        officeSlug: slug,
        regularFilings: [],
        regularExplicitNoCandidate: false,
        writeInFilings: [],
      };
      byScope.set(key, bucket);
    } else if (bucket.officeSlug === null && slug !== null) {
      bucket.officeSlug = slug;
    }
    return bucket;
  };

  for (const rec of regularRecords) {
    const bucket = ensure(rec.officeScope, rec.officeSlug);
    if (rec.explicitNoCandidate) bucket.regularExplicitNoCandidate = true;
    if (rec.filing !== null) bucket.regularFilings.push(rec.filing);
  }
  for (const rec of writeInRecords) {
    const bucket = ensure(rec.officeScope, rec.officeSlug);
    if (rec.filing !== null) bucket.writeInFilings.push(rec.filing);
  }

  return [...byScope.values()].map((bucket) => ({
    officeScope: bucket.officeScope,
    officeSlug: bucket.officeSlug,
    regularFilings: bucket.regularFilings,
    regularExplicitNoCandidate: bucket.regularExplicitNoCandidate,
    writeInFilings: bucket.writeInFilings,
    hasActiveWriteInRoute: bucket.writeInFilings.length > 0,
  }));
}

// ---------------------------------------------------------------------------------------------
// 5. Ogle County rotated-column extraction guard.

export type OgleRotatedPage = {
  readonly page: number;
  /** Row 1 cells keyed by horizontal x-coordinate (expected to contain "Board Member"). */
  readonly memberHeadersByX: Readonly<Record<number, string>>;
  /** Row 3 cells keyed by horizontal x-coordinate (school district title with `#N`). */
  readonly districtsByX: Readonly<Record<number, string>>;
  /** Final row cells keyed by horizontal x-coordinate (candidate full names). */
  readonly namesByX: Readonly<Record<number, string>>;
};

export type OgleParseOutput = ParseResult & {
  readonly termSplitUnknownDistricts: readonly string[];
};

/**
 * Extracts school board candidate filings from Ogle County's rotated-column PDF grid by joining
 * the three vertical bands on their exact horizontal x-coordinate (`memberHeadersByX`,
 * `districtsByX`, `namesByX`). Throws `FilingFormatError` if the rotated grid shifts or omits a
 * matching `Board Member` header or name cell, and leaves unprinted term splits unknown (for
 * example Creston 161) rather than guessing full vs unexpired groups.
 */
export function parseOgleRotatedSchoolFilings(
  pages: readonly OgleRotatedPage[],
  options?: {
    readonly officeSlugByDistrictNumber?: ReadonlyMap<string, string>;
    readonly sourceUrl?: string;
    readonly editionDate?: string;
  },
): OgleParseOutput {
  if (pages.length === 0) {
    throw new FilingFormatError('Ogle rotated school filing grid has no pages');
  }

  const sourceUrl = options?.sourceUrl ?? OGLE_FILINGS_URL;
  const rows: ParsedFiling[] = [];
  const termSplitUnknown = new Set<string>();
  const seen = new Set<string>();
  let errors = 0;

  for (const page of pages) {
    const xCoords = Object.keys(page.districtsByX)
      .map(Number)
      .filter((x) => Number.isFinite(x))
      .sort((a, b) => a - b);

    if (xCoords.length === 0) {
      throw new FilingFormatError(
        `Ogle rotated grid page ${String(page.page)} has no district coordinates`,
      );
    }

    for (const x of xCoords) {
      const district = clean(page.districtsByX[x] ?? '');
      const header = clean(page.memberHeadersByX[x] ?? page.memberHeadersByX[x + 1] ?? '');
      const rawName = clean(page.namesByX[x] ?? '');

      if (header !== 'Board Member' || rawName === '') {
        throw new FilingFormatError(
          `Ogle rotated grid alignment broken on page ${String(page.page)} x=${String(x)}`,
        );
      }

      if (!isValidCandidateName(rawName)) {
        errors += 1;
        continue;
      }

      const numMatch = /#(\d+)/u.exec(district);
      const districtNum = numMatch?.[1] ?? null;
      const officeHint =
        districtNum !== null
          ? (options?.officeSlugByDistrictNumber?.get(districtNum) ?? null)
          : null;

      // Rotated Ogle school sheets omit full vs unexpired term splits; keep unknown explicitly.
      if (!/\b(?:full|unexpired|\d+[- ]?(?:yr|year))\b/iu.test(district)) {
        termSplitUnknown.add(district);
      }

      const row: AllowedFilingRow = {
        name: rawName,
        ...nameParts(rawName, 'first_last'),
        office_text: `School Board Member, ${district}`,
        district_text: districtNum !== null ? `District ${districtNum}` : district,
        jurisdiction_text: district,
        party: null,
        filed_on: null,
        status: 'filed',
        election_date: IL_2027_CONSOLIDATED_DATE,
        source_url: sourceUrl,
      };

      const key = filingKey({
        state: 'IL',
        source: OGLE_SOURCE_ID,
        electionDate: row.election_date,
        officeText: row.office_text,
        rawName: row.name,
      });
      if (seen.has(key)) continue;
      seen.add(key);

      rows.push({
        row,
        electionKind: 'general',
        officeHint,
        facts: [],
      });
    }
  }

  return {
    rows,
    errors,
    partyLabels: [],
    statusLabels: ['filed'],
    termSplitUnknownDistricts: [...termSplitUnknown].sort(),
  };
}
