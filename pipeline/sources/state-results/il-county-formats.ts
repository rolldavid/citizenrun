// Illinois county election-results format helpers and 80-county source registry:
//   - Strict election-date extraction & April 2027 rotation guard (`expectedElectionDate`)
//   - Illinois 21-day county canvass certification provenance (handling `pollresults.net`
//     `Final: false` safely without accepting unofficial live election-night tallies)
//   - Calhoun County PCL printer-stream (`.pdf` extension) ES&S EL45A summary parser
//   - Iroquois / White County Hart InterCivic cumulative summary HTML & text parser
//   - 80-county Illinois registry (33 pollresults.net + 47 additional counties across GBS,
//     Platinum, Clarity, Hart, PCL/EL45A, and county pages/PDFs) plus refusing-host list
import { addDays } from '@citizenrun/rules';
import { looksPersonal } from '@citizenrun/shared';
import { load } from 'cheerio';
import {
  ContestAccumulator,
  cleanCell,
  countCell,
  decodeText,
  sortTallies,
  stripBom,
} from './read.ts';
import { ResultsFormatError } from './types.ts';
import type { ContestTally } from './types.ts';

/** Canonical November 3, 2026 Illinois general election date. */
export const IL_NOV_2026_ELECTION_DATE = '2026-11-03';

/** Illinois statutory county canvass window (10 ILCS 5/22-1, 5/22-17): 21 days after election day. */
export const IL_COUNTY_CANVASS_DAYS = 21;

/** Illinois county officers (clerk, treasurer, sheriff) term start date for the 2026 election. */
export const IL_COUNTY_OFFICER_TERM_START_2026 = '2026-12-01';

/** Illinois county board term start date for the 2026 election (first Monday in December). */
export const IL_COUNTY_BOARD_TERM_START_2026 = '2026-12-07';

export const POLLRESULTS_HOST_SUFFIX = '.pollresults.net';

export type IlCountyPlatform =
  | 'pollresults'
  | 'gbs'
  | 'platinum'
  | 'clarity'
  | 'hart'
  | 'pcl-el45a'
  | 'county-pdf'
  | 'county-page';

export type IlCountySourceEntry = {
  readonly fips: string;
  readonly county: string;
  readonly censusKey: string;
  readonly platform: IlCountyPlatform;
  readonly url: string;
  readonly platinumCountyId?: number;
  readonly gbsSlug?: string;
};

export type IlRefusingCounty = {
  readonly fips: string;
  readonly county: string;
  readonly reason: 'refused_http_403';
};

export type IlCountyCertificationReason =
  | 'explicit_official'
  | 'post_canvass_provenance'
  | 'explicit_unofficial'
  | 'pending_canvass'
  | 'date_mismatch'
  | 'incomplete_precincts'
  | 'missing_provenance';

export type IlCountyCertification = {
  readonly isOfficial: boolean;
  readonly reason: IlCountyCertificationReason;
  readonly electionDate: string | null;
  readonly canvassDate: string | null;
  readonly observedDate: string | null;
  readonly vendorFinalFlag: boolean | null;
};

export type IlCountyFormatParseOptions = {
  readonly jurisdiction?: string | null;
  /** Pin parser to this exact ISO election date (e.g. `'2026-11-03'`) to block election rotation. */
  readonly expectedElectionDate?: string | null;
  /** Date the file was fetched/verified (`YYYY-MM-DD`) for post-canvass certification provenance. */
  readonly observedDate?: string | null;
  /** When true, rejects payloads that fail official/post-canvass certification checks. */
  readonly requireOfficial?: boolean;
  /** When true (default), allows post-canvass provenance for unmarked summaries after 21 days. */
  readonly allowPostCanvassProvenance?: boolean;
};

export type IlCountyFormatResult = {
  readonly platform: 'hart' | 'pcl-el45a';
  readonly electionName: string | null;
  readonly electionDate: string | null;
  readonly jurisdiction: string | null;
  readonly statusText: string | null;
  readonly isOfficial: boolean;
  readonly certification: IlCountyCertification;
  readonly verifiedContests: number;
  readonly mismatchedContests: number;
  readonly tallies: readonly ContestTally[];
};

const MONTHS_MAP: Readonly<Record<string, number>> = Object.freeze({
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
});

const UNOFFICIAL_TEXT_RE =
  /\b(?:unofficial|semi-?official|preliminary|partial|incomplete|test\s+deck|test\s+results?|sample\s+ballot|draft|election\s+night)\b/iu;
const OFFICIAL_TEXT_RE =
  /\b(?:official(?:\s+(?:final|certified|results?|summary|canvass|abstract|statement))?|certified(?:\s+(?:official|final|canvass|results?))?|final\s+official|canvass(?:ed)?\s+results?|official\s+canvass)\b/iu;

const QUESTION_CHOICES_RE =
  /^(?:yes|no|for|against|retain|do\s+not\s+retain|not\s+retain|approve|reject|in\s+favor|opposed)$/iu;
const QUESTION_TITLE_RE =
  /\b(?:referendum|proposition|advisory\s+question|public\s+question|constitutional\s+amendment|ballot\s+(?:measure|question)|shall\s+the|tax\s+rate|bond\s+issue|retain\s+[a-z]|judicial\s+retention)\b/iu;
const PLACEHOLDER_CANDIDATE_RE =
  /^(?:no\s+candidate(?:\s+filed)?|no\s+cand\.?|none\s+filed|vacancy|unfilled|total(?:\s+votes(?:\s+cast)?)?|cast\s+votes|contest\s+totals?|ballots?\s+cast|under\s*votes?|over\s*votes?|blanks?|registered\s+voters?|times?\s+counted|times?\s+cast|turnout|precincts?\s+reporting|unresolved\s+write[\s-]*ins?)$/iu;
const AGGREGATE_WRITEIN_RE =
  /^(?:write[\s-]*ins?(?:\s+(?:totals?|votes?|miscellaneous|unqualified|scattered|only))?|unresolved\s+write[\s-]*ins?|unassigned\s+write[\s-]*ins?|scattered)$/iu;
const NAMED_WRITEIN_RE = /^(.+?)\s*\(Write[\s-]*In\)$/iu;
const CANDIDATE_PARTY_PAREN_RE =
  /^(.+?)\s*\(([A-Za-z]{1,4}|Democratic|Republican|Libertarian|Green|Independent|Nonpartisan)\)$/iu;
const VOTE_FOR_NUM_RE = /\(?\b(?:VOTE\s+FOR|ELECT|CHOOSE)\)?\s*:?\s*(\d{1,3})\b/iu;

function toValidIsoDate(year: number, month: number, day: number): string | null {
  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) return null;
  if (year < 1990 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) return null;
  const date = new Date(Date.UTC(year, month - 1, day));
  if (
    Number.isNaN(date.getTime()) ||
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) {
    return null;
  }
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

/**
 * Extracts an ISO calendar date (`YYYY-MM-DD`) from election titles, timestamps, filenames, or
 * metadata strings (`2026-11-03`, `November 3, 2026`, `11/3/2026`, `11-03-2026`, `11032026`).
 */
export function extractIlElectionDate(raw: string | null | undefined): string | null {
  if (raw === null || raw === undefined) return null;
  const text = cleanCell(raw);
  if (text === '') return null;

  // 1. ISO YYYY-MM-DD
  const iso = /(?<!\d)(20\d{2})-(\d{2})-(\d{2})(?!\d)/u.exec(text);
  if (iso !== null) {
    const valid = toValidIsoDate(Number(iso[1]), Number(iso[2]), Number(iso[3]));
    if (valid !== null) return valid;
  }

  // 2. English Month Day, Year (e.g. "November 3, 2026", "Nov. 3, 2026", "April 6, 2027")
  const mdy =
    /\b(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(20\d{2})\b/iu.exec(
      text,
    );
  if (mdy !== null) {
    const month = MONTHS_MAP[(mdy[1] ?? '').toLowerCase()];
    if (month !== undefined) {
      const valid = toValidIsoDate(Number(mdy[3]), month, Number(mdy[2]));
      if (valid !== null) return valid;
    }
  }

  // 3. Day Month Year (e.g. "3 November 2026")
  const dmy =
    /\b(\d{1,2})(?:st|nd|rd|th)?\s+(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\.?,?\s+(20\d{2})\b/iu.exec(
      text,
    );
  if (dmy !== null) {
    const month = MONTHS_MAP[(dmy[2] ?? '').toLowerCase()];
    if (month !== undefined) {
      const valid = toValidIsoDate(Number(dmy[3]), month, Number(dmy[1]));
      if (valid !== null) return valid;
    }
  }

  // 4. US M/D/YYYY or M-D-YYYY (or M/D/YY)
  const us = /(?<!\d)(\d{1,2})[/-](\d{1,2})[/-](20\d{2}|\d{2})(?!\d)/u.exec(text);
  if (us !== null) {
    const yRaw = us[3] ?? '';
    const year = yRaw.length === 2 ? 2000 + Number(yRaw) : Number(yRaw);
    const valid = toValidIsoDate(year, Number(us[1]), Number(us[2]));
    if (valid !== null) return valid;
  }

  // 5. Compact MMDDYYYY or YYYYMMDD
  const compactYmd = /(?<!\d)(20\d{2})(\d{2})(\d{2})(?!\d)/u.exec(text);
  if (compactYmd !== null) {
    const valid = toValidIsoDate(
      Number(compactYmd[1]),
      Number(compactYmd[2]),
      Number(compactYmd[3]),
    );
    if (valid !== null) return valid;
  }
  const compactMdy = /(?<!\d)(\d{2})(\d{2})(20\d{2})(?!\d)/u.exec(text);
  if (compactMdy !== null) {
    const valid = toValidIsoDate(
      Number(compactMdy[3]),
      Number(compactMdy[1]),
      Number(compactMdy[2]),
    );
    if (valid !== null) return valid;
  }

  return null;
}

/**
 * Enforces strict election-date pinning: when `expectedElectionDate` is set, rejects payloads
 * whose date-stamped election date is missing or differs (preventing April 2027 local election
 * rotations on `pollresults.net` from ever overwriting November 2026 county winners).
 */
export function assertIlElectionDateMatch(
  source: string,
  actualDate: string | null,
  expectedDate: string | null | undefined,
): void {
  if (expectedDate === undefined || expectedDate === null || expectedDate === '') return;
  if (actualDate === null) {
    throw new ResultsFormatError(
      source,
      `election payload lacks a date-stamped election date (expected ${expectedDate})`,
    );
  }
  if (actualDate !== expectedDate) {
    throw new ResultsFormatError(
      source,
      `election date mismatch: payload is for ${actualDate}, expected ${expectedDate}`,
    );
  }
}

/**
 * Evaluates whether an Illinois county results payload can be treated as official/certified.
 *
 * Rules:
 *  1. Any explicit unofficial/preliminary/test/election-night banner ALWAYS fails (`explicit_unofficial`).
 *  2. If `expectedElectionDate` is given and the payload's date is missing or differs, fails (`date_mismatch`).
 *  3. Explicit official/certified/canvass wording passes (`explicit_official`).
 *  4. For vendors that hardcode `Final: false` even after county canvass (all 33 `pollresults.net`
 *     counties) or omit the word "official" (Platinum/county summaries), post-canvass provenance
 *     passes ONLY when:
 *       - `allowPostCanvassProvenance` is true
 *       - the payload carries a valid date-stamped election date
 *       - `observedDate` (fetch/verification date) is on or after `electionDate + 21 days`
 *       - if precinct counts are reported, 100% of precincts have reported.
 *     Live tallies observed before the 21-day canvass cutoff are NEVER marked official (`pending_canvass`).
 */
export function evaluateIlCountyCertification(input: {
  readonly electionDate: string | null;
  readonly expectedElectionDate?: string | null;
  readonly observedDate?: string | null;
  readonly statusText?: string | null;
  readonly vendorFinalFlag?: boolean | null;
  readonly precinctsReported?: number | null;
  readonly totalPrecincts?: number | null;
  readonly allowPostCanvassProvenance?: boolean;
}): IlCountyCertification {
  const electionDate =
    input.electionDate !== null && /^\d{4}-\d{2}-\d{2}$/u.test(input.electionDate)
      ? input.electionDate
      : null;
  const observedDate =
    input.observedDate !== undefined &&
    input.observedDate !== null &&
    /^\d{4}-\d{2}-\d{2}$/u.test(input.observedDate)
      ? input.observedDate
      : null;
  const canvassDate = electionDate !== null ? addDays(electionDate, IL_COUNTY_CANVASS_DAYS) : null;
  const vendorFinalFlag = input.vendorFinalFlag ?? null;
  const status = cleanCell(input.statusText ?? '');

  if (status !== '' && UNOFFICIAL_TEXT_RE.test(status)) {
    return {
      isOfficial: false,
      reason: 'explicit_unofficial',
      electionDate,
      canvassDate,
      observedDate,
      vendorFinalFlag,
    };
  }

  if (
    input.expectedElectionDate !== undefined &&
    input.expectedElectionDate !== null &&
    input.expectedElectionDate !== '' &&
    electionDate !== input.expectedElectionDate
  ) {
    return {
      isOfficial: false,
      reason: 'date_mismatch',
      electionDate,
      canvassDate,
      observedDate,
      vendorFinalFlag,
    };
  }

  if (status !== '' && OFFICIAL_TEXT_RE.test(status)) {
    return {
      isOfficial: true,
      reason: 'explicit_official',
      electionDate,
      canvassDate,
      observedDate,
      vendorFinalFlag,
    };
  }

  if (input.allowPostCanvassProvenance === true && electionDate !== null && canvassDate !== null) {
    const totalPcts = input.totalPrecincts ?? null;
    const reportedPcts = input.precinctsReported ?? null;
    if (totalPcts !== null && totalPcts > 0 && reportedPcts !== null && reportedPcts < totalPcts) {
      return {
        isOfficial: false,
        reason: 'incomplete_precincts',
        electionDate,
        canvassDate,
        observedDate,
        vendorFinalFlag,
      };
    }
    if (observedDate !== null && observedDate >= canvassDate) {
      return {
        isOfficial: true,
        reason: 'post_canvass_provenance',
        electionDate,
        canvassDate,
        observedDate,
        vendorFinalFlag,
      };
    }
    if (observedDate !== null && observedDate < canvassDate) {
      return {
        isOfficial: false,
        reason: 'pending_canvass',
        electionDate,
        canvassDate,
        observedDate,
        vendorFinalFlag,
      };
    }
  }

  return {
    isOfficial: false,
    reason: 'missing_provenance',
    electionDate,
    canvassDate,
    observedDate,
    vendorFinalFlag,
  };
}

// --- 80-County Illinois Registry (33 pollresults.net + 47 additional counties) -------------------

/** All 33 Illinois counties served by `pollresults.net` (`Home/ElectionData` JSON). */
export const IL_POLLRESULTS_COUNTIES: readonly IlCountySourceEntry[] = Object.freeze([
  {
    fips: '17005',
    county: 'Bond County',
    censusKey: 'census:162120',
    platform: 'pollresults',
    url: 'https://il-bond.pollresults.net/Home/ElectionData',
  },
  {
    fips: '17007',
    county: 'Boone County',
    censusKey: 'census:201613',
    platform: 'pollresults',
    url: 'https://il-boone.pollresults.net/Home/ElectionData',
  },
  {
    fips: '17011',
    county: 'Bureau County',
    censusKey: 'census:162121',
    platform: 'pollresults',
    url: 'https://il-bureau.pollresults.net/Home/ElectionData',
  },
  {
    fips: '17015',
    county: 'Carroll County',
    censusKey: 'census:124837',
    platform: 'pollresults',
    url: 'https://il-carroll.pollresults.net/Home/ElectionData',
  },
  {
    fips: '17021',
    county: 'Christian County',
    censusKey: 'census:162124',
    platform: 'pollresults',
    url: 'https://il-christian.pollresults.net/Home/ElectionData',
  },
  {
    fips: '17023',
    county: 'Clark County',
    censusKey: 'census:124838',
    platform: 'pollresults',
    url: 'https://il-clark.pollresults.net/Home/ElectionData',
  },
  {
    fips: '17025',
    county: 'Clay County',
    censusKey: 'census:162125',
    platform: 'pollresults',
    url: 'https://il-clay.pollresults.net/Home/ElectionData',
  },
  {
    fips: '17029',
    county: 'Coles County',
    censusKey: 'census:124839',
    platform: 'pollresults',
    url: 'https://il-coles.pollresults.net/Home/ElectionData',
  },
  {
    fips: '17033',
    county: 'Crawford County',
    censusKey: 'census:162127',
    platform: 'pollresults',
    url: 'https://il-crawford.pollresults.net/Home/ElectionData',
  },
  {
    fips: '17039',
    county: 'De Witt County',
    censusKey: 'census:162129',
    platform: 'pollresults',
    url: 'https://il-dewitt.pollresults.net/Home/ElectionData',
  },
  {
    fips: '17041',
    county: 'Douglas County',
    censusKey: 'census:162130',
    platform: 'pollresults',
    url: 'https://il-douglas.pollresults.net/Home/ElectionData',
  },
  {
    fips: '17045',
    county: 'Edgar County',
    censusKey: 'census:124841',
    platform: 'pollresults',
    url: 'https://il-edgar.pollresults.net/Home/ElectionData',
  },
  {
    fips: '17053',
    county: 'Ford County',
    censusKey: 'census:162133',
    platform: 'pollresults',
    url: 'https://il-ford.pollresults.net/Home/ElectionData',
  },
  {
    fips: '17069',
    county: 'Hardin County',
    censusKey: 'census:162137',
    platform: 'pollresults',
    url: 'https://il-hardin.pollresults.net/Home/ElectionData',
  },
  {
    fips: '17091',
    county: 'Kankakee County',
    censusKey: 'census:162142',
    platform: 'pollresults',
    url: 'https://il-kankakee.pollresults.net/Home/ElectionData',
  },
  {
    fips: '17103',
    county: 'Lee County',
    censusKey: 'census:201615',
    platform: 'pollresults',
    url: 'https://il-lee.pollresults.net/Home/ElectionData',
  },
  {
    fips: '17105',
    county: 'Livingston County',
    censusKey: 'census:162145',
    platform: 'pollresults',
    url: 'https://il-livingston.pollresults.net/Home/ElectionData',
  },
  {
    fips: '17107',
    county: 'Logan County',
    censusKey: 'census:162146',
    platform: 'pollresults',
    url: 'https://il-logan.pollresults.net/Home/ElectionData',
  },
  {
    fips: '17115',
    county: 'Macon County',
    censusKey: 'census:194546',
    platform: 'pollresults',
    url: 'https://il-macon.pollresults.net/Home/ElectionData',
  },
  {
    fips: '17117',
    county: 'Macoupin County',
    censusKey: 'census:162148',
    platform: 'pollresults',
    url: 'https://il-macoupin.pollresults.net/Home/ElectionData',
  },
  {
    fips: '17123',
    county: 'Marshall County',
    censusKey: 'census:162150',
    platform: 'pollresults',
    url: 'https://il-marshall.pollresults.net/Home/ElectionData',
  },
  {
    fips: '17125',
    county: 'Mason County',
    censusKey: 'census:194542',
    platform: 'pollresults',
    url: 'https://il-mason.pollresults.net/Home/ElectionData',
  },
  {
    fips: '17131',
    county: 'Mercer County',
    censusKey: 'census:162152',
    platform: 'pollresults',
    url: 'https://il-mercer.pollresults.net/Home/ElectionData',
  },
  {
    fips: '17135',
    county: 'Montgomery County',
    censusKey: 'census:194544',
    platform: 'pollresults',
    url: 'https://il-montgomery.pollresults.net/Home/ElectionData',
  },
  {
    fips: '17139',
    county: 'Moultrie County',
    censusKey: 'census:162154',
    platform: 'pollresults',
    url: 'https://il-moultrie.pollresults.net/Home/ElectionData',
  },
  {
    fips: '17141',
    county: 'Ogle County',
    censusKey: 'census:162155',
    platform: 'pollresults',
    url: 'https://il-ogle.pollresults.net/Home/ElectionData',
  },
  {
    fips: '17147',
    county: 'Piatt County',
    censusKey: 'census:102553',
    platform: 'pollresults',
    url: 'https://il-piatt.pollresults.net/Home/ElectionData',
  },
  {
    fips: '17155',
    county: 'Putnam County',
    censusKey: 'census:162159',
    platform: 'pollresults',
    url: 'https://il-putnam.pollresults.net/Home/ElectionData',
  },
  {
    fips: '17173',
    county: 'Shelby County',
    censusKey: 'census:184901',
    platform: 'pollresults',
    url: 'https://il-shelby.pollresults.net/Home/ElectionData',
  },
  {
    fips: '17177',
    county: 'Stephenson County',
    censusKey: 'census:204264',
    platform: 'pollresults',
    url: 'https://il-stephenson.pollresults.net/Home/ElectionData',
  },
  {
    fips: '17179',
    county: 'Tazewell County',
    censusKey: 'census:162164',
    platform: 'pollresults',
    url: 'https://il-tazewell.pollresults.net/Home/ElectionData',
  },
  {
    fips: '17183',
    county: 'Vermilion County',
    censusKey: 'census:102555',
    platform: 'pollresults',
    url: 'https://il-vermilion.pollresults.net/Home/ElectionData',
  },
  {
    fips: '17195',
    county: 'Whiteside County',
    censusKey: 'census:162168',
    platform: 'pollresults',
    url: 'https://il-whiteside.pollresults.net/Home/ElectionData',
  },
]);

/** 47 additional Illinois counties outside `pollresults.net` (GBS, Platinum, Clarity, Hart, PCL/EL45A, county sites). */
export const IL_ADDITIONAL_COUNTIES: readonly IlCountySourceEntry[] = Object.freeze([
  // --- GBS Vote (13 counties) ---
  {
    fips: '17017',
    county: 'Cass County',
    censusKey: 'census:184897',
    platform: 'gbs',
    gbsSlug: 'cass',
    url: 'https://cass.results.gbsvote.com/results/cass/manifest.json',
  },
  {
    fips: '17035',
    county: 'Cumberland County',
    censusKey: 'census:162128',
    platform: 'gbs',
    gbsSlug: 'cumberland',
    url: 'https://cumberland.results.gbsvote.com/results/cumberland/manifest.json',
  },
  {
    fips: '17057',
    county: 'Fulton County',
    censusKey: 'census:102548',
    platform: 'gbs',
    gbsSlug: 'fulton',
    url: 'https://fulton.results.gbsvote.com/results/fulton/manifest.json',
  },
  {
    fips: '17061',
    county: 'Greene County',
    censusKey: 'census:162135',
    platform: 'gbs',
    gbsSlug: 'greene',
    url: 'https://greene.results.gbsvote.com/results/greene/manifest.json',
  },
  {
    fips: '17063',
    county: 'Grundy County',
    censusKey: 'census:124842',
    platform: 'gbs',
    gbsSlug: 'grundy',
    url: 'https://grundy.results.gbsvote.com/results/grundy/manifest.json',
  },
  {
    fips: '17079',
    county: 'Jasper County',
    censusKey: 'census:102549',
    platform: 'gbs',
    gbsSlug: 'jasper',
    url: 'https://jasper.results.gbsvote.com/results/jasper/manifest.json',
  },
  {
    fips: '17087',
    county: 'Johnson County',
    censusKey: 'census:124844',
    platform: 'gbs',
    gbsSlug: 'johnson',
    url: 'https://johnson.results.gbsvote.com/results/johnson/manifest.json',
  },
  {
    fips: '17095',
    county: 'Knox County',
    censusKey: 'census:124845',
    platform: 'gbs',
    gbsSlug: 'knox',
    url: 'https://knox.results.gbsvote.com/results/knox/manifest.json',
  },
  {
    fips: '17137',
    county: 'Morgan County',
    censusKey: 'census:162153',
    platform: 'gbs',
    gbsSlug: 'morgan',
    url: 'https://morgan.results.gbsvote.com/results/morgan/manifest.json',
  },
  {
    fips: '17145',
    county: 'Perry County',
    censusKey: 'census:204263',
    platform: 'gbs',
    gbsSlug: 'perry',
    url: 'https://perry.results.gbsvote.com/results/perry/manifest.json',
  },
  {
    fips: '17171',
    county: 'Scott County',
    censusKey: 'census:189912',
    platform: 'gbs',
    gbsSlug: 'scott',
    url: 'https://scott.results.gbsvote.com/results/scott/manifest.json',
  },
  {
    fips: '17187',
    county: 'Warren County',
    censusKey: 'census:207766',
    platform: 'gbs',
    gbsSlug: 'warren',
    url: 'https://warren.results.gbsvote.com/results/warren/manifest.json',
  },
  {
    fips: '17189',
    county: 'Washington County',
    censusKey: 'census:162166',
    platform: 'gbs',
    gbsSlug: 'washington',
    url: 'https://washington.results.gbsvote.com/results/washington/manifest.json',
  },
  // --- Platinum Technology Resource (9 counties) ---
  {
    fips: '17027',
    county: 'Clinton County',
    censusKey: 'census:162126',
    platform: 'platinum',
    platinumCountyId: 10,
    url: 'https://platinumelectionresults.com/reports/summary/10',
  },
  {
    fips: '17055',
    county: 'Franklin County',
    censusKey: 'census:189910',
    platform: 'platinum',
    platinumCountyId: 21,
    url: 'https://platinumelectionresults.com/reports/summary/21',
  },
  {
    fips: '17073',
    county: 'Henry County',
    censusKey: 'census:204261',
    platform: 'platinum',
    platinumCountyId: 76,
    url: 'https://platinumelectionresults.com/reports/summary/76',
  },
  {
    fips: '17121',
    county: 'Marion County',
    censusKey: 'census:204262',
    platform: 'platinum',
    platinumCountyId: 18,
    url: 'https://platinumelectionresults.com/reports/summary/18',
  },
  {
    fips: '17149',
    county: 'Pike County',
    censusKey: 'census:162157',
    platform: 'platinum',
    platinumCountyId: 103,
    url: 'https://platinumelectionresults.com/reports/summary/103',
  },
  {
    fips: '17157',
    county: 'Randolph County',
    censusKey: 'census:162160',
    platform: 'platinum',
    platinumCountyId: 13,
    url: 'https://platinumelectionresults.com/reports/summary/13',
  },
  {
    fips: '17163',
    county: 'St. Clair County',
    censusKey: 'census:162161',
    platform: 'platinum',
    url: 'https://stclair.platinumelectionresults.com/history/reports/summary/',
  },
  {
    fips: '17181',
    county: 'Union County',
    censusKey: 'census:162165',
    platform: 'platinum',
    platinumCountyId: 16,
    url: 'https://platinumelectionresults.com/reports/summary/16',
  },
  {
    fips: '17191',
    county: 'Wayne County',
    censusKey: 'census:162167',
    platform: 'platinum',
    platinumCountyId: 14,
    url: 'https://platinumelectionresults.com/reports/summary/14',
  },
  // --- Clarity county portals outside Sangamon (5 counties) ---
  {
    fips: '17043',
    county: 'DuPage County',
    censusKey: 'census:201614',
    platform: 'clarity',
    url: 'https://results.enr.clarityelections.com/IL/DuPage/',
  },
  {
    fips: '17119',
    county: 'Madison County',
    censusKey: 'census:162149',
    platform: 'clarity',
    url: 'https://results.enr.clarityelections.com/IL/Madison/',
  },
  {
    fips: '17111',
    county: 'McHenry County',
    censusKey: 'census:162147',
    platform: 'clarity',
    url: 'https://results.enr.clarityelections.com/IL/McHenry/',
  },
  {
    fips: '17197',
    county: 'Will County',
    censusKey: 'census:102556',
    platform: 'clarity',
    url: 'https://results.enr.clarityelections.com/IL/Will/',
  },
  {
    fips: '17201',
    county: 'Winnebago County',
    censusKey: 'census:162169',
    platform: 'clarity',
    url: 'https://results.enr.clarityelections.com/IL/Winnebago/',
  },
  // --- Hart InterCivic cumulative summary counties (2 counties) ---
  {
    fips: '17075',
    county: 'Iroquois County',
    censusKey: 'census:211997',
    platform: 'hart',
    url: 'https://iroquoiscountyil.gov/elections/2026-general-election-results',
  },
  {
    fips: '17193',
    county: 'White County',
    censusKey: 'census:124851',
    platform: 'hart',
    url: 'https://www.whitecounty-il.gov/elections925f89e8',
  },
  // --- Calhoun PCL printer file ending in `.pdf` (1 county) ---
  {
    fips: '17013',
    county: 'Calhoun County',
    censusKey: 'census:162122',
    platform: 'pcl-el45a',
    url: 'https://www.calhouncountyil.gov/departments/county-clerk-and-recorder/elections/',
  },
  // --- County PDF summaries & file stores (5 counties) ---
  {
    fips: '17009',
    county: 'Brown County',
    censusKey: 'census:124836',
    platform: 'county-pdf',
    url: 'https://www.browncoil.org/wp-content/uploads/2026/11/Election-Summary-Report-November-2026.pdf',
  },
  {
    fips: '17127',
    county: 'Massac County',
    censusKey: 'census:124847',
    platform: 'county-pdf',
    url: 'https://massaccountyil.gov/wp-content/uploads/2026/03/3.17.26.pdf',
  },
  {
    fips: '17113',
    county: 'McLean County',
    censusKey: 'census:189911',
    platform: 'county-pdf',
    url: 'https://www.mcleancountyil.gov/DocumentCenter/View/25335/2023-Official-Precinct-Results',
  },
  {
    fips: '17153',
    county: 'Pulaski County',
    censusKey: 'census:124848',
    platform: 'county-pdf',
    url: 'https://pulaskicountyil.net/uploads/3/4/5/7/34577077/summary_unofficial_11032026.pdf',
  },
  {
    fips: '17169',
    county: 'Schuyler County',
    censusKey: 'census:207765',
    platform: 'county-pdf',
    url: 'https://www.elections.schuyler.il.us/results-2.pdf',
  },
  // --- County result index pages (12 counties) ---
  {
    fips: '17001',
    county: 'Adams County',
    censusKey: 'census:194541',
    platform: 'county-page',
    platinumCountyId: 54,
    url: 'https://www.adamscountyil.gov/public-records/election-results/',
  },
  {
    fips: '17031',
    county: 'Cook County',
    censusKey: 'census:102545',
    platform: 'county-page',
    url: 'https://www.cookcountyclerkil.gov/elections/results-and-election-data',
  },
  {
    fips: '17049',
    county: 'Effingham County',
    censusKey: 'census:162132',
    platform: 'county-page',
    url: 'https://effinghamcountyil.gov/county-clerk/elections/election-results/',
  },
  {
    fips: '17065',
    county: 'Hamilton County',
    censusKey: 'census:162136',
    platform: 'county-page',
    url: 'https://www.hamiltoncountyil.gov/news/11-03-2026-general-election-official-results-summary-by-precinct',
  },
  {
    fips: '17067',
    county: 'Hancock County',
    censusKey: 'census:184898',
    platform: 'county-page',
    url: 'https://electionstats.hancockcounty-il.gov',
  },
  {
    fips: '17077',
    county: 'Jackson County',
    censusKey: 'census:162139',
    platform: 'county-page',
    url: 'https://www.jacksoncounty-il.gov/370/Election-Results',
  },
  {
    fips: '17083',
    county: 'Jersey County',
    censusKey: 'census:162140',
    platform: 'county-page',
    url: 'https://jerseycountyclerk-il.gov/elections/prior-years-election-results/',
  },
  {
    fips: '17089',
    county: 'Kane County',
    censusKey: 'census:102550',
    platform: 'county-page',
    url: 'https://electionresults.kanecountyil.gov/',
  },
  {
    fips: '17099',
    county: 'LaSalle County',
    censusKey: 'census:193181',
    platform: 'county-page',
    url: 'https://lasallecountyil.gov/',
  },
  {
    fips: '17133',
    county: 'Monroe County',
    censusKey: 'census:102552',
    platform: 'county-page',
    url: 'https://monroecountyil.gov/departments/county-clerk-and-recording/elections/',
  },
  {
    fips: '17161',
    county: 'Rock Island County',
    censusKey: 'census:102554',
    platform: 'county-page',
    url: 'https://www.rockislandcountyil.gov/272/Previous-Election-Results',
  },
  {
    fips: '17175',
    county: 'Stark County',
    censusKey: 'census:162163',
    platform: 'county-page',
    url: 'https://www.starkco.illinois.gov/elections/election-results',
  },
]);

/** All 80 Illinois counties covered by the regional ENR & county results reader. */
export const IL_COUNTY_SOURCES: readonly IlCountySourceEntry[] = Object.freeze([
  ...IL_POLLRESULTS_COUNTIES,
  ...IL_ADDITIONAL_COUNTIES,
]);

/** Illinois county hosts known to refuse automated fetches (HTTP 403 / challenge); skipped gracefully. */
export const IL_REFUSING_COUNTIES: readonly IlRefusingCounty[] = Object.freeze([
  { fips: '17097', county: 'Lake County', reason: 'refused_http_403' },
  { fips: '17019', county: 'Champaign County', reason: 'refused_http_403' },
  { fips: '17093', county: 'Kendall County', reason: 'refused_http_403' },
]);

const COUNTY_BY_FIPS = new Map<string, IlCountySourceEntry>(
  IL_COUNTY_SOURCES.map((entry) => [entry.fips, entry]),
);

const COUNTY_BY_HOST = new Map<string, IlCountySourceEntry>();
for (const entry of IL_COUNTY_SOURCES) {
  try {
    const parsed = new URL(entry.url);
    const host = parsed.hostname.toLowerCase();
    // Skip shared multi-county hosts (`platinumelectionresults.com`, `results.enr.clarityelections.com`).
    if (host !== 'platinumelectionresults.com' && host !== 'results.enr.clarityelections.com') {
      COUNTY_BY_HOST.set(host, entry);
    }
  } catch {
    // Ignore malformed entries (none expected).
  }
}

const COUNTY_BY_PLATINUM_ID = new Map<number, IlCountySourceEntry>(
  IL_COUNTY_SOURCES.flatMap((entry) =>
    entry.platinumCountyId === undefined ? [] : [[entry.platinumCountyId, entry] as const],
  ),
);

/** Resolves an Illinois county source entry from a stored export's object key, URL, or FIPS prefix. */
export function findIlCountySource(hint: {
  readonly fips?: string | null;
  readonly url?: string | null;
  readonly objectKey?: string | null;
}): IlCountySourceEntry | null {
  if (hint.fips !== undefined && hint.fips !== null) {
    const direct = COUNTY_BY_FIPS.get(hint.fips);
    if (direct !== undefined) return direct;
  }
  if (hint.objectKey !== undefined && hint.objectKey !== null) {
    const base = hint.objectKey.split('/').at(-1) ?? '';
    const fipsMatch = /^(17\d{3})-/u.exec(base)?.[1];
    if (fipsMatch !== undefined) {
      const byKey = COUNTY_BY_FIPS.get(fipsMatch);
      if (byKey !== undefined) return byKey;
    }
  }
  if (hint.url !== undefined && hint.url !== null) {
    try {
      const parsed = new URL(hint.url);
      const host = parsed.hostname.toLowerCase();
      const byHost = COUNTY_BY_HOST.get(host);
      if (byHost !== undefined) return byHost;
      if (host === 'platinumelectionresults.com') {
        const idMatch =
          /\/(?:reports\/summary|turnouts\/county|history\/reports\/summary\/[^/]+)\/(\d+)\b/iu.exec(
            parsed.pathname,
          )?.[1];
        if (idMatch !== undefined) {
          const byId = COUNTY_BY_PLATINUM_ID.get(Number(idMatch));
          if (byId !== undefined) return byId;
        }
      }
      if (host === 'results.enr.clarityelections.com') {
        const slug = /^\/IL\/([^/]+)\//iu.exec(parsed.pathname)?.[1]?.toLowerCase();
        if (slug !== undefined) {
          const match = IL_COUNTY_SOURCES.find(
            (entry) =>
              entry.platform === 'clarity' &&
              entry.county
                .toLowerCase()
                .replace(/\s+county$/u, '')
                .replace(/[^a-z]/gu, '') === slug.replace(/[^a-z]/gu, ''),
          );
          if (match !== undefined) return match;
        }
      }
    } catch {
      return null;
    }
  }
  return null;
}

// --- Calhoun County PCL Printer Stream (`.pdf` extension) / ES&S EL45A Parser --------------------

const ESC = String.fromCharCode(0x1b);
const PCL_ESCAPE_START_RE = new RegExp(`${ESC}%-12345X|@PJL\\b|${ESC}[E(&*]`, 'u');
const PCL_ESCAPE_SEQ_RE = new RegExp(
  `${ESC}(?:\\[[\\d;?]*[A-Za-z]|%-?\\d+X|[()*&][^A-Za-z]*[A-Za-z]|[^A-Z\\r\\n]*[A-Z])`,
  'gu',
);

function stripNonPrintableControlChars(line: string): string {
  let out = '';
  for (let i = 0; i < line.length; i += 1) {
    const code = line.charCodeAt(i);
    if (code >= 0x20 || code === 0x09) {
      out += line[i] ?? '';
    }
  }
  return out.trim();
}

/**
 * True when bytes represent an HP PCL printer stream (such as Calhoun County's EL45A file saved
 * with a `.pdf` filename) rather than a binary PDF document.
 */
export function isPclPrinterPayload(raw: Uint8Array | string): boolean {
  const sample =
    typeof raw === 'string'
      ? raw.slice(0, 4096)
      : decodeText(raw.subarray(0, Math.min(raw.byteLength, 4096)));
  if (sample.trimStart().startsWith('%PDF-')) return false;
  return PCL_ESCAPE_START_RE.test(sample);
}

/** Strips HP PCL escape codes and `@PJL` headers from a printer-stream file, leaving readable lines. */
export function stripPclEscapeCodes(raw: Uint8Array | string): string {
  const text = typeof raw === 'string' ? stripBom(raw) : decodeText(raw);
  return text
    .replace(/\r\n/gu, '\n')
    .replace(/\f/gu, '\n')
    .replace(PCL_ESCAPE_SEQ_RE, '')
    .split('\n')
    .filter((line) => !/^\s*@PJL\b/iu.test(line))
    .join('\n');
}

const EL45A_CANDIDATE_LINE_RE =
  /^(?<name>[A-Za-z][^.\t]*?(?:\([A-Za-z0-9 .'-]+\))?)\s*(?:\.\s*){2,}\s*(?<votes>[\d,]+)(?:\s+(?:\d{1,3}(?:\.\d{1,2})?|\.\d{1,2})%?)?$/u;
const EL45A_SPACED_CANDIDATE_RE =
  /^(?<name>[A-Za-z][A-Za-z0-9 .,'&/-]{1,80}?)\s{3,}(?<votes>[\d,]+)(?:\s+(?:\d{1,3}(?:\.\d{1,2})?|\.\d{1,2})%?)?$/u;
const EL45A_RUN_HEADER_RE =
  /^(?:RUN\s+DATE|REPORT-EL45A|SUMMARY\s+REPT|PAGE\s+\d|PRECINCTS?\s+COUNTED|REGISTERED\s+VOTERS|BALLOTS?\s+CAST|VOTER\s+TURNOUT|TOTAL\s+VOTES|VOTES\s+PERCENT)/iu;
const EL45A_STATUS_LINE_RE =
  /\b(?:OFFICIAL|UNOFFICIAL|PRELIMINARY|CERTIFIED|FINAL\s+RESULTS?|CANVASS|GENERAL\s+ELECTION|CONSOLIDATED\s+ELECTION)\b/iu;

/**
 * Parses an ES&S EL45A `SUMMARY REPT` plain-text or HP PCL printer file (including Calhoun
 * County's PCL stream stored with a `.pdf` filename) into canonical `ContestTally` rows.
 */
export function parseEl45aPrinterReport(
  raw: Uint8Array | string,
  opts: IlCountyFormatParseOptions = {},
): IlCountyFormatResult {
  const source = 'il-pcl-el45a';
  const cleanedText = stripPclEscapeCodes(raw);
  const lines = cleanedText
    .split('\n')
    .map(stripNonPrintableControlChars)
    .filter((line) => line !== '');

  if (lines.length === 0) {
    throw new ResultsFormatError(source, 'EL45A printer report contains no readable text');
  }

  const headerSample = lines.slice(0, 25).join(' ');
  const electionDate = extractIlElectionDate(headerSample);
  assertIlElectionDateMatch(source, electionDate, opts.expectedElectionDate);

  const electionName =
    lines
      .slice(0, 15)
      .find((line) => /\b(?:general|primary|consolidated|special)\s+election\b/iu.test(line)) ??
    null;

  const countyFromHeader =
    lines
      .slice(0, 12)
      .map((line) => /\b([A-Za-z][A-Za-z .'-]{1,40}\s+County)\b/iu.exec(line)?.[1] ?? null)
      .find((c): c is string => c !== null) ?? null;
  const jurisdiction = opts.jurisdiction ?? countyFromHeader;

  const statusLines = lines.slice(0, 20).filter((line) => EL45A_STATUS_LINE_RE.test(line));
  const statusText = statusLines.join(' ') || null;

  const certification = evaluateIlCountyCertification({
    electionDate,
    ...(opts.expectedElectionDate === undefined
      ? {}
      : { expectedElectionDate: opts.expectedElectionDate }),
    ...(opts.observedDate === undefined ? {} : { observedDate: opts.observedDate }),
    statusText,
    allowPostCanvassProvenance: opts.allowPostCanvassProvenance ?? true,
  });

  if (opts.requireOfficial === true && !certification.isOfficial) {
    throw new ResultsFormatError(
      source,
      `EL45A report rejected: certification failed (${certification.reason})`,
    );
  }

  type OpenEl45aContest = {
    readonly title: string;
    readonly magnitude: number;
    readonly candidates: {
      name: string;
      partyText: string | null;
      votes: number;
      writeIn: boolean;
    }[];
    writeInTotal: number;
    readonly rawChoices: Set<string>;
  };

  const parsedContests: OpenEl45aContest[] = [];
  let current: OpenEl45aContest | null = null;
  let prevHeading = '';

  for (const line of lines) {
    const vfMatch =
      /^\(VOTE\s+FOR\)\s+(\d{1,3})\b/iu.exec(line) ?? /^VOTE\s+FOR\s*:?\s*(\d{1,3})\b/iu.exec(line);
    if (vfMatch?.[1] !== undefined) {
      const mag = Number(vfMatch[1]);
      if (prevHeading !== '' && mag > 0) {
        current = {
          title: cleanCell(prevHeading),
          magnitude: mag,
          candidates: [],
          writeInTotal: 0,
          rawChoices: new Set(),
        };
        parsedContests.push(current);
      }
      continue;
    }

    if (EL45A_RUN_HEADER_RE.test(line) || /^[-=_]{4,}$/u.test(line)) {
      continue;
    }

    if (current !== null) {
      const candMatch = EL45A_CANDIDATE_LINE_RE.exec(line) ?? EL45A_SPACED_CANDIDATE_RE.exec(line);
      if (candMatch?.groups !== undefined) {
        const rawName = cleanCell(candMatch.groups['name'] ?? '')
          .replace(/\.+$/u, '')
          .trim();
        const votes = countCell(source, (candMatch.groups['votes'] ?? '').replace(/,/gu, ''));
        if (rawName !== '' && votes !== null) {
          if (PLACEHOLDER_CANDIDATE_RE.test(rawName)) {
            continue;
          }
          current.rawChoices.add(rawName);
          if (AGGREGATE_WRITEIN_RE.test(rawName)) {
            current.writeInTotal += votes;
            continue;
          }
          let name = rawName;
          let partyText: string | null = null;
          let writeIn = false;
          const wiMatch = NAMED_WRITEIN_RE.exec(name);
          if (wiMatch?.[1] !== undefined) {
            name = cleanCell(wiMatch[1]);
            writeIn = true;
          }
          const partyMatch = CANDIDATE_PARTY_PAREN_RE.exec(name);
          if (partyMatch?.[1] !== undefined && partyMatch[2] !== undefined) {
            name = cleanCell(partyMatch[1]);
            partyText = cleanCell(partyMatch[2]);
          }
          if (name === '' || PLACEHOLDER_CANDIDATE_RE.test(name) || looksPersonal(name)) {
            continue;
          }
          current.candidates.push({ name, partyText, votes, writeIn });
          continue;
        }
      }
    }

    // Track non-parenthesized heading lines for the next `(VOTE FOR) N` block.
    if (
      !line.startsWith('(') &&
      !/^\d/.test(line) &&
      !EL45A_STATUS_LINE_RE.test(line) &&
      !looksPersonal(line)
    ) {
      prevHeading = line;
    }
  }

  const tallies: ContestTally[] = [];
  for (const contest of parsedContests) {
    if (QUESTION_TITLE_RE.test(contest.title)) continue;
    const rawChoices = [...contest.rawChoices];
    if (rawChoices.length > 0 && rawChoices.every((choice) => QUESTION_CHOICES_RE.test(choice))) {
      continue;
    }
    const acc = new ContestAccumulator(contest.title, {
      districtText: null,
      partyText: null,
      electionLabel: electionName,
    });
    for (const cand of contest.candidates) {
      acc.add({
        choice: cand.name,
        namedWriteIn: cand.writeIn ? cand.name : null,
        partyText: cand.partyText,
        votes: cand.votes,
        place: jurisdiction,
        magnitude: contest.magnitude,
      });
    }
    if (contest.writeInTotal > 0) {
      acc.add({
        choice: 'WRITE-IN',
        namedWriteIn: null,
        partyText: null,
        votes: contest.writeInTotal,
        place: jurisdiction,
        magnitude: contest.magnitude,
      });
    }
    const tally = acc.tally(source, jurisdiction);
    if (tally.candidates.length > 0 || tally.writeInTotal > 0) {
      tallies.push(tally);
    }
  }

  if (tallies.length === 0) {
    throw new ResultsFormatError(source, 'EL45A printer report contains no parseable contests');
  }

  return {
    platform: 'pcl-el45a',
    electionName,
    electionDate,
    jurisdiction,
    statusText,
    isOfficial: certification.isOfficial,
    certification,
    verifiedContests: tallies.length,
    mismatchedContests: 0,
    tallies: sortTallies(tallies),
  };
}

// --- Iroquois / White County Hart InterCivic Cumulative Report Parser ----------------------------

function parseStrictVoteNumber(source: string, raw: string): number | null {
  const cleaned = cleanCell(raw).replace(/,/gu, '');
  if (!/^\d{1,12}$/u.test(cleaned)) return null;
  return countCell(source, cleaned);
}

/**
 * Parses a Hart InterCivic cumulative summary page (HTML tables such as Iroquois County's
 * `/elections/2026-general-election-results` or White County's cumulative summary text) into
 * canonical `ContestTally` rows with `Cast Votes` arithmetic verification.
 */
export function parseIlHartCumulative(
  raw: Uint8Array | string,
  opts: IlCountyFormatParseOptions = {},
): IlCountyFormatResult {
  const source = 'il-hart-cumulative';
  const text = (typeof raw === 'string' ? stripBom(raw) : decodeText(raw)).trim();
  if (text === '') {
    throw new ResultsFormatError(source, 'Hart cumulative report is empty');
  }

  const looksHtml = /<(?:html|body|table|div|section|h1|h2|h3)\b/iu.test(text);
  if (looksHtml) {
    return parseHartCumulativeHtml(source, text, opts);
  }
  return parseHartCumulativeText(source, text, opts);
}

function parseHartCumulativeHtml(
  source: string,
  html: string,
  opts: IlCountyFormatParseOptions,
): IlCountyFormatResult {
  const $ = load(html);
  const headerText = cleanCell($('header, .report-header, .election-header, h1, h2').text());
  const fullSample = cleanCell($('body').text()).slice(0, 3000);

  const electionName =
    cleanCell($('[data-election-name], .election-title, .election-name, h1').first().text()) ||
    null;
  const electionDate =
    extractIlElectionDate($('[data-election-date], .election-date').first().text()) ??
    extractIlElectionDate(electionName) ??
    extractIlElectionDate(headerText) ??
    extractIlElectionDate(fullSample);
  assertIlElectionDateMatch(source, electionDate, opts.expectedElectionDate);

  const jurisdiction =
    opts.jurisdiction ??
    (cleanCell($('[data-county], .county-name, .jurisdiction').first().text()) ||
      (/\b([A-Za-z][A-Za-z .'-]{1,40}\s+County)\b/iu.exec(headerText)?.[1] ?? null));

  const statusNode = cleanCell(
    $('[data-results-status], .results-status, .election-status, .status-banner').first().text(),
  );
  const statusMatch =
    /\b(?:official\s+final\s+results|official\s+results|certified\s+results|official\s+canvass|unofficial\s+results|preliminary|unofficial)\b/iu.exec(
      headerText,
    )?.[0] ?? null;
  const statusText = statusNode || statusMatch;

  const certification = evaluateIlCountyCertification({
    electionDate,
    ...(opts.expectedElectionDate === undefined
      ? {}
      : { expectedElectionDate: opts.expectedElectionDate }),
    ...(opts.observedDate === undefined ? {} : { observedDate: opts.observedDate }),
    statusText,
    allowPostCanvassProvenance: opts.allowPostCanvassProvenance ?? true,
  });

  if (opts.requireOfficial === true && !certification.isOfficial) {
    throw new ResultsFormatError(
      source,
      `Hart cumulative HTML rejected: certification failed (${certification.reason})`,
    );
  }

  const tallies: ContestTally[] = [];
  let verifiedContests = 0;
  let mismatchedContests = 0;

  $('table').each((_, tableEl) => {
    const $table = $(tableEl);
    const parentBlock = $table.closest('.contest, .race, section, article, div[data-contest]');
    const rawHeading = cleanCell(
      $table.find('caption').first().text() ||
        parentBlock.attr('data-contest') ||
        parentBlock.find('.contest-title, .race-title, h2, h3, h4').first().text() ||
        $table.prevAll('h2, h3, h4').first().text(),
    );
    if (rawHeading === '' || QUESTION_TITLE_RE.test(rawHeading)) return;

    const metaText = cleanCell(
      `${rawHeading} ${parentBlock.attr('data-vote-for') ?? ''} ${parentBlock.find('.vote-for, .contest-meta, p').first().text()} ${$table.prev('p, div').text()}`,
    );
    const vfMatch = VOTE_FOR_NUM_RE.exec(metaText);
    const magnitude = vfMatch?.[1] !== undefined ? Number(vfMatch[1]) : null;
    const contestName = cleanCell(
      rawHeading
        .replace(/\(\s*Vote\s+For\s*:?\s*\d{1,3}\s*\)/iu, '')
        .replace(/\s*[-|]\s*Vote\s+For\s*:?\s*\d{1,3}\b/iu, ''),
    );
    if (contestName === '' || looksPersonal(contestName)) return;

    const headers = $table
      .find('thead tr th, tr:first-child th')
      .toArray()
      .map((th) => cleanCell($(th).text()).toLowerCase());
    const partyCol = headers.findIndex((h) => /\bparty\b/u.test(h));
    // Hart cumulative tables put `Total` as the rightmost non-percent vote column.
    let totalCol = -1;
    for (let i = headers.length - 1; i >= 0; i -= 1) {
      const h = headers[i] ?? '';
      if (/\b(?:total|votes?)\b/u.test(h) && !/%|percent/u.test(h)) {
        totalCol = i;
        break;
      }
    }

    const acc = new ContestAccumulator(contestName, {
      districtText: null,
      partyText: null,
      electionLabel: electionName,
    });
    const rawChoices = new Set<string>();
    const totals: { printedCastVotes: number | null; computedSum: number } = {
      printedCastVotes: null,
      computedSum: 0,
    };

    $table.find('tbody tr, tr').each((__, tr) => {
      const cells = $(tr)
        .find('td')
        .toArray()
        .map((td) => cleanCell($(td).text()));
      if (cells.length < 2) return;
      const choiceRaw = cells[0] ?? '';
      if (choiceRaw === '') return;

      let votes: number | null = null;
      const totalCell = totalCol >= 0 ? cells[totalCol] : undefined;
      if (totalCell !== undefined) {
        votes = parseStrictVoteNumber(source, totalCell);
      }
      if (votes === null) {
        // Rightmost integer cell (Hart cumulative places Total after Absentee / Early / Election Day).
        for (let i = cells.length - 1; i >= 1; i -= 1) {
          const parsed = parseStrictVoteNumber(source, cells[i] ?? '');
          if (parsed !== null) {
            votes = parsed;
            break;
          }
        }
      }
      if (votes === null) return;

      if (/^(?:cast\s+votes|total\s+votes(?:\s+cast)?|contest\s+totals?)$/iu.test(choiceRaw)) {
        totals.printedCastVotes = votes;
        return;
      }
      if (PLACEHOLDER_CANDIDATE_RE.test(choiceRaw)) return;

      rawChoices.add(choiceRaw);
      totals.computedSum += votes;

      if (AGGREGATE_WRITEIN_RE.test(choiceRaw)) {
        acc.add({
          choice: 'WRITE-IN',
          namedWriteIn: null,
          partyText: null,
          votes,
          place: jurisdiction,
          magnitude,
        });
        return;
      }

      const wiMatch = NAMED_WRITEIN_RE.exec(choiceRaw);
      const name = wiMatch?.[1] !== undefined ? cleanCell(wiMatch[1]) : choiceRaw;
      if (name === '' || looksPersonal(name)) return;

      let partyText: string | null = null;
      if (partyCol >= 0 && cells[partyCol] !== undefined && cells[partyCol] !== '') {
        partyText = cells[partyCol];
      } else if (cells.length >= 3 && parseStrictVoteNumber(source, cells[1] ?? '') === null) {
        const second = cells[1] ?? '';
        if (second !== '' && !second.includes('%')) partyText = second;
      }

      acc.add({
        choice: name,
        namedWriteIn: wiMatch !== null ? name : null,
        partyText,
        votes,
        place: jurisdiction,
        magnitude,
      });
    });

    if (
      rawChoices.size > 0 &&
      [...rawChoices].every((choice) => QUESTION_CHOICES_RE.test(choice))
    ) {
      return;
    }

    if (totals.printedCastVotes !== null) {
      if (totals.computedSum === totals.printedCastVotes) {
        verifiedContests += 1;
      } else {
        mismatchedContests += 1;
        return;
      }
    }

    const tally = acc.tally(source, jurisdiction);
    if (tally.candidates.length > 0 || tally.writeInTotal > 0) {
      tallies.push(tally);
    }
  });

  if (tallies.length === 0) {
    throw new ResultsFormatError(source, 'Hart cumulative HTML contains no parseable contests');
  }

  return {
    platform: 'hart',
    electionName,
    electionDate,
    jurisdiction,
    statusText,
    isOfficial: certification.isOfficial,
    certification,
    verifiedContests,
    mismatchedContests,
    tallies: sortTallies(tallies),
  };
}

const HART_TEXT_ROW_RE =
  /^(?<name>[A-Za-z][A-Za-z0-9 .,'&()/\\-]{1,90}?)(?:\s+(?<party>DEM|REP|LIB|GRN|IND|NP))?\s+(?<nums>(?:[\d,]+\s+(?:\d{1,3}(?:\.\d{1,2})?%\s+)?)+[\d,]+)(?:\s+\d{1,3}(?:\.\d{1,2})?%)?$/u;

function parseHartCumulativeText(
  source: string,
  text: string,
  opts: IlCountyFormatParseOptions,
): IlCountyFormatResult {
  const lines = text
    .replace(/\r\n/gu, '\n')
    .split('\n')
    .map((line) => cleanCell(line))
    .filter((line) => line !== '');

  const headerSample = lines.slice(0, 20).join(' ');
  const electionDate = extractIlElectionDate(headerSample);
  assertIlElectionDateMatch(source, electionDate, opts.expectedElectionDate);

  const electionName =
    lines
      .slice(0, 12)
      .find((line) => /\b(?:general|primary|consolidated)\s+election\b/iu.test(line)) ?? null;
  const jurisdiction =
    opts.jurisdiction ??
    /\b([A-Za-z][A-Za-z .'-]{1,40}\s+County)\b/iu.exec(headerSample)?.[1] ??
    null;
  const statusText =
    /\b(?:official\s+final\s+results|official\s+results|certified\s+results|official\s+canvass|unofficial\s+results|preliminary|unofficial)\b/iu.exec(
      headerSample,
    )?.[0] ?? null;

  const certification = evaluateIlCountyCertification({
    electionDate,
    ...(opts.expectedElectionDate === undefined
      ? {}
      : { expectedElectionDate: opts.expectedElectionDate }),
    ...(opts.observedDate === undefined ? {} : { observedDate: opts.observedDate }),
    statusText,
    allowPostCanvassProvenance: opts.allowPostCanvassProvenance ?? true,
  });

  if (opts.requireOfficial === true && !certification.isOfficial) {
    throw new ResultsFormatError(
      source,
      `Hart cumulative text rejected: certification failed (${certification.reason})`,
    );
  }

  type OpenHartContest = {
    readonly title: string;
    magnitude: number | null;
    readonly acc: ContestAccumulator;
    readonly rawChoices: Set<string>;
    printedCastVotes: number | null;
    computedSum: number;
  };

  const openList: OpenHartContest[] = [];
  let current: OpenHartContest | null = null;

  for (const line of lines) {
    if (/^Choice\s+Party/iu.test(line) || /^Cumulative\s+Results/iu.test(line)) continue;
    const vfOnly = /^Vote\s+for\s*:?\s*(\d{1,3})$/iu.exec(line);
    if (vfOnly?.[1] !== undefined && current !== null) {
      current.magnitude = Number(vfOnly[1]);
      continue;
    }

    const rowMatch = HART_TEXT_ROW_RE.exec(line);
    if (rowMatch?.groups !== undefined && current !== null) {
      const choiceRaw = cleanCell(rowMatch.groups['name'] ?? '');
      const nums = (rowMatch.groups['nums'] ?? '')
        .split(/\s+/u)
        .filter((tok) => /^\d[\d,]*$/u.test(tok));
      const totalRaw = nums.at(-1);
      const votes = totalRaw === undefined ? null : parseStrictVoteNumber(source, totalRaw);
      if (votes === null) continue;

      if (/^(?:cast\s+votes|total\s+votes(?:\s+cast)?)$/iu.test(choiceRaw)) {
        current.printedCastVotes = votes;
        continue;
      }
      if (PLACEHOLDER_CANDIDATE_RE.test(choiceRaw)) continue;

      current.rawChoices.add(choiceRaw);
      current.computedSum += votes;

      if (AGGREGATE_WRITEIN_RE.test(choiceRaw)) {
        current.acc.add({
          choice: 'WRITE-IN',
          namedWriteIn: null,
          partyText: null,
          votes,
          place: jurisdiction,
          magnitude: current.magnitude,
        });
        continue;
      }

      const wiMatch = NAMED_WRITEIN_RE.exec(choiceRaw);
      const name = wiMatch?.[1] !== undefined ? cleanCell(wiMatch[1]) : choiceRaw;
      if (name === '' || looksPersonal(name)) continue;
      const partyText = rowMatch.groups['party'] ?? null;
      current.acc.add({
        choice: name,
        namedWriteIn: wiMatch !== null ? name : null,
        partyText,
        votes,
        place: jurisdiction,
        magnitude: current.magnitude,
      });
      continue;
    }

    const vfInline = VOTE_FOR_NUM_RE.exec(line);
    if (
      vfInline !== null ||
      /\b(?:county\s+(?:clerk|treasurer|sheriff|board|commissioner)|sheriff|state'?s\s+attorney|coroner|recorder|auditor|circuit\s+clerk)\b/iu.test(
        line,
      )
    ) {
      const mag = vfInline?.[1] !== undefined ? Number(vfInline[1]) : null;
      const cleanTitle = cleanCell(
        line
          .replace(/\(\s*Vote\s+For\s*:?\s*\d{1,3}\s*\)/iu, '')
          .replace(/\s*[-|]\s*Vote\s+For\s*:?\s*\d{1,3}\b/iu, ''),
      );
      if (cleanTitle !== '' && !QUESTION_TITLE_RE.test(cleanTitle) && !looksPersonal(cleanTitle)) {
        current = {
          title: cleanTitle,
          magnitude: mag,
          acc: new ContestAccumulator(cleanTitle, {
            districtText: null,
            partyText: null,
            electionLabel: electionName,
          }),
          rawChoices: new Set(),
          printedCastVotes: null,
          computedSum: 0,
        };
        openList.push(current);
      }
    }
  }

  const tallies: ContestTally[] = [];
  let verifiedContests = 0;
  let mismatchedContests = 0;

  for (const item of openList) {
    if (
      item.rawChoices.size > 0 &&
      [...item.rawChoices].every((choice) => QUESTION_CHOICES_RE.test(choice))
    ) {
      continue;
    }
    if (item.printedCastVotes !== null) {
      if (item.computedSum === item.printedCastVotes) {
        verifiedContests += 1;
      } else {
        mismatchedContests += 1;
        continue;
      }
    }
    const tally = item.acc.tally(source, jurisdiction);
    if (tally.candidates.length > 0 || tally.writeInTotal > 0) {
      tallies.push(tally);
    }
  }

  if (tallies.length === 0) {
    throw new ResultsFormatError(source, 'Hart cumulative text contains no parseable contests');
  }

  return {
    platform: 'hart',
    electionName,
    electionDate,
    jurisdiction,
    statusText,
    isOfficial: certification.isOfficial,
    certification,
    verifiedContests,
    mismatchedContests,
    tallies: sortTallies(tallies),
  };
}

// --- County Page Link Discovery ------------------------------------------------------------------

export type IlCountyResultLink = {
  readonly label: string;
  readonly url: string;
  readonly electionDate: string | null;
  readonly isUnofficialHint: boolean;
};

/**
 * Discovers candidate HTTPS result report links from an Illinois county results index page,
 * filtering out unrelated years when `targetDate` is supplied and flagging unofficial filenames.
 */
export function extractIlCountyResultLinks(
  html: string,
  baseUrl: string,
  targetDate?: string | null,
): readonly IlCountyResultLink[] {
  const $ = load(html);
  const targetYear =
    targetDate !== undefined && targetDate !== null && /^\d{4}-\d{2}-\d{2}$/u.test(targetDate)
      ? targetDate.slice(0, 4)
      : null;
  const links: IlCountyResultLink[] = [];
  const seen = new Set<string>();

  $('a[href]').each((_, el) => {
    const href = cleanCell($(el).attr('href'));
    const label = cleanCell($(el).text()) || href;
    if (href === '' || href.startsWith('#') || href.startsWith('mailto:')) return;

    let resolved: URL;
    try {
      resolved = new URL(href, baseUrl);
    } catch {
      return;
    }
    if (resolved.protocol !== 'https:') return;
    const url = resolved.toString();
    if (seen.has(url)) return;

    const combined = `${label} ${decodeURIComponent(resolved.pathname)}`;
    const isResultTarget =
      /\.(?:pdf|json|txt|csv|html?)$/iu.test(resolved.pathname) ||
      /\/DocumentCenter\/View\/\d+/iu.test(resolved.pathname) ||
      /\/(?:reports\/summary|Contests|2026-general-election-results)/iu.test(resolved.pathname) ||
      /\b(?:summary|canvass|official\s+results?|election\s+results?)\b/iu.test(label);
    if (!isResultTarget) return;

    const detectedDate = extractIlElectionDate(combined);
    if (targetDate !== undefined && targetDate !== null && detectedDate !== null) {
      if (detectedDate !== targetDate) return;
    } else if (targetYear !== null) {
      const years = [...combined.matchAll(/\b(20\d{2})\b/gu)].map((m) => m[1]);
      if (years.length > 0 && !years.includes(targetYear)) return;
    }

    seen.add(url);
    links.push({
      label,
      url,
      electionDate: detectedDate,
      isUnofficialHint: UNOFFICIAL_TEXT_RE.test(combined),
    });
  });

  return links;
}
