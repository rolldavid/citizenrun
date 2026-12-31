// Wyoming November 2026 official county canvass summary PDFs (`wy-november-canvass`).
//
// The Wyoming Secretary of State's precinct-by-precinct workbooks (`wy-sos-results`) cover only
// federal, statewide, legislative, and judicial retention races. County, municipal, school
// district, community college, and special district winners are canvassed and published by each
// county clerk.
//
// Open-host county canvass papers read over HTTP (three counties; excludes Fremont, Johnson, and
// Albany which are handled separately, and excludes Revize-hosted counties Crook, Sheridan, and
// Sweetwater which are supported via owner-saved offline files only):
// - Big Horn County (56003): Official General Election Summary Report (November 5, 2026)
// - Park County (56029): Official Park General 2026 Summary (November 6, 2026)
// - Niobrara County (56027): County General Election Summary (November 6, 2026)
import { MONDAY, nthWeekdayOfMonth } from '@citizenrun/rules';
import type { RunContext } from '../../lib/runner.ts';
import {
  extractCanvassPdfLines,
  parseCountyCanvassLines,
  type CanvassContestRecord,
  type WithheldCanvassContest,
} from './county-canvass-pdf.ts';
import { sortTallies } from './read.ts';
import { downloadExport } from './store.ts';
import { ResultsFetchError, ResultsFormatError } from './types.ts';
import type { ContestTally, StateResultsSource, StoredExport } from './types.ts';

export const WY_NOVEMBER_CANVASS_SOURCE_ID = 'wy-november-canvass' as const;
export const SOURCE_IDS = [WY_NOVEMBER_CANVASS_SOURCE_ID] as const;

export const WY_GENERAL_ELECTION_DATE = '2026-11-03' as const;

export type WyOpenCountyCanvassSpec = {
  readonly county: string;
  readonly countyFips: string;
  readonly countySlug: string;
  readonly date: typeof WY_GENERAL_ELECTION_DATE;
  readonly editionDate: string;
  readonly url: string;
  readonly expectedLocalContests: number;
};

/**
 * The three open-host Wyoming counties whose official November 3, 2026 Electionware summary PDFs
 * are fetched directly by CI. Does not duplicate Fremont, Johnson, or Albany and never contacts
 * Revize-hosted counties (Crook, Sheridan, Sweetwater).
 */
export const WY_OPEN_HOST_CANVASS_FILES: readonly WyOpenCountyCanvassSpec[] = Object.freeze([
  {
    county: 'Big Horn',
    countyFips: '56003',
    countySlug: 'big-horn',
    date: WY_GENERAL_ELECTION_DATE,
    editionDate: '2026-11-05',
    url: 'https://www.bighorncountywy.gov/images/Official_General_Election_Summary_Report_2026.pdf',
    expectedLocalContests: 74,
  },
  {
    county: 'Park',
    countyFips: '56029',
    countySlug: 'park',
    date: WY_GENERAL_ELECTION_DATE,
    editionDate: '2026-11-06',
    url: 'https://parkcounty-wy.gov/wp-content/uploads/2026/11/Official-Park-General-2026-Summary.pdf',
    expectedLocalContests: 52,
  },
  {
    county: 'Niobrara',
    countyFips: '56027',
    countySlug: 'niobrara',
    date: WY_GENERAL_ELECTION_DATE,
    editionDate: '2026-11-06',
    url: 'https://niobraracounty.org/_departments/_county_clerk/_pdfs/2026/County-General%20Election%20Summary%20.pdf',
    expectedLocalContests: 15,
  },
]);

export type WyOwnerSaveCountySpec = {
  readonly county: string;
  readonly countyFips: string;
  readonly countySlug: string;
  readonly hostKind: 'revize_owner_save_only';
};

/**
 * Wyoming counties whose official November 2026 canvass PDFs are served through Revize hosts and
 * therefore must never be requested over HTTP by CI; parse them offline via
 * `parseWyOwnerSavedCanvassPdf` when an owner-saved copy is supplied.
 */
export const WY_OWNER_SAVE_ONLY_COUNTIES: readonly WyOwnerSaveCountySpec[] = Object.freeze([
  {
    county: 'Crook',
    countyFips: '56011',
    countySlug: 'crook',
    hostKind: 'revize_owner_save_only',
  },
  {
    county: 'Sheridan',
    countyFips: '56033',
    countySlug: 'sheridan',
    hostKind: 'revize_owner_save_only',
  },
  {
    county: 'Sweetwater',
    countyFips: '56037',
    countySlug: 'sweetwater',
    hostKind: 'revize_owner_save_only',
  },
]);

export type WyCanvassParseReport = {
  readonly county: string;
  readonly tallies: readonly ContestTally[];
  readonly contests: readonly CanvassContestRecord[];
  readonly withheld: readonly WithheldCanvassContest[];
  readonly openWriteInSeats: number;
};

/**
 * Counts how many seats in a Wyoming contest would fall to an unnamed aggregate write-in total
 * (never inventing a winner name for those seats).
 */
export function wyUnnamedWriteInSeatCount(tally: ContestTally): number {
  const seats = tally.magnitude !== null && tally.magnitude >= 1 ? tally.magnitude : 1;
  const namedVotes = tally.candidates
    .map((c) => c.votes)
    .filter((v) => v > 0)
    .sort((a, b) => b - a);
  if (tally.writeInTotal <= 0) {
    return Math.max(0, seats - namedVotes.length);
  }
  let filledByNamed = 0;
  for (let i = 0; i < seats; i += 1) {
    const votes = namedVotes[i];
    if (votes !== undefined && votes > tally.writeInTotal) {
      filledByNamed += 1;
    }
  }
  return Math.max(0, seats - filledByNamed);
}

/**
 * Normalizes a parsed Wyoming contest tally so seats dominated by unnamed write-in totals stay
 * open (never inventing candidate names; setting `holdWinner: true` on single-seat write-in wins).
 */
function guardUnnamedWriteInWinners(tally: ContestTally): ContestTally {
  const openSeats = wyUnnamedWriteInSeatCount(tally);
  if (openSeats === 0) return tally;
  const seats = tally.magnitude !== null && tally.magnitude >= 1 ? tally.magnitude : 1;
  if (openSeats >= seats) {
    return { ...tally, holdWinner: true };
  }
  return tally;
}

const SCHOOL_OR_COLLEGE_TITLE_RE =
  /\b(?:SCH(?:OOL)?\s+DIST(?:RICT)?|CCSD|NCSD|COMMUNITY\s+COLLEGE|NWC\b|WWC\b)\b/iu;
const COUNTY_OR_MUNICIPAL_TITLE_RE =
  /\b(?:(?:COUNTY|CNTY|CO\.?)\s+(?:COMMISSIONER|CORONER|ATTORNEY|SHERIFF|CLERK|TREASURER|ASSESSOR)|^(?:CORONER|SHERIFF|CLERK|TREASURER|ASSESSOR)$|CLERK\s+OF\s+(?:THE\s+)?(?:DISTRICT\s+)?COURT|DIST\s+COURT\s+CLERK|MAYOR|COUNCIL)\b/iu;

/**
 * Statutory term start date for a Wyoming November general election contest:
 * - School district and community college trustees: December 1 of the election year (W.S. 21-3-105).
 * - County and municipal officers: first Monday in January following the election (W.S. 18-3-101, 22-23-202).
 * - Other special districts: `null` where no uniform statutory start date is verified.
 */
export function wyTermStartForContest(contestName: string, electionYear: number): string | null {
  const cleaned = contestName.replace(/\s+/gu, ' ').trim();
  if (cleaned === '') return null;
  if (SCHOOL_OR_COLLEGE_TITLE_RE.test(cleaned)) {
    return `${String(electionYear)}-12-01`;
  }
  if (COUNTY_OR_MUNICIPAL_TITLE_RE.test(cleaned)) {
    return nthWeekdayOfMonth(electionYear + 1, 1, MONDAY, 1);
  }
  return null;
}

/** True when a contest title explicitly names a 2-year unexpired/short term (distinct from a 4-year seat). */
export function isWyTwoYearUnexpiredTitle(contestName: string): boolean {
  return /(?:^|[\s\-/(])2\s*-?\s*YR\b|\b2[- ]?YEAR\b|\bUNEXPIRED\b/iu.test(contestName);
}

/**
 * Parses extracted lines of a Wyoming official county canvass summary PDF with strict
 * certification, printed-total verification, and unnamed write-in protection.
 */
export function parseWyCountyCanvassLines(
  lines: readonly string[],
  county: string,
): WyCanvassParseReport {
  const jurisdictionText = /\bCounty$/iu.test(county.trim())
    ? county.trim()
    : `${county.trim()} County`;
  const parsed = parseCountyCanvassLines(lines, {
    sourceId: WY_NOVEMBER_CANVASS_SOURCE_ID,
    jurisdictionText,
    requireExplicitCertification: true,
    requirePrintedTotal: true,
    skipBallotQuestions: true,
  });
  let openWriteInSeats = 0;
  const guardedContests: CanvassContestRecord[] = parsed.contests.map((record) => {
    const guarded = guardUnnamedWriteInWinners(record.tally);
    openWriteInSeats += wyUnnamedWriteInSeatCount(guarded);
    return { ...record, tally: guarded };
  });
  return {
    county: jurisdictionText,
    tallies: sortTallies(guardedContests.map((c) => c.tally)),
    contests: guardedContests,
    withheld: parsed.withheld,
    openWriteInSeats,
  };
}

/** Parses an official Wyoming county canvass summary PDF (open host or owner-saved file). */
export async function parseWyCountyCanvassPdf(
  raw: Uint8Array,
  county: string,
): Promise<WyCanvassParseReport> {
  const lines = await extractCanvassPdfLines(raw, {
    sourceId: WY_NOVEMBER_CANVASS_SOURCE_ID,
  });
  return parseWyCountyCanvassLines(lines, county);
}

/** Offline parser entry point for owner-saved Revize county canvass PDFs (Crook, Sheridan, Sweetwater). */
export async function parseWyOwnerSavedCanvassPdf(
  raw: Uint8Array,
  county: 'Crook' | 'Sheridan' | 'Sweetwater',
): Promise<WyCanvassParseReport> {
  return parseWyCountyCanvassPdf(raw, county);
}

function fileNameForSpec(spec: WyOpenCountyCanvassSpec): string {
  return `${spec.countyFips}-${spec.countySlug}-${spec.date}-canvass.pdf`;
}

function findSpecForStored(stored: StoredExport): WyOpenCountyCanvassSpec | null {
  const byUrl = WY_OPEN_HOST_CANVASS_FILES.find((s) => s.url === stored.url);
  if (byUrl !== undefined) return byUrl;
  const lowerKey = stored.objectKey.toLowerCase();
  return (
    WY_OPEN_HOST_CANVASS_FILES.find(
      (s) => lowerKey.includes(s.countyFips) || lowerKey.includes(s.countySlug),
    ) ?? null
  );
}

export const SOURCE: StateResultsSource = {
  id: WY_NOVEMBER_CANVASS_SOURCE_ID,
  state: 'WY',
  status: 'export',
  resolver: 'inventory',
  severalPerDate: true,
  countyScoped: true,
  certifiedLabel: 'OFFICIAL RESULTS',
  parserVersion: 1,

  listDates(): Promise<readonly string[]> {
    return Promise.resolve([WY_GENERAL_ELECTION_DATE]);
  },

  expectedExportUrls(date: string): readonly string[] {
    return WY_OPEN_HOST_CANVASS_FILES.filter((s) => s.date === date).map((s) => s.url);
  },

  async fetchDate(
    ctx: RunContext,
    date: string,
    previous: StoredExport | null,
  ): Promise<StoredExport | null> {
    const specs = WY_OPEN_HOST_CANVASS_FILES.filter((s) => s.date === date);
    if (specs.length === 0) return null;
    let last: StoredExport | null = null;
    let failures = 0;
    for (const spec of specs) {
      try {
        const stored = await downloadExport(ctx, SOURCE, {
          date,
          url: spec.url,
          fileName: fileNameForSpec(spec),
          previous: previous?.url === spec.url ? previous : null,
        });
        if (stored !== null) last = stored;
      } catch (err) {
        if (err instanceof ResultsFetchError) {
          failures += 1;
          continue;
        }
        throw err;
      }
    }
    if (last === null && failures === specs.length) {
      throw new ResultsFetchError(WY_NOVEMBER_CANVASS_SOURCE_ID, 'all_counties_failed');
    }
    return last;
  },

  async parseStored(stored: StoredExport, raw: Uint8Array): Promise<readonly ContestTally[]> {
    const spec = findSpecForStored(stored);
    if (spec === null) {
      throw new ResultsFormatError(
        WY_NOVEMBER_CANVASS_SOURCE_ID,
        `unknown Wyoming county canvass file: ${stored.objectKey}`,
      );
    }
    const report = await parseWyCountyCanvassPdf(raw, spec.county);
    return report.tallies;
  },

  async parse(raw: Uint8Array): Promise<readonly ContestTally[]> {
    const report = await parseWyCountyCanvassPdf(raw, 'Big Horn');
    return report.tallies;
  },
};

export const wyNovemberCanvass: StateResultsSource = SOURCE;
