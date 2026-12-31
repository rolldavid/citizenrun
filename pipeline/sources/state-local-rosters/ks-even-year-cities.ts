// Kansas even-year city election reader (K.S.A. 25-21a01(h), K.S.A. 25-2120, K.S.A. 25-313(b)).
//
// While most Kansas cities hold municipal elections in odd-numbered years, 47 verified cities hold
// regular council and/or mayoral elections in even-numbered years (November 2024 and November 2026).
// This reader combines:
//   1. The November 2024 even-year Kansas local election results page (`ike-lab.com`) for sitting
//      2024 winners whose terms run to January 11, 2027 (two-year halves), January 10, 2028
//      (three-year thirds), or January 8, 2029 (four-year even-year mayors such as Lansing).
//   2. Official November 3, 2026 county canvass PDFs (e.g. Johnson County for Prairie Village
//      Mayor, Sedgwick County for Andale, Colwich, and Garden Plain) parsed through the certified
//      county canvass PDF reader.
//
// Term transitions occur on the second Monday in January following certification (`2027-01-11` for
// November 2026 winners). Office seat counts are never inferred or mutated from `Vote For`.
import { nameKey } from '@citizenrun/shared';
import type { RunContext } from '../../lib/runner.ts';
import {
  parseCountyCanvassLines,
  parseCountyCanvassPdf,
  type CanvassContestRecord,
  type WithheldCanvassContest,
} from '../state-results/county-canvass-pdf.ts';
import type { ContestTally } from '../state-results/types.ts';
import {
  countsOf,
  directoryRow,
  fetchBody,
  holderName,
  readFailure,
  rowCarriesContact,
  words,
  type DirectoryRead,
  type DirectoryRow,
  type DirectorySource,
} from './types.ts';

export const KS_LAB_2024_URL = 'https://www.ike-lab.com/complete_elex_2024_gen_other.html';

export const KS_EVEN_YEAR_CITIES_SOURCE: DirectorySource = {
  key: 'ks-even-year-cities',
  state: 'KS',
  name: 'Kansas Even-Year City Election Winners (K.S.A. 25-21a01(h) 47 Cities)',
  publisher: 'Kansas County Election Offices & Insight Kansas Election Lab',
  url: KS_LAB_2024_URL,
  hosts: ['www.ike-lab.com'],
  form: 'html',
  cadence: 'monthly',
  terms: {
    decision: 'allow',
    url: KS_LAB_2024_URL,
    sentence:
      'Public Kansas even-year city election results tables and official certified county canvass PDFs.',
    readOn: '2026-12-25',
  },
  fields: ['officeTitle', 'bodyName', 'seat', 'holder', 'termStart', 'termEnd'],
  notes:
    'Reads November 2024 even-year city winners and certified November 2026 county canvass PDFs for the 47 Kansas cities electing city councils or mayors in even-numbered years, applying the statutory January 11 handover.',
};

/** Statutory handover date (second Monday in January 2027, K.S.A. 25-2120 & 25-313(b)). */
export const KS_2026_HANDOVER_DATE = '2027-01-11';

export type KsEvenYearPattern =
  'two_year_halves' | 'three_year_thirds' | 'four_year_council_even_mayor' | 'not_settled';

export type KsEvenYearCity = {
  readonly censusUnit: string;
  readonly city: string;
  readonly county: string;
  readonly pattern: KsEvenYearPattern;
};

/**
 * Verified Kansas cities that elect council seats and/or mayor in even-numbered years under
 * K.S.A. 25-21a01(h). City names preserve the literal word "City" (e.g. "Cawker City", distinct
 * from "Park" vs "Park City").
 */
export const KS_EVEN_YEAR_CITIES: readonly KsEvenYearCity[] = [
  {
    censusUnit: 'census:164784',
    city: 'Lansing',
    county: 'Leavenworth County',
    pattern: 'four_year_council_even_mayor',
  },
  {
    censusUnit: 'census:164846',
    city: 'Pratt',
    county: 'Pratt County',
    pattern: 'three_year_thirds',
  },
  {
    censusUnit: 'census:164806',
    city: 'Paola',
    county: 'Miami County',
    pattern: 'two_year_halves',
  },
  {
    censusUnit: 'census:126931',
    city: 'Louisburg',
    county: 'Miami County',
    pattern: 'three_year_thirds',
  },
  {
    censusUnit: 'census:208093',
    city: 'Concordia',
    county: 'Cloud County',
    pattern: 'three_year_thirds',
  },
  {
    censusUnit: 'census:104741',
    city: 'Wamego',
    county: 'Pottawatomie County',
    pattern: 'not_settled',
  },
  {
    censusUnit: 'census:164870',
    city: 'Russell',
    county: 'Russell County',
    pattern: 'two_year_halves',
  },
  {
    censusUnit: 'census:164694',
    city: 'Baxter Springs',
    county: 'Cherokee County',
    pattern: 'two_year_halves',
  },
  {
    censusUnit: 'census:126942',
    city: 'Larned',
    county: 'Pawnee County',
    pattern: 'two_year_halves',
  },
  {
    censusUnit: 'census:164860',
    city: 'Lyons',
    county: 'Rice County',
    pattern: 'not_settled',
  },
  {
    censusUnit: 'census:138358',
    city: 'Holton',
    county: 'Jackson County',
    pattern: 'three_year_thirds',
  },
  {
    censusUnit: 'census:185450',
    city: 'Garnett',
    county: 'Anderson County',
    pattern: 'three_year_thirds',
  },
  {
    censusUnit: 'census:164684',
    city: 'Hiawatha',
    county: 'Brown County',
    pattern: 'not_settled',
  },
  {
    censusUnit: 'census:164695',
    city: 'Columbus',
    county: 'Cherokee County',
    pattern: 'three_year_thirds',
  },
  {
    censusUnit: 'census:126947',
    city: 'St. Marys',
    county: 'Pottawatomie County',
    pattern: 'three_year_thirds',
  },
  {
    censusUnit: 'census:208123',
    city: 'Norton',
    county: 'Norton County',
    pattern: 'two_year_halves',
  },
  {
    censusUnit: 'census:185468',
    city: 'Hillsboro',
    county: 'Marion County',
    pattern: 'two_year_halves',
  },
  {
    censusUnit: 'census:164862',
    city: 'Sterling',
    county: 'Rice County',
    pattern: 'three_year_thirds',
  },
  {
    censusUnit: 'census:164908',
    city: 'Neodesha',
    county: 'Wilson County',
    pattern: 'three_year_thirds',
  },
  {
    censusUnit: 'census:164716',
    city: 'Herington',
    county: 'Dickinson County',
    pattern: 'three_year_thirds',
  },
  {
    censusUnit: 'census:164907',
    city: 'Fredonia',
    county: 'Wilson County',
    pattern: 'three_year_thirds',
  },
  {
    censusUnit: 'census:126952',
    city: 'Belleville',
    county: 'Republic County',
    pattern: 'two_year_halves',
  },
  {
    censusUnit: 'census:104693',
    city: 'Ellis',
    county: 'Ellis County',
    pattern: 'two_year_halves',
  },
  {
    censusUnit: 'census:164810',
    city: 'Caney',
    county: 'Montgomery County',
    pattern: 'three_year_thirds',
  },
  {
    censusUnit: 'census:193349',
    city: 'Colwich',
    county: 'Sedgwick County',
    pattern: 'two_year_halves',
  },
  {
    censusUnit: 'census:126957',
    city: 'Stockton',
    county: 'Rooks County',
    pattern: 'three_year_thirds',
  },
  {
    censusUnit: 'census:184270',
    city: 'Chapman',
    county: 'Dickinson County',
    pattern: 'two_year_halves',
  },
  {
    censusUnit: 'census:126958',
    city: 'La Crosse',
    county: 'Rush County',
    pattern: 'three_year_thirds',
  },
  {
    censusUnit: 'census:164886',
    city: 'Hoxie',
    county: 'Sheridan County',
    pattern: 'not_settled',
  },
  {
    censusUnit: 'census:164876',
    city: 'Garden Plain',
    county: 'Sedgwick County',
    pattern: 'two_year_halves',
  },
  {
    censusUnit: 'census:164687',
    city: 'Benton',
    county: 'Butler County',
    pattern: 'not_settled',
  },
  {
    censusUnit: 'census:164874',
    city: 'Andale',
    county: 'Sedgwick County',
    pattern: 'two_year_halves',
  },
  {
    censusUnit: 'census:164734',
    city: 'Pomona',
    county: 'Franklin County',
    pattern: 'two_year_halves',
  },
  {
    censusUnit: 'census:126895',
    city: 'Wilson',
    county: 'Ellsworth County',
    pattern: 'two_year_halves',
  },
  {
    censusUnit: 'census:164724',
    city: 'Lecompton',
    county: 'Douglas County',
    pattern: 'two_year_halves',
  },
  {
    censusUnit: 'census:126865',
    city: 'Moran',
    county: 'Allen County',
    pattern: 'two_year_halves',
  },
  {
    censusUnit: 'census:164807',
    city: 'Cawker City',
    county: 'Mitchell County',
    pattern: 'two_year_halves',
  },
  {
    censusUnit: 'census:208094',
    city: 'Miltonvale',
    county: 'Cloud County',
    pattern: 'two_year_halves',
  },
  {
    censusUnit: 'census:208133',
    city: 'Lucas',
    county: 'Russell County',
    pattern: 'two_year_halves',
  },
  {
    censusUnit: 'census:126871',
    city: 'Fairview',
    county: 'Brown County',
    pattern: 'two_year_halves',
  },
  {
    censusUnit: 'census:208117',
    city: 'Burns',
    county: 'Marion County',
    pattern: 'two_year_halves',
  },
  {
    censusUnit: 'census:164830',
    city: 'Lenora',
    county: 'Norton County',
    pattern: 'two_year_halves',
  },
  {
    censusUnit: 'census:164719',
    city: 'Woodbine',
    county: 'Dickinson County',
    pattern: 'two_year_halves',
  },
  {
    censusUnit: 'census:164867',
    city: 'McCracken',
    county: 'Rush County',
    pattern: 'three_year_thirds',
  },
  {
    censusUnit: 'census:164798',
    city: 'Ramona',
    county: 'Marion County',
    pattern: 'two_year_halves',
  },
  {
    censusUnit: 'census:208110',
    city: 'Prairie Village',
    county: 'Johnson County',
    pattern: 'four_year_council_even_mayor',
  },
  {
    censusUnit: 'census:211334',
    city: 'Ellinwood',
    county: 'Barton County',
    pattern: 'two_year_halves',
  },
] as const;

export type KsCountyCanvassFeedFormat = 'pdf' | 'html_lvt' | 'html_page' | 'pdf_scan';

export type KsCountyCanvassFeed = {
  readonly county: string;
  readonly url: string;
  readonly format?: KsCountyCanvassFeedFormat;
  /** False for county files marked unofficial or not final (held until certified). */
  readonly official?: boolean;
  readonly statusLabel?: string;
  readonly expectedCitySeats?: number;
};

/**
 * November 3, 2026 county canvass feeds for Kansas even-year cities: Johnson and Sedgwick plus
 * the 14 additional verified county papers covering 47 seats across 20 even-year cities
 * (39 official seats across 11 official papers and 8 held seats across 3 non-final papers).
 */
export const KS_2026_COUNTY_CANVASS_FEEDS: readonly KsCountyCanvassFeed[] = [
  {
    county: 'Johnson County',
    url: 'https://www.jocoelection.org/sites/default/files/2026-11/GN2026%20Official%20Final%20Results.pdf',
    format: 'pdf',
    official: true,
    statusLabel: 'official',
  },
  {
    county: 'Sedgwick County',
    url: 'https://www.sedgwickcounty.org/media/74722/2026-general-official-results-election-summary.pdf',
    format: 'pdf',
    official: true,
    statusLabel: 'official',
  },
  {
    county: 'Anderson County',
    url: 'https://www.livevoterturnout.com/ENR/andersonksenr/13/en/Index_13.html',
    format: 'html_lvt',
    official: true,
    statusLabel: 'official results page',
    expectedCitySeats: 1,
  },
  {
    county: 'Brown County',
    url: 'https://www.brcoks.org/DocumentCenter/View/2288/Write-in-Names-Report-11092026',
    format: 'pdf',
    official: true,
    statusLabel: 'official',
    expectedCitySeats: 4,
  },
  {
    county: 'Cherokee County',
    url: 'https://www.cherokeecountyks.gov/main/images/documents/County-Clerk/Voting-Elections/2026/Official_Results_11-3-26_by_Contest.pdf',
    format: 'pdf',
    official: true,
    statusLabel: 'official',
    expectedCitySeats: 6,
  },
  {
    county: 'Ellsworth County',
    url: 'https://www.ellsworthcounty.org/residents/elections/election_results.php',
    format: 'html_page',
    official: true,
    statusLabel: 'run 16 November',
    expectedCitySeats: 3,
  },
  {
    county: 'Franklin County',
    url: 'https://www.franklincoks.org/DocumentCenter/View/36384/Election-Results-2026-General_6',
    format: 'pdf_scan',
    official: false,
    statusLabel: 'UNOFFICIAL',
    expectedCitySeats: 2,
  },
  {
    county: 'Marion County',
    url: 'https://www.marioncoks.net/DocumentCenter/View/2286',
    format: 'pdf',
    official: true,
    statusLabel: 'final results',
    expectedCitySeats: 8,
  },
  {
    county: 'Mitchell County',
    url: 'https://www.mitchellcountykansas.com/uploads/8/0/0/9/80093484/official_election_results_11-16-26_v2.pdf',
    format: 'pdf_scan',
    official: true,
    statusLabel: 'official',
    expectedCitySeats: 3,
  },
  {
    county: 'Montgomery County',
    url: 'https://www.mgcountyks.org/DocumentCenter/View/1549/Report-1162026-312pm',
    format: 'pdf_scan',
    official: false,
    statusLabel: 'counted 6 November, not final',
    expectedCitySeats: 4,
  },
  {
    county: 'Pawnee County',
    url: 'https://www.pawneecountykansas.com/DocumentCenter/View/2142/2026-OFFICIAL-Pawnee-CO-KS-General-Election-Results',
    format: 'pdf',
    official: true,
    statusLabel: 'official',
    expectedCitySeats: 4,
  },
  {
    county: 'Pottawatomie County',
    url: 'https://www.pottcounty.org/DocumentCenter/View/8115',
    format: 'pdf',
    official: false,
    statusLabel: 'UNOFFICIAL final',
    expectedCitySeats: 2,
  },
  {
    county: 'Pratt County',
    url: 'https://www.prattcounty.org/363/Election-Results',
    format: 'html_page',
    official: true,
    statusLabel: 'official, 12 November',
    expectedCitySeats: 2,
  },
  {
    county: 'Republic County',
    url: 'https://republic-county.cichosting.com/main/images/Election/Publications/2026_General_Election_Official_Results_with_Write-Ins_11-4-2026.pdf',
    format: 'pdf_scan',
    official: true,
    statusLabel: 'official',
    expectedCitySeats: 3,
  },
  {
    county: 'Rush County',
    url: 'https://rushcountykansas.org/documents/clerk/election_results/2026_General_Local.pdf',
    format: 'pdf',
    official: true,
    statusLabel: 'final',
    expectedCitySeats: 2,
  },
  {
    county: 'Russell County',
    url: 'https://www.russellcountykansas.com/DocumentCenter/View/2367',
    format: 'pdf_scan',
    official: true,
    statusLabel: 'official, 16 November',
    expectedCitySeats: 3,
  },
] as const;

/** Normalizes a Kansas city name while keeping literal "City" intact ("Park" != "Park City"). */
function normCity(raw: string): string {
  return raw
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/^city of\s+/u, '')
    .replace(/\./gu, '')
    .replace(/\s+/gu, ' ')
    .trim();
}

function normCounty(raw: string): string {
  return raw
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/\s+count(?:y|ies)$/u, '')
    .replace(/\s+/gu, ' ')
    .trim();
}

function matchEvenYearCity(cityText: string, countyText: string): KsEvenYearCity | null {
  const wantedCity = normCity(cityText);
  if (wantedCity === '') return null;
  const countyParts = countyText
    .split(/(?:,|&|\band\b|\/)/iu)
    .map((p) => normCounty(p))
    .filter((p) => p !== '');
  const matches = KS_EVEN_YEAR_CITIES.filter((entry) => {
    if (normCity(entry.city) !== wantedCity) return false;
    if (countyParts.length === 0) return true;
    const entryCounty = normCounty(entry.county);
    return countyParts.includes(entryCounty);
  });
  return matches.length === 1 ? (matches[0] ?? null) : null;
}

/**
 * Full ISO term-end date (second Monday in January per K.S.A. 25-2120 & 25-313(b)) for a verified
 * Kansas even-year city winner. Never emits month-only dates and returns `null` when a city's
 * term schedule is not settled.
 */
export function ksEvenYearTermDates(
  pattern: KsEvenYearPattern,
  electionYear: 2024 | 2026,
  role: 'mayor' | 'city-council',
  unexpired: boolean,
): { readonly termStart: string; readonly termEnd: string | null } {
  const termStart = electionYear === 2024 ? '2025-01-13' : KS_2026_HANDOVER_DATE;
  if (pattern === 'not_settled') {
    return { termStart, termEnd: null };
  }
  if (unexpired) {
    return {
      termStart,
      termEnd: electionYear === 2024 ? '2027-01-11' : '2029-01-08',
    };
  }
  if (role === 'mayor') {
    if (pattern === 'four_year_council_even_mayor') {
      return {
        termStart,
        termEnd: electionYear === 2024 ? '2029-01-08' : '2031-01-13',
      };
    }
    if (pattern === 'two_year_halves') {
      return {
        termStart,
        termEnd: electionYear === 2024 ? '2027-01-11' : '2029-01-08',
      };
    }
    return { termStart, termEnd: null };
  }
  if (pattern === 'two_year_halves') {
    return {
      termStart,
      termEnd: electionYear === 2024 ? '2027-01-11' : '2029-01-08',
    };
  }
  if (pattern === 'three_year_thirds') {
    return {
      termStart,
      termEnd: electionYear === 2024 ? '2028-01-10' : '2030-01-14',
    };
  }
  return { termStart, termEnd: null };
}

function decodeHtmlEntities(text: string): string {
  return text
    .replace(/&amp;/gu, '&')
    .replace(/&apos;|&#39;|&#x27;/gu, "'")
    .replace(/&quot;/gu, '"')
    .replace(/&nbsp;/gu, ' ')
    .replace(/&lt;/gu, '<')
    .replace(/&gt;/gu, '>');
}

function stripTags(html: string): string {
  return decodeHtmlEntities(html.replace(/<[^>]+>/gu, ' '))
    .replace(/\s+/gu, ' ')
    .trim();
}

const SKIP_CANDIDATE_LINE =
  /^(?:other\s*\(write-in\)|no\s+votes\s+cast|coming\s+soon\.?|back\s+to\s+election\s+results|write-?ins?)$/iu;
const CANDIDATE_LINE_RE = /^(.+?):\s*(-?[\d,]+)\s*(\*?)$/u;
const WRITE_IN_TAG_RE = /\s*\(write-in\)\s*/giu;
const WARD_RE = /\bward\s+0*(\d{1,2})\b/iu;

function parseLabHeading(rawHeading: string): {
  readonly city: KsEvenYearCity;
  readonly role: 'mayor' | 'city-council';
  readonly officeTitle: string;
  readonly district: string | null;
  readonly unexpired: boolean;
} | null {
  const heading = rawHeading.replace(/:+$/u, '').trim();
  if (heading === '') return null;

  let cityText = '';
  let officePart = '';
  let countyText = '';

  // Form 1: `City - Office (County)` (e.g. `Colwich - City Council (Sedgwick County)`)
  const m1 = /^(.+?)\s*-\s*(.+?)\s*\(([^()]*Count(?:y|ies)[^()]*)\)$/iu.exec(heading);
  // Form 2: `City (County) - Office` (e.g. `Lansing (Leavenworth County) - Mayor`)
  const m2 = /^(.+?)\s*\(([^()]*Count(?:y|ies)[^()]*)\)\s*-\s*(.+)$/iu.exec(heading);
  // Form 3: `City (County)` (mayor page format)
  const m3 = /^(.+?)\s*\(([^()]*Count(?:y|ies)[^()]*)\)$/iu.exec(heading);

  if (m1 !== null) {
    cityText = (m1[1] ?? '').trim();
    officePart = (m1[2] ?? '').trim();
    countyText = (m1[3] ?? '').trim();
  } else if (m2 !== null) {
    cityText = (m2[1] ?? '').trim();
    countyText = (m2[2] ?? '').trim();
    officePart = (m2[3] ?? '').trim();
  } else if (m3 !== null) {
    cityText = (m3[1] ?? '').trim();
    countyText = (m3[2] ?? '').trim();
    officePart = 'Mayor';
  } else {
    return null;
  }

  const city = matchEvenYearCity(cityText, countyText);
  if (city === null) return null;

  const isMayor = /\bmayor\b/iu.test(officePart);
  const isCouncil =
    /\b(?:city\s+council|council\s*member|city\s+commission|commissioner|governing\s+body|alderman)\b/iu.test(
      officePart,
    );
  if (!isMayor && !isCouncil) return null;

  const role: 'mayor' | 'city-council' = isMayor ? 'mayor' : 'city-council';
  const wardMatch = WARD_RE.exec(officePart);
  const district = wardMatch?.[1] !== undefined ? `Ward ${String(Number(wardMatch[1]))}` : null;
  const unexpired = /\bunexpired\b/iu.test(officePart);
  return {
    city,
    role,
    officeTitle: role === 'mayor' ? 'Mayor' : 'City Council',
    district,
    unexpired,
  };
}

/**
 * Parses the November 2024 Kansas local election results page (`complete_elex_2024_gen_other.html`)
 * for verified even-year cities. Holds any race with hidden vote counts (`-2`), winners below 3
 * votes, or ties at the last winning seat. Never strips `"City"` from city names and preserves all
 * 2024 mayoral winners.
 */
export function parseKsLab2024Html(
  html: string,
  today: string,
  sourceUrl: string = KS_LAB_2024_URL,
): readonly DirectoryRow[] {
  const h1Index = html.search(/<h1\b/iu);
  const body = h1Index >= 0 ? html.slice(h1Index) : html;
  const headingMatches = [...body.matchAll(/<h4\b[^>]*>([\s\S]*?)<\/h4>/giu)];
  if (headingMatches.length === 0) return [];

  const rows: DirectoryRow[] = [];
  const seen = new Set<string>();

  for (let i = 0; i < headingMatches.length; i += 1) {
    const match = headingMatches[i];
    if (match === undefined) continue;
    const rawHeading = stripTags(match[1] ?? '');
    const parsedHeading = parseLabHeading(rawHeading);
    if (parsedHeading === null) continue;

    const sectionStart = match.index + match[0].length;
    const sectionEnd = headingMatches[i + 1]?.index ?? body.length;
    const section = body.slice(sectionStart, sectionEnd);
    const lines = section
      .split(/<br\s*\/?>|\r?\n/iu)
      .map((line) => stripTags(line))
      .filter((line) => line !== '');

    type Cand = {
      readonly name: string;
      readonly votes: number;
      readonly starred: boolean;
    };
    const candidates: Cand[] = [];
    let hasHiddenVotes = false;

    for (const line of lines) {
      if (SKIP_CANDIDATE_LINE.test(line)) continue;
      const m = CANDIDATE_LINE_RE.exec(line);
      if (m === null) continue;
      const rawName = (m[1] ?? '').trim();
      if (SKIP_CANDIDATE_LINE.test(rawName)) continue;
      const votes = Number((m[2] ?? '').replaceAll(',', ''));
      if (!Number.isFinite(votes)) continue;
      if (votes < 0) {
        hasHiddenVotes = true;
        continue;
      }
      const cleanName = words(rawName.replace(WRITE_IN_TAG_RE, ' '));
      if (cleanName === '' || SKIP_CANDIDATE_LINE.test(cleanName)) continue;
      candidates.push({
        name: cleanName,
        votes,
        starred: (m[3] ?? '') === '*',
      });
    }

    if (hasHiddenVotes || candidates.length === 0) continue;
    const starred = candidates.filter((c) => c.starred);
    if (starred.length === 0) continue;

    // Hold when the lowest winner has < 3 votes or ties a non-winner.
    const minWinnerVotes = Math.min(...starred.map((c) => c.votes));
    if (minWinnerVotes < 3) continue;
    const nonWinners = candidates.filter((c) => !c.starred);
    if (nonWinners.some((c) => c.votes >= minWinnerVotes)) continue;

    const { termStart, termEnd } = ksEvenYearTermDates(
      parsedHeading.city.pattern,
      2024,
      parsedHeading.role,
      parsedHeading.unexpired,
    );

    for (const winner of starred) {
      const holder = holderName(winner.name);
      if (holder === null) continue;
      const row = directoryRow({
        directory: KS_EVEN_YEAR_CITIES_SOURCE.key,
        unit: {
          state: 'KS',
          kind: 'city',
          name: `${parsedHeading.city.city} city`,
          county: parsedHeading.city.county,
        },
        officeTitle: parsedHeading.officeTitle,
        bodyName: parsedHeading.role === 'city-council' ? 'City Council' : null,
        seat: parsedHeading.district,
        holder,
        party: null,
        termStart,
        termEnd,
        sourceUrl,
        quote: `${rawHeading}: ${winner.name} (${String(winner.votes)})`,
        readOn: today,
        asOf: '2024-11-05',
      });
      if (rowCarriesContact(row)) continue;
      const key = `${parsedHeading.city.censusUnit}|${parsedHeading.role}|${parsedHeading.district ?? ''}|${nameKey(holder.first, holder.last) ?? ''}`;
      if (seen.has(key)) continue;
      seen.add(key);
      rows.push(row);
    }
  }

  return rows;
}

function matchCanvassContest(
  tally: ContestTally,
  county: string,
): {
  readonly city: KsEvenYearCity;
  readonly role: 'mayor' | 'city-council';
  readonly district: string | null;
  readonly unexpired: boolean;
} | null {
  const title = tally.contestName.replace(/\s+/gu, ' ').trim();
  const isMayor = /\bmayor\b/iu.test(title);
  const isCouncil =
    /\b(?:city\s+council|council\s*member|city\s+commission|commissioner|governing\s+body)\b/iu.test(
      title,
    );
  if (!isMayor && !isCouncil) return null;

  const role: 'mayor' | 'city-council' = isMayor ? 'mayor' : 'city-council';
  const normTitle = normCity(title);
  const countyNorm = normCounty(county);

  const candidates = KS_EVEN_YEAR_CITIES.filter((entry) => {
    if (normCounty(entry.county) !== countyNorm) return false;
    const cityNorm = normCity(entry.city);
    // Word-boundary match so "Park" never matches "Park City".
    const escaped = cityNorm.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
    const re = new RegExp(`(?:^|[^a-z0-9])${escaped}(?:$|[^a-z0-9])`, 'iu');
    if (!re.test(normTitle)) return false;
    // Guard specifically against "Park" matching "Park City" (while allowing "Colwich City Council").
    if (
      !cityNorm.endsWith(' city') &&
      new RegExp(
        `${escaped}\\s+city\\b(?!\\s+(?:council|commission|mayor|governing|board|alder))`,
        'iu',
      ).test(normTitle)
    ) {
      return false;
    }
    return true;
  });

  if (candidates.length !== 1) return null;
  const [city] = candidates;
  if (city === undefined) return null;

  const wardMatch = WARD_RE.exec(title) ?? WARD_RE.exec(tally.districtText ?? '');
  const district = wardMatch?.[1] !== undefined ? `Ward ${String(Number(wardMatch[1]))}` : null;
  const unexpired = /\bunexpired\b/iu.test(title);

  return { city, role, district, unexpired };
}

function contestCohortKey(matched: {
  readonly city: KsEvenYearCity;
  readonly role: 'mayor' | 'city-council';
  readonly district: string | null;
  readonly unexpired: boolean;
}): string {
  return `${matched.city.censusUnit}|${matched.role}|${matched.district ?? ''}|${matched.unexpired ? 'u' : ''}`;
}

const JOKE_OR_INVALID_NAME_RE =
  /^(?:mickey\s+mouse|donald\s+duck|santa\s+claus|bugs\s+bunny|darth\s+vader|spongebob(?:\s+squarepants)?|elvis\s+presley|jesus\s+christ|batman|superman|spider[- ]?man|snoopy|god|nobody|no\s+one|anyone\s+else|none\s+of\s+the\s+above|invalid(?:\s+or\s+fictitious)?|fictitious|unqualified(?:\s+write-?ins?)?|scattered|scattering|open|vacant|none|no\s+candidate|undervotes?|overvotes?)$/iu;

function isInvalidCanvassCandidate(name: string): boolean {
  const cleaned = words(name);
  return cleaned === '' || /^write-?ins?$/iu.test(cleaned) || JOKE_OR_INVALID_NAME_RE.test(cleaned);
}

/**
 * Converts arithmetically verified November 2026 county canvass contest records into directory
 * rows. Refuses any contest whose proof status is not `'verified'` and holds any contest that also
 * has a withheld fragment (such as a contest split across a page break).
 */
export function talliesToKs2026Rows(
  contests: readonly CanvassContestRecord[],
  county: string,
  sourceUrl: string,
  today: string,
  withheld: readonly WithheldCanvassContest[] = [],
): readonly DirectoryRow[] {
  const withheldCohorts = new Set<string>();
  for (const item of withheld) {
    const matchedWithheld = matchCanvassContest(item.tally, county);
    if (matchedWithheld !== null) {
      withheldCohorts.add(contestCohortKey(matchedWithheld));
    }
  }

  const rows: DirectoryRow[] = [];
  const seen = new Set<string>();

  for (const record of contests) {
    if (record.verification !== 'verified') continue;
    const { tally } = record;
    const matched = matchCanvassContest(tally, county);
    if (matched === null) continue;
    if (withheldCohorts.has(contestCohortKey(matched))) continue;

    // Never guess magnitude or mutate office seat counts: mayor defaults to 1, council requires
    // an explicit `Vote For` count on the certified canvass.
    const voteFor = tally.magnitude ?? (matched.role === 'mayor' ? 1 : null);
    if (voteFor === null || voteFor < 1) continue;

    const ranked = [...tally.candidates]
      .filter((c) => c.votes > 0 && !isInvalidCanvassCandidate(c.name))
      .sort((a, b) => b.votes - a.votes || a.name.localeCompare(b.name));
    if (ranked.length === 0) continue;

    // Hold tied cutoff seats rather than guessing.
    let winners = ranked.slice(0, voteFor);
    if (ranked.length > voteFor && ranked[voteFor - 1]?.votes === ranked[voteFor]?.votes) {
      const cutoffVotes = ranked[voteFor - 1]?.votes ?? 0;
      winners = ranked.filter((c) => c.votes > cutoffVotes);
    }

    const { termStart, termEnd } = ksEvenYearTermDates(
      matched.city.pattern,
      2026,
      matched.role,
      matched.unexpired,
    );

    for (const winner of winners) {
      if (winner.votes < 3) continue;
      const holder = holderName(winner.name);
      if (holder === null) continue;
      const writeInTag = winner.writeIn ? ', elected by write-in' : '';
      const row = directoryRow({
        directory: KS_EVEN_YEAR_CITIES_SOURCE.key,
        unit: {
          state: 'KS',
          kind: 'city',
          name: `${matched.city.city} city`,
          county: matched.city.county,
        },
        officeTitle: matched.role === 'mayor' ? 'Mayor' : 'City Council',
        bodyName: matched.role === 'city-council' ? 'City Council' : null,
        seat: matched.district,
        holder,
        party: null,
        termStart,
        termEnd,
        sourceUrl,
        quote: `${tally.contestName}: ${winner.name} (${String(winner.votes)}${writeInTag})`,
        readOn: today,
        asOf: '2026-11-03',
      });
      if (rowCarriesContact(row)) continue;
      const key = `${matched.city.censusUnit}|${matched.role}|${matched.district ?? ''}|${nameKey(holder.first, holder.last) ?? ''}`;
      if (seen.has(key)) continue;
      seen.add(key);
      rows.push(row);
    }
  }

  return rows;
}

/**
 * Parses lines extracted from an official November 3, 2026 Kansas county canvass PDF into
 * verified even-year city winner rows. Rejects unofficial/preliminary canvass text.
 */
export function parseKs2026CountyCanvassLines(
  lines: readonly string[],
  county: string,
  sourceUrl: string,
  today: string,
): readonly DirectoryRow[] {
  const parsed = parseCountyCanvassLines(lines, {
    sourceId: KS_EVEN_YEAR_CITIES_SOURCE.key,
    jurisdictionText: county,
    requirePrintedTotal: true,
  });
  if (!parsed.certification.accepted || !parsed.certification.certified) return [];
  return talliesToKs2026Rows(parsed.contests, county, sourceUrl, today, parsed.withheld);
}

/**
 * Parses an official November 3, 2026 Kansas county canvass PDF buffer into verified even-year
 * city winner rows. Rejects unofficial/preliminary PDFs.
 */
export async function parseKs2026CountyCanvassPdf(
  pdfBytes: Uint8Array,
  county: string,
  sourceUrl: string,
  today: string,
): Promise<readonly DirectoryRow[]> {
  const parsed = await parseCountyCanvassPdf(pdfBytes, {
    sourceId: KS_EVEN_YEAR_CITIES_SOURCE.key,
    jurisdictionText: county,
    requirePrintedTotal: true,
  });
  if (!parsed.certification.accepted || !parsed.certification.certified) return [];
  return talliesToKs2026Rows(parsed.contests, county, sourceUrl, today, parsed.withheld);
}

function cohortKey(row: DirectoryRow): string {
  return `${row.unit.name.toLowerCase()}|${(row.unit.county ?? '').toLowerCase()}|${(row.officeTitle ?? '').toLowerCase()}|${(row.seat ?? '').toLowerCase()}`;
}

/**
 * Combines November 2024 even-year city holders with certified November 2026 winners across the
 * January 11, 2027 handover (`KS_2026_HANDOVER_DATE`).
 *
 * - Before `2027-01-11`: retains November 2024 incumbents and holds November 2026 winners.
 * - On or after `2027-01-11`: seats certified November 2026 winners and retires any November 2024
 *   incumbent in the same `(city, county, office, seat)` cohort whose term ended on
 *   `2027-01-11` (or for single-seat mayor contests). Cities whose November 2026 canvass has not
 *   yet published retain their 2024 rows rather than going blank, and 3-year/4-year incumbents
 *   serving through `2028-01-10` or `2029-01-08` remain seated.
 */
export function mergeKsEvenYearCityHolders(
  holders2024: readonly DirectoryRow[],
  winners2026: readonly DirectoryRow[],
  today: string,
): readonly DirectoryRow[] {
  if (today < KS_2026_HANDOVER_DATE) {
    return [...holders2024];
  }

  const replacedCohorts = new Set(winners2026.map(cohortKey));
  const out: DirectoryRow[] = [];
  const seen = new Set<string>();

  for (const row of winners2026) {
    const key = `${cohortKey(row)}|${nameKey(row.holder?.first ?? null, row.holder?.last ?? null) ?? ''}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(row);
  }

  for (const row of holders2024) {
    const cKey = cohortKey(row);
    const has2026Replacement = replacedCohorts.has(cKey);
    const termStillRunning = row.termEnd !== null && row.termEnd > today;
    const isMayor = (row.officeTitle ?? '').toLowerCase() === 'mayor';
    if (has2026Replacement && (!termStillRunning || isMayor)) {
      continue;
    }
    const key = `${cKey}|${nameKey(row.holder?.first ?? null, row.holder?.last ?? null) ?? ''}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(row);
  }

  return out;
}

const MAX_LAB_HTML_BYTES = 4 * 1024 * 1024;
const MAX_CANVASS_PDF_BYTES = 25 * 1024 * 1024;

export async function readKsEvenYearCities(
  ctx: RunContext,
  options: { readonly canvassFeeds?: readonly KsCountyCanvassFeed[] } = {},
): Promise<DirectoryRead> {
  const feeds = options.canvassFeeds ?? KS_2026_COUNTY_CANVASS_FEEDS;
  let holders2024: readonly DirectoryRow[] = [];
  let labFetched = false;
  let documents = 0;
  let unread = 0;

  const labBody = await fetchBody(ctx, KS_LAB_2024_URL, {
    class: 'adapter',
    maxBytes: MAX_LAB_HTML_BYTES,
    state: 'KS',
  });
  if (labBody.kind === 'ok') {
    const html = new TextDecoder().decode(labBody.bytes);
    holders2024 = parseKsLab2024Html(html, ctx.today, KS_LAB_2024_URL);
    labFetched = true;
    documents += 1;
  }

  const winners2026: DirectoryRow[] = [];
  let canvassFetched = 0;

  for (const feed of feeds) {
    if (feed.official === false) {
      // Unofficial or non-final county papers stay held until certified official results publish.
      unread += 1;
      continue;
    }
    const feedBody = await fetchBody(ctx, feed.url, {
      class: 'adapter',
      maxBytes: MAX_CANVASS_PDF_BYTES,
      state: 'KS',
    });
    if (feedBody.kind !== 'ok' || feedBody.bytes.byteLength === 0) {
      unread += 1;
      continue;
    }
    const isPdf =
      feedBody.bytes.byteLength >= 5 &&
      feedBody.bytes[0] === 0x25 &&
      feedBody.bytes[1] === 0x50 &&
      feedBody.bytes[2] === 0x44 &&
      feedBody.bytes[3] === 0x46 &&
      feedBody.bytes[4] === 0x2d;
    if (!isPdf) {
      unread += 1;
      continue;
    }
    try {
      const parsed = await parseKs2026CountyCanvassPdf(
        feedBody.bytes,
        feed.county,
        feed.url,
        ctx.today,
      );
      winners2026.push(...parsed);
      canvassFetched += 1;
      documents += 1;
    } catch {
      // Unofficial or malformed county PDFs fail closed without breaking other counties.
      unread += 1;
    }
  }

  if (!labFetched && canvassFetched === 0) {
    return readFailure(
      KS_EVEN_YEAR_CITIES_SOURCE.key,
      labBody.kind === 'ok' ? { kind: 'fetch_error', url: KS_LAB_2024_URL } : labBody,
    );
  }

  const merged = mergeKsEvenYearCityHolders(holders2024, winners2026, ctx.today);
  return {
    kind: 'ok',
    directory: KS_EVEN_YEAR_CITIES_SOURCE.key,
    rows: merged,
    counts: countsOf(merged, documents, 0, unread),
    refused: [],
    failed: [],
    unreadLines: [],
  };
}
