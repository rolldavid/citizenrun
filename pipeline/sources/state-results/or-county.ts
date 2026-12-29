// Oregon county odd-year May special-district and school board election results reader
// (`or-county-results`).
//
// Reads certified May 2023 (2023-05-16) and May 2025 (2025-05-20) county election result PDFs
// across verified Oregon county clerk hosts under ORS 255.335(1). Regular 4-year special-district
// and school board terms begin July 1 following the May election and end June 30 four years later
// (ORS 255.335(4), ORS 332.138, ORS 478.210). Each county export is tagged `countyScoped: true`
// with its 5-digit county FIPS prefix so cross-county district guards enforce county boundaries
// and aggregate multi-county districts before declaring winners.
//
// Explicitly excludes:
// - Mount Angel Rural Fire Protection District (dissolves December 31, 2026; merged district opens
//   January 1, 2027).
// - Columbia Rural Fire Protection District in Wasco County (dissolved by Wasco County voters on
//   May 16, 2023).
import { addDays } from '@citizenrun/rules';
import { normaliseOfficeText } from '../../filings/filing-key.ts';
import type { ContestOffice, ParseContext } from '../../filings/types.ts';
import { ForbiddenHostError } from '../../lib/fetch/errors.ts';
import type { RunContext } from '../../lib/runner.ts';
import { foldUnitName } from '../../stages/contests/resolve.ts';
import type { UnitIndexEntry } from '../../stages/contests/resolve.ts';
import type { TermStartRule } from '../../templates/schema.ts';
import { termEndFor, termStartDate } from '../../templates/term-start.ts';
import { siteCountyFips } from './contest.ts';
import type {
  InventoryResolveContext,
  ResolvedResultContest,
  ResultContestSource,
} from './contest.ts';
import {
  evaluateCanvassCertification,
  extractCanvassPdfLines,
  parseCountyCanvassLines,
} from './county-canvass-pdf.ts';
import type {
  CanvassCertificationCheck,
  CanvassContestRecord,
  WithheldCanvassContest,
} from './county-canvass-pdf.ts';
import { cleanCanvassContestTitle, cleanCell, sortTallies } from './read.ts';
import { downloadExport } from './store.ts';
import { ResultsFetchError, ResultsFormatError } from './types.ts';
import type { ContestTally, StateResultsSource, StoredExport } from './types.ts';

export const OR_COUNTY_RESULTS_SOURCE_ID = 'or-county-results' as const;
export const SOURCE_IDS = [OR_COUNTY_RESULTS_SOURCE_ID] as const;

/** Regular odd-year May district election dates covered by Oregon county clerk archives (ORS 255.335). */
export const OR_DISTRICT_ELECTION_DATES = ['2023-05-16', '2025-05-20'] as const;
export type OrDistrictElectionDate = (typeof OR_DISTRICT_ELECTION_DATES)[number];

/** Statutory July 1 term start for Oregon regular district and school board elections (ORS 255.335(4)). */
export const OR_DISTRICT_TERM_START: TermStartRule = {
  month: 7,
  day: 1,
  nth_weekday: null,
  year_offset: 0,
};

/** Computes the statutory term start, final active day, and successor start for an Oregon May district term. */
export function orDistrictTermBounds(
  electionDate: string,
  termYears = 4,
): {
  readonly startsOn: string;
  readonly endsOn: string;
  readonly successorStartsOn: string;
} {
  const year = Number(electionDate.slice(0, 4));
  const startsOn = termStartDate(OR_DISTRICT_TERM_START, year, { electionDate });
  const successorStartsOn = termEndFor(OR_DISTRICT_TERM_START, year + termYears, { electionDate });
  return {
    startsOn,
    endsOn: addDays(successorStartsOn, -1),
    successorStartsOn,
  };
}

export type OrCountyFileForm = 'pdf_text' | 'pdf_weak_text' | 'pdf_scan' | 'pdf_shifted';

export type OrCountyResultFile = {
  readonly county: string;
  readonly countyFips: string;
  readonly countySlug: string;
  readonly date: OrDistrictElectionDate;
  readonly url: string;
  readonly form: OrCountyFileForm;
  /** When true, withhold any contest lacking a verifiable printed vote total line. */
  readonly requirePrintedTotal?: boolean;
};

/**
 * Verified certified Oregon county May 2023 and May 2025 special-district and school board result
 * archives. Wasco County May 2023 uses only the county's official certified archive PDF (never
 * unofficial election-night news copies).
 */
export const OR_COUNTY_RESULT_FILES: readonly OrCountyResultFile[] = Object.freeze([
  // Baker County (41001)
  {
    county: 'Baker',
    countyFips: '41001',
    countySlug: 'baker',
    date: '2023-05-16',
    url: 'https://www1.bakercounty.org/election-docs.nsf/937C3FCE5D79F7DD882589C8005B1755/$FILE/20230608084046451.pdf',
    form: 'pdf_scan',
  },
  {
    county: 'Baker',
    countyFips: '41001',
    countySlug: 'baker',
    date: '2025-05-20',
    url: 'https://www1.bakercounty.org/election-docs.nsf/D81CEA91040A8F2B88258CA7006A1A4D/$FILE/May%202025%20Abstracts.pdf',
    form: 'pdf_scan',
  },
  // Benton County (41003)
  {
    county: 'Benton',
    countyFips: '41003',
    countySlug: 'benton',
    date: '2023-05-16',
    url: 'https://re.bentoncountyor.gov/wp-content/uploads/2023/12/2023May16-Cumulative-Results.pdf',
    form: 'pdf_text',
  },
  {
    county: 'Benton',
    countyFips: '41003',
    countySlug: 'benton',
    date: '2025-05-20',
    url: 'https://re.bentoncountyor.gov/wp-content/uploads/2025/06/2025May20-Cumulative-Results.pdf',
    form: 'pdf_text',
  },
  // Clackamas County (41005)
  {
    county: 'Clackamas',
    countyFips: '41005',
    countySlug: 'clackamas',
    date: '2023-05-16',
    url: 'https://dochub.clackamas.us/documents/drupal/dc5ddd72-dab9-48a3-8ba4-3e62baf84f11',
    form: 'pdf_text',
  },
  {
    county: 'Clackamas',
    countyFips: '41005',
    countySlug: 'clackamas',
    date: '2025-05-20',
    url: 'https://docs.clackamas.us/documents/drupal/66c30180-a359-4b88-9330-1cfa4b5b5c35',
    form: 'pdf_text',
  },
  // Columbia County (41009)
  {
    county: 'Columbia',
    countyFips: '41009',
    countySlug: 'columbia',
    date: '2023-05-16',
    url: 'https://www.columbiacountyor.gov/media/Election/Abstracts/2023-05-16_FINAL_Certified-Summary_Precinct-Abstract.pdf',
    form: 'pdf_text',
  },
  {
    county: 'Columbia',
    countyFips: '41009',
    countySlug: 'columbia',
    date: '2025-05-20',
    url: 'https://www.columbiacountyor.gov/media/Election/Abstracts/2025-05-20_SUMMARY-PRECINCT_certified.pdf',
    form: 'pdf_text',
  },
  // Coos County (41011)
  {
    county: 'Coos',
    countyFips: '41011',
    countySlug: 'coos',
    date: '2023-05-16',
    url: 'https://cooscounty-or.specialdistrict.org/files/cdef3d754/May+16%2C+2023+certified_-_final_official_totals_report.pdf',
    form: 'pdf_text',
  },
  {
    county: 'Coos',
    countyFips: '41011',
    countySlug: 'coos',
    date: '2025-05-20',
    url: 'https://co.coos.or.us/may-20-2025-special-district-election',
    form: 'pdf_shifted',
    requirePrintedTotal: true,
  },
  // Gilliam County (41021)
  {
    county: 'Gilliam',
    countyFips: '41021',
    countySlug: 'gilliam',
    date: '2023-05-16',
    url: 'https://www.gilliamcountyor.gov/Documents/Government/Offices/County%20Clerk/Elections/Election%20Results/Official%20May%2016,%202023%20Special%20Election%20Results.pdf',
    form: 'pdf_weak_text',
  },
  {
    county: 'Gilliam',
    countyFips: '41021',
    countySlug: 'gilliam',
    date: '2025-05-20',
    url: 'https://www.gilliamcountyor.gov/Documents/Government/Offices/County%20Clerk/Elections/Election%20Results/May%2020%202025%20Special%20District%20Election%20Official%20Results.pdf',
    form: 'pdf_weak_text',
  },
  // Grant County (41023)
  {
    county: 'Grant',
    countyFips: '41023',
    countySlug: 'grant',
    date: '2023-05-16',
    url: 'https://grantcountyoregon.net/DocumentCenter/View/1663',
    form: 'pdf_text',
  },
  {
    county: 'Grant',
    countyFips: '41023',
    countySlug: 'grant',
    date: '2025-05-20',
    url: 'https://grantcountyoregon.net/DocumentCenter/View/2096',
    form: 'pdf_weak_text',
  },
  // Josephine County (41033)
  {
    county: 'Josephine',
    countyFips: '41033',
    countySlug: 'josephine',
    date: '2023-05-16',
    url: 'https://www.josephinecounty.gov/May%202023Certified%20Results-ALL.pdf',
    form: 'pdf_scan',
  },
  {
    county: 'Josephine',
    countyFips: '41033',
    countySlug: 'josephine',
    date: '2025-05-20',
    url: 'https://www.josephinecounty.gov/May%202025%20all%20certified%20results.pdf',
    form: 'pdf_scan',
  },
  // Marion County (41047)
  {
    county: 'Marion',
    countyFips: '41047',
    countySlug: 'marion',
    date: '2023-05-16',
    url: 'https://www.co.marion.or.us/CO/elections/VoterPamphlet/Documents/Cumulative%20Results-6-8-2023%2009-46-36%20AM.pdf',
    form: 'pdf_text',
  },
  {
    county: 'Marion',
    countyFips: '41047',
    countySlug: 'marion',
    date: '2025-05-20',
    url: 'https://www.co.marion.or.us/CO/elections/Results/Documents/20250520/Official%20Cumulatve%20Results%206-16-2025.pdf',
    form: 'pdf_scan',
  },
  // Multnomah County (41051)
  {
    county: 'Multnomah',
    countyFips: '41051',
    countySlug: 'multnomah',
    date: '2023-05-16',
    url: 'https://multco.us/file/2023-05_update_final_summary/download',
    form: 'pdf_text',
  },
  {
    county: 'Multnomah',
    countyFips: '41051',
    countySlug: 'multnomah',
    date: '2025-05-20',
    url: 'https://multco.us/file/2025-05_report_01.pdf/download',
    form: 'pdf_text',
  },
  // Sherman County (41055)
  {
    county: 'Sherman',
    countyFips: '41055',
    countySlug: 'sherman',
    date: '2023-05-16',
    url: 'https://www.shermancountyor.gov/DocumentCenter/View/757',
    form: 'pdf_text',
  },
  // Union County (41061)
  {
    county: 'Union',
    countyFips: '41061',
    countySlug: 'union',
    date: '2023-05-16',
    url: 'https://unioncountyor.gov/wp-content/uploads/2023/09/2023-05_Final-Summary.pdf',
    form: 'pdf_text',
  },
  {
    county: 'Union',
    countyFips: '41061',
    countySlug: 'union',
    date: '2025-05-20',
    url: 'https://unioncountyor.gov/wp-content/uploads/2025/06/2025-05-Summary-Final.pdf',
    form: 'pdf_text',
  },
  // Wasco County (41065) — certified official 2023 file only (never unofficial news copies)
  {
    county: 'Wasco',
    countyFips: '41065',
    countySlug: 'wasco',
    date: '2023-05-16',
    url: 'https://www.wascocountyor.gov/document_center/Clerk/Elections/OR_Wasco_May16-2023_SpecialDistrict_OfficialCertified_Wasco.pdf',
    form: 'pdf_scan',
  },
  {
    county: 'Wasco',
    countyFips: '41065',
    countySlug: 'wasco',
    date: '2025-05-20',
    url: 'https://www.wascocountyor.gov/OR_Wasco_May20-2025_SpecialDistrict_FinalOfficial.pdf',
    form: 'pdf_scan',
  },
  // Washington County (41067)
  {
    county: 'Washington',
    countyFips: '41067',
    countySlug: 'washington',
    date: '2023-05-16',
    url: 'https://www.washingtoncountyor.gov/elections/documents/may-2023-ballots-cast-contest-accumulative-summary/download?inline',
    form: 'pdf_scan',
    requirePrintedTotal: true,
  },
  {
    county: 'Washington',
    countyFips: '41067',
    countySlug: 'washington',
    date: '2025-05-20',
    url: 'https://www.washingtoncountyor.gov/elections/documents/may-20-2025-ballots-cast-contest-accumulative-summary-certified/download?inline',
    form: 'pdf_scan',
    requirePrintedTotal: true,
  },
  // Yamhill County (41071)
  {
    county: 'Yamhill',
    countyFips: '41071',
    countySlug: 'yamhill',
    date: '2023-05-16',
    url: 'https://yamhillcounty.gov/DocumentCenter/View/2047',
    form: 'pdf_text',
  },
  {
    county: 'Yamhill',
    countyFips: '41071',
    countySlug: 'yamhill',
    date: '2025-05-20',
    url: 'https://www.yamhillcounty.gov/DocumentCenter/View/17835',
    form: 'pdf_text',
  },
]);

const FILE_BY_URL = new Map<string, OrCountyResultFile>(
  OR_COUNTY_RESULT_FILES.map((entry) => [entry.url, entry]),
);

const COUNTY_BY_FIPS = new Map<string, string>(
  OR_COUNTY_RESULT_FILES.map((entry) => [entry.countyFips, entry.county]),
);

/** Returns all registered Oregon county result files for `date`. */
export function orCountyFilesForDate(date: string): readonly OrCountyResultFile[] {
  return OR_COUNTY_RESULT_FILES.filter((entry) => entry.date === date);
}

/** Deterministic bucket filename with leading 5-digit county FIPS for county-scoped guards. */
export function orCountyFileName(entry: OrCountyResultFile): string {
  return `${entry.countyFips}-${entry.countySlug}-${entry.date}.pdf`;
}

/** Resolves Oregon county metadata from a stored export's URL or `41XXX-...` object key. */
export function orCountyMetaFromStored(stored: Pick<StoredExport, 'url' | 'objectKey' | 'date'>): {
  readonly county: string;
  readonly countyFips: string;
  readonly requirePrintedTotal: boolean;
} | null {
  const byUrl = FILE_BY_URL.get(stored.url);
  if (byUrl !== undefined) {
    return {
      county: byUrl.county,
      countyFips: byUrl.countyFips,
      requirePrintedTotal: byUrl.requirePrintedTotal === true,
    };
  }
  const base = stored.objectKey.split('/').at(-1) ?? '';
  const fips = /^(41\d{3})-/u.exec(base)?.[1];
  if (fips === undefined) return null;
  const county = COUNTY_BY_FIPS.get(fips);
  if (county === undefined) return null;
  const matched = OR_COUNTY_RESULT_FILES.find(
    (entry) => entry.countyFips === fips && entry.date === stored.date,
  );
  return {
    county,
    countyFips: fips,
    requirePrintedTotal: matched?.requirePrintedTotal === true,
  };
}

// --- Oregon District Guards & Text Normalization -------------------------------------------------

/**
 * Mount Angel Rural Fire Protection District dissolves on December 31, 2026 (merged fire district
 * opens January 1, 2027). Never load or resolve its five board seats.
 */
const MOUNT_ANGEL_RFPD_RE =
  /\b(?:mount|mt\.?)\s+angel\b.*\b(?:rural\s+fire|fire(?:\s+protection)?(?:\s+district)?|rfpd|rfd)\b/iu;

/**
 * Wasco County's Columbia Rural Fire Protection District was dissolved by voters on May 16, 2023.
 * Distinct from Columbia County's active fire district (FIPS 41009).
 */
const COLUMBIA_RFPD_RE =
  /\bcolumbia\b.*\b(?:rural\s+fire|fire(?:\s+protection)?(?:\s+district)?|rfpd|rfd)\b/iu;

/**
 * True when an Oregon district contest must be excluded from loading because the district is
 * dissolved or dissolving before the next term handover.
 */
export function isExcludedOrDistrict(contestName: string, countyFips?: string | null): boolean {
  const text = cleanCell(contestName);
  if (MOUNT_ANGEL_RFPD_RE.test(text)) return true;
  if (countyFips === '41065' && COLUMBIA_RFPD_RE.test(text)) return true;
  return false;
}

/**
 * Repairs concatenated position/zone + term-length strings found in Oregon county scan exports
 * (e.g., Marion County `"Position 14 Year Term"` -> `"Position 1, 4 Year Term"`).
 */
export function normalizeOrContestHeading(raw: string): string {
  const repaired = cleanCell(raw)
    .replace(
      /\b(Position|Pos\.?|Zone|Subdistrict|Seat)\s+([1-9])([24])\s*-?\s*(Year|Yr\.?)\s+Term\b/giu,
      '$1 $2, $3 $4 Term',
    )
    .replace(/\s+/gu, ' ')
    .trim();
  const cleaned = cleanCanvassContestTitle(repaired);
  return cleaned !== '' ? cleaned : repaired;
}

const OR_MEASURE_HEADING_RE =
  /\b(?:measure\s+\d+-\d+|local\s+option\s+(?:tax|levy)|five[- ]year\s+local\s+option|bond\s+measure|general\s+obligation\s+bond|tax\s+base|charter\s+amendment|annexation|dissolution|referendum|initiative)\b/iu;

/** True when a contest heading is an Oregon local ballot measure or tax/bond question. */
export function isOrMeasureHeading(heading: string): boolean {
  return OR_MEASURE_HEADING_RE.test(heading);
}

const OR_INVALID_CANDIDATE_RE =
  /^(?:yes|no|for|against|approve|reject|no\s+candidate(?:\s+filed)?|none(?:\s+filed)?|over\s*votes?|under\s*votes?|blanks?|total|contest\s+totals?)$/iu;

const OR_PRIMARY_SEAT_LABEL_RE =
  /\b(?<kind>Position|Pos\.?|Zone|Subdistrict|Subdist\.?|Seat)\s+(?:No\.?\s*|#\s*)?(?<num>\d{1,2})\b/iu;
const OR_FALLBACK_DISTRICT_SEAT_RE =
  /(?:,|-|\u2013|\u2014|\b(?:director|commissioner|member|board)\b)\s*(?<kind>District|Dist\.?)\s+(?:No\.?\s*|#\s*)?(?<num>\d{1,2})\b/iu;

/** Extracts a normalized seat label (`Position 1`, `Zone 3`, `Subdistrict 2`) from an Oregon contest title. */
export function extractOrDistrictLabel(contestName: string): string | null {
  const match =
    OR_PRIMARY_SEAT_LABEL_RE.exec(contestName) ?? OR_FALLBACK_DISTRICT_SEAT_RE.exec(contestName);
  const rawKind = match?.groups?.['kind'];
  const num = match?.groups?.['num'];
  if (rawKind === undefined || num === undefined) return null;
  const lower = rawKind.toLowerCase().replace(/\.$/u, '');
  const label =
    lower === 'pos'
      ? 'Position'
      : lower === 'subdist'
        ? 'Subdistrict'
        : lower === 'dist'
          ? 'District'
          : `${lower.charAt(0).toUpperCase()}${lower.slice(1)}`;
  return `${label} ${num}`;
}

export type OrCountyParseOptions = {
  readonly county: string;
  readonly countyFips?: string | null;
  readonly electionDate?: string;
  readonly requireExplicitCertification?: boolean;
  readonly requirePrintedTotal?: boolean;
};

export type OrCountyParseResult = {
  readonly county: string;
  readonly countyFips: string | null;
  readonly certification: CanvassCertificationCheck;
  readonly tallies: readonly ContestTally[];
  readonly contests: readonly CanvassContestRecord[];
  readonly withheld: readonly WithheldCanvassContest[];
  readonly excludedDistricts: number;
  readonly skippedBallotQuestions: number;
};

function normalizeCountyLabel(county: string): string {
  const base = cleanCell(county)
    .replace(/\s+County$/iu, '')
    .trim();
  return base === '' ? '' : `${base} County`;
}

const OR_REPORT_BANNER_LINE_RE =
  /^(?:(?:official|certified|final)\s+){1,3}(?:official\s+|certified\s+|final\s+)?(?:cumulative\s+|accumulative\s+|precinct\s+|summary\s+|totals?\s+|special\s+district\s+|election\s+){0,3}(?:results?|summary|abstract|report|totals?|canvass)$/iu;

/**
 * Parses extracted lines from an Oregon county special-district canvass PDF into county-scoped
 * `ContestTally` records. Repairs run-together position/term strings, filters Oregon ballot
 * measures and invalid placeholder names, and excludes dissolved/dissolving districts such as
 * Mount Angel Rural Fire Protection District.
 */
export function parseOrCountyCanvassLines(
  rawLines: readonly string[],
  options: OrCountyParseOptions,
): OrCountyParseResult {
  const countyLabel = normalizeCountyLabel(options.county);
  const countyFips = options.countyFips ?? null;
  const normalizedLines = rawLines.map((line) => normalizeOrContestHeading(line));

  const certification = evaluateCanvassCertification(normalizedLines.join('\n'), {
    requireExplicitCertification: options.requireExplicitCertification,
  });
  if (!certification.accepted) {
    throw new ResultsFormatError(
      OR_COUNTY_RESULTS_SOURCE_ID,
      `canvass PDF rejected by election-night guard: ${certification.reason}`,
    );
  }

  // Strip Oregon-specific official banner lines (e.g. "Official Certified Results",
  // "Official Cumulative Results") after certification checks so they never prepend onto the
  // first contest title.
  const filteredLines = normalizedLines.filter((line) => !OR_REPORT_BANNER_LINE_RE.test(line));
  const linesForParser = certification.certified
    ? ['Official Results', ...filteredLines]
    : filteredLines;

  const parsed = parseCountyCanvassLines(linesForParser, {
    sourceId: OR_COUNTY_RESULTS_SOURCE_ID,
    jurisdictionText: countyLabel || null,
    // Oregon odd-year May elections are titled "Special District Election" for the unit class,
    // while legally being the regular district election (ORS 255.335(1), kind = general).
    electionLabel: 'Regular District Election',
    requireExplicitCertification: options.requireExplicitCertification,
    requirePrintedTotal: options.requirePrintedTotal,
    skipBallotQuestions: true,
  });

  const keptContests: CanvassContestRecord[] = [];
  let excludedDistricts = 0;
  let skippedBallotQuestions = parsed.skippedBallotQuestions;

  for (const record of parsed.contests) {
    const contestName = normalizeOrContestHeading(record.tally.contestName);
    if (isExcludedOrDistrict(contestName, countyFips)) {
      excludedDistricts += 1;
      continue;
    }
    if (isOrMeasureHeading(contestName)) {
      skippedBallotQuestions += 1;
      continue;
    }

    const candidates = record.tally.candidates.filter(
      (candidate) => !OR_INVALID_CANDIDATE_RE.test(candidate.name.trim()),
    );
    if (candidates.length === 0 && record.tally.writeInTotal === 0) {
      skippedBallotQuestions += 1;
      continue;
    }

    const districtText = record.tally.districtText ?? extractOrDistrictLabel(contestName);
    const tally: ContestTally = {
      ...record.tally,
      contestName,
      jurisdictionText: countyLabel || record.tally.jurisdictionText,
      districtText,
      candidates,
    };
    keptContests.push({ ...record, tally });
  }

  return {
    county: countyLabel,
    countyFips,
    certification: parsed.certification,
    tallies: sortTallies(keptContests.map((record) => record.tally)),
    contests: keptContests,
    withheld: parsed.withheld,
    excludedDistricts,
    skippedBallotQuestions,
  };
}

/** Extracts text from an Oregon county canvass PDF buffer and parses verified contests. */
export async function parseOrCountyCanvassPdf(
  raw: Uint8Array,
  options: OrCountyParseOptions,
): Promise<OrCountyParseResult> {
  if (raw.length < 5 || raw[0] !== 0x25 || raw[1] !== 0x50 || raw[2] !== 0x44 || raw[3] !== 0x46) {
    throw new ResultsFormatError(OR_COUNTY_RESULTS_SOURCE_ID, 'the export is not a PDF document');
  }
  const lines = await extractCanvassPdfLines(raw, { sourceId: OR_COUNTY_RESULTS_SOURCE_ID });
  return parseOrCountyCanvassLines(lines, options);
}

// --- Oregon County-Scoped Contest Resolver -------------------------------------------------------

const OR_SPECIAL_CONTEST_TITLE_RE =
  /\b(?:unexpired|partial\s+term|to\s+fill\s+(?:a\s+)?vacancy|2[- ]?year\s+(?:unexpired\s+)?term|recall)\b/iu;

const OR_CONTEST_TAIL_RE =
  /(?:\s*(?:,|-|\u2013|\u2014|\()?\s*(?:board\s+of\s+(?:directors|commissioners|education|trustees)|directors?|commissioners?|board\s+members?|trustees?|members?|position\s+(?:no\.?\s*|#\s*)?\d+|pos\.?\s*(?:no\.?\s*|#\s*)?\d+|zone\s+(?:no\.?\s*|#\s*)?\d+|subdistrict\s+(?:no\.?\s*|#\s*)?\d+|subdist\.?\s*\d+|district\s+(?:no\.?\s*|#\s*)?\d+|seat\s+(?:no\.?\s*|#\s*)?\d+|at[- ]large|\d+[- ]?(?:year|yr\.?)\s+(?:(?:unexpired|partial|short)\s+)?term|full\s+term|unexpired\s+term|short\s+term|partial\s+term|to\s+fill\s+(?:a\s+)?vacancy|vote\s+for\s+(?:not\s+more\s+than\s+|up\s+to\s+)?\d+)\)?)+$/iu;

function foldOrDistrictName(raw: string): string {
  const expanded = normaliseOfficeText(normalizeOrContestHeading(raw))
    .replace(/&/gu, ' and ')
    .replace(/\bpud\b/gu, 'peoples utility district')
    .replace(/\brfpd\b/gu, 'rural fire protection district')
    .replace(/\brfd\b/gu, 'rural fire district')
    .replace(/\bswcd\b/gu, 'soil and water conservation district')
    .replace(/\bdwsd\b/gu, 'domestic water supply district')
    .replace(/\besd\b/gu, 'education service district')
    .replace(/\bsch\.?\s*dist\.?\b/gu, 'school district')
    .replace(/\bschl\.?\s*dist\.?\b/gu, 'school district')
    .replace(/\bsd\b/gu, 'school district')
    .replace(/\bcomm\.?\s*coll\.?\b/gu, 'community college')
    .replace(/\bhosp\.?\b/gu, 'hospital')
    .replace(/\brec\.?\b/gu, 'recreation')
    .replace(/\b(?:no\.?|#)\s*(\d+[a-z]?)\b/gu, '$1')
    .replace(OR_CONTEST_TAIL_RE, '')
    .replace(
      /\b(?:board\s+of\s+(?:directors|commissioners|education|trustees)|directors?|commissioners?|board\s+members?|trustees?)\b/gu,
      '',
    )
    .replace(/\s+/gu, ' ')
    .trim();
  return foldUnitName(expanded, []);
}

const OR_GENERIC_SUFFIX_STRIP: readonly string[] = [
  'rural fire protection district',
  'fire protection district',
  'rural fire district',
  'fire district',
  'domestic water supply district',
  'water supply district',
  'water control district',
  'water district',
  'education service district',
  'community college district',
  'community college',
  'unified school district',
  'union high school district',
  'school district',
  'hospital district',
  'health district',
  'park and recreation district',
  'parks and recreation district',
  'recreation district',
  'library service district',
  'library district',
  'sanitary district',
  'cemetery maintenance district',
  'cemetery district',
  'transportation district',
  'transit district',
  'peoples utility district',
  'people s utility district',
  'port district',
];

function matchSeatOffice(
  offices: readonly ContestOffice[],
  unitKey: string,
  districtText: string | null,
): readonly ContestOffice[] {
  if (districtText === null) return [];
  const norm = normaliseOfficeText(districtText);
  const seatMatch = /^(position|zone|subdistrict|district|seat)\s+(\d{1,2})$/u.exec(norm);
  if (seatMatch?.[1] === undefined || seatMatch[2] === undefined) return [];
  const kind = seatMatch[1];
  const num = seatMatch[2];
  const suffix = `${kind}-${num}`;
  return offices.filter(
    (office) =>
      !office.placeholder &&
      office.jurisdictionKey === unitKey &&
      (office.districtKey === `parent_fallback:${unitKey}:${suffix}` ||
        office.districtKey.endsWith(`:${suffix}`) ||
        normaliseOfficeText(office.title).endsWith(`, ${kind} ${num}`) ||
        normaliseOfficeText(office.title).endsWith(` ${kind} ${num}`)),
  );
}

function pickLiveOffice(
  offices: readonly ContestOffice[],
  electionDate: string,
  parse: ParseContext,
): string | null {
  const live = offices.filter((office) => !office.placeholder);
  const [only] = live;
  if (live.length === 1 && only !== undefined) return only.slug;
  const dated = live.filter((office) =>
    parse.elections.some(
      (election) => election.officeSlug === office.slug && election.date === electionDate,
    ),
  );
  const [first] = dated;
  return dated.length === 1 && first !== undefined ? first.slug : null;
}

/**
 * Resolves an Oregon county-scoped special-district or school board tally strictly within the
 * reporting county. Refuses districts located solely in another county (while allowing
 * cross-county districts whose `countyGeoids` includes the reporting county so multi-county
 * aggregation sums all participating counties before declaring a winner), and explicitly refuses
 * dissolved/dissolving districts such as Mount Angel Rural Fire Protection District.
 */
export function resolveOrCounty(
  tally: ContestTally,
  electionDate: string,
  _sourceUrl: string,
  parse: ParseContext,
  source: ResultContestSource,
  inventory: InventoryResolveContext,
): ResolvedResultContest | null {
  if (
    parse.state !== 'OR' ||
    source.id !== OR_COUNTY_RESULTS_SOURCE_ID ||
    source.severalPerDate !== true ||
    tally.partyText !== null
  ) {
    return null;
  }
  const reportingCounty = siteCountyFips(tally.jurisdictionText, inventory.units);
  if (reportingCounty === null) return null;

  const heading = normalizeOrContestHeading(tally.contestName);
  if (isExcludedOrDistrict(heading, reportingCounty) || isOrMeasureHeading(heading)) {
    return null;
  }

  const wantedExact = foldOrDistrictName(heading);
  if (wantedExact === '') return null;
  const wantedStripped = foldUnitName(wantedExact, OR_GENERIC_SUFFIX_STRIP);

  // Strictly enforce county membership: only units active in the reporting county are eligible.
  const eligibleUnits: UnitIndexEntry[] = inventory.units.filter(
    (unit) =>
      unit.active &&
      (unit.kind === 'special_district' || unit.kind === 'school_district') &&
      unit.countyGeoids.includes(reportingCounty),
  );

  let matchedUnits = eligibleUnits.filter((unit) => foldOrDistrictName(unit.name) === wantedExact);
  if (matchedUnits.length === 0 && wantedStripped !== '') {
    matchedUnits = eligibleUnits.filter(
      (unit) =>
        foldUnitName(foldOrDistrictName(unit.name), OR_GENERIC_SUFFIX_STRIP) === wantedStripped,
    );
  }
  const [unit] = matchedUnits;
  if (matchedUnits.length !== 1 || unit === undefined) return null;

  const seatLabel = tally.districtText ?? extractOrDistrictLabel(heading);
  const seatMatches = matchSeatOffice(parse.offices, unit.key, seatLabel);
  const officeSlug =
    seatMatches.length > 0
      ? pickLiveOffice(seatMatches, electionDate, parse)
      : pickLiveOffice(
          parse.offices.filter(
            (office) => !office.placeholder && office.jurisdictionKey === unit.key,
          ),
          electionDate,
          parse,
        );
  if (officeSlug === null) return null;

  const isSpecial = OR_SPECIAL_CONTEST_TITLE_RE.test(heading);
  const kind = isSpecial ? 'special' : 'general';
  const matchingElections = parse.elections.filter(
    (election) =>
      election.officeSlug === officeSlug &&
      election.date === electionDate &&
      election.party === null &&
      election.kind === kind,
  );
  const electionKey = matchingElections.length === 1 ? (matchingElections[0]?.key ?? null) : null;
  return { officeSlug, kind, party: null, electionKey };
}

// --- StateResultsSource Registration -------------------------------------------------------------

export const orCountyResults: StateResultsSource = {
  id: OR_COUNTY_RESULTS_SOURCE_ID,
  state: 'OR',
  status: 'export',
  resolver: 'inventory',
  certifiedLabel: null,
  severalPerDate: true,
  countyScoped: true,
  backfillListedDates: true,
  parserVersion: 1,

  listDates(): Promise<readonly string[] | null> {
    return Promise.resolve([...new Set(OR_COUNTY_RESULT_FILES.map((entry) => entry.date))].sort());
  },

  expectedExportUrls(date: string): readonly string[] {
    return orCountyFilesForDate(date)
      .filter((entry) => entry.form !== 'pdf_scan')
      .map((entry) => entry.url);
  },

  async fetchDate(
    ctx: RunContext,
    date: string,
    previous: StoredExport | null,
  ): Promise<StoredExport | null> {
    const files = orCountyFilesForDate(date).filter((entry) => entry.form !== 'pdf_scan');
    if (files.length === 0) return null;
    let first: StoredExport | null = null;
    for (const entry of files) {
      try {
        const stored = await downloadExport(ctx, orCountyResults, {
          date,
          url: entry.url,
          fileName: orCountyFileName(entry),
          previous,
        });
        first ??= stored;
      } catch (error) {
        if (error instanceof ForbiddenHostError) {
          ctx.log.warn('results_export.refused', {
            state: 'OR',
            source: OR_COUNTY_RESULTS_SOURCE_ID,
            county: entry.county,
            host: error.host,
          });
          continue;
        }
        if (error instanceof ResultsFetchError) {
          ctx.log.warn('results_export.fetch_failed', {
            state: 'OR',
            source: OR_COUNTY_RESULTS_SOURCE_ID,
            county: entry.county,
            error: error.name,
          });
          continue;
        }
        throw error;
      }
    }
    return first;
  },

  async parseStored(stored: StoredExport, raw: Uint8Array): Promise<readonly ContestTally[]> {
    const meta = orCountyMetaFromStored(stored);
    if (meta === null) {
      throw new ResultsFormatError(
        OR_COUNTY_RESULTS_SOURCE_ID,
        'cannot determine Oregon county for stored export',
      );
    }
    const parsed = await parseOrCountyCanvassPdf(raw, {
      county: meta.county,
      countyFips: meta.countyFips,
      electionDate: stored.date,
      requirePrintedTotal: meta.requirePrintedTotal,
    });
    return parsed.tallies;
  },

  async parse(raw: Uint8Array, date: string): Promise<readonly ContestTally[]> {
    const parsed = await parseOrCountyCanvassPdf(raw, {
      county: '',
      electionDate: date,
    });
    return parsed.tallies;
  },

  async certifiedStored(_stored: StoredExport, raw: Uint8Array): Promise<boolean> {
    try {
      if (
        raw.length < 5 ||
        raw[0] !== 0x25 ||
        raw[1] !== 0x50 ||
        raw[2] !== 0x44 ||
        raw[3] !== 0x46
      ) {
        return false;
      }
      const lines = await extractCanvassPdfLines(raw, { sourceId: OR_COUNTY_RESULTS_SOURCE_ID });
      if (lines.length === 0) return false;
      const check = evaluateCanvassCertification(lines.join('\n'));
      return check.accepted && check.certified;
    } catch {
      return false;
    }
  },
};

export const SOURCE: StateResultsSource = orCountyResults;
