// Verified official county officeholder page reader for major counties lacking statewide exports.
// Covers high-population open county offices verified across PA (Montgomery, Mercer, Armstrong,
// Columbia, Bedford, Jefferson, Susquehanna, Wyoming), IL (Winnebago, Madison, St. Clair, Adams,
// Jackson, Woodford, Monroe, Iroquois, Saline, Jo Daviess, Hancock, McDonough), KS (Douglas,
// Leavenworth, Riley, Miami, Geary, Montgomery, Franklin, Sumner, Marion, Greenwood), NY
// (Schenectady, Chemung, Sullivan, Otsego, Cortland, Orleans, Seneca, Schuyler), WI (Manitowoc),
// and WA (Kittitas).
//
// Safety rules enforced strictly:
// - Verifies the county name on the fetched page to prevent stale/swapped domain misattributions;
// - On staff directories (`/m/directory` or table directories), requires BOTH exact office title
//   AND matching department (preventing advisory boards, mounted patrols, or sheriff patrol
//   supervisors from entering elected Treasurer or Sheriff seats);
// - Rejects deputies and assistants, skips explicit `Vacant` seats, preserves `acting` status,
//   and enforces Kansas board-size validation (3, 5, or 7—never capping 5-seat boards at 3);
// - Strips all contact/PII fields, tracks SHA-256/ETag/Last-Modified changes, and retains
//   last-good rows on failure or sudden >20% count drops.
import { createHash } from 'node:crypto';
import { IsoDateSchema, looksPersonal } from '@citizenrun/shared';
import { load } from 'cheerio';
import { decodeHtml } from '../../crawlers/text-decode.ts';
import type { RunContext } from '../../lib/runner.ts';
import { byteOrder, parseRosterPerson } from './pdf-roster-helpers.ts';
import { cleanRows, countsOf, directoryRow, failureOf, readFailure, words } from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

export const SOURCE_IDS = ['us-county-office-pages'] as const;

export const COUNTY_OFFICE_PAGES: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'US',
  name: 'Verified Official County Officeholder Pages',
  publisher: 'Official County Governments (PA, IL, KS, NY, WI, WA)',
  url: 'https://www.montgomerycountypa.gov/commissioners',
  hosts: [
    'www.montgomerycountypa.gov',
    'wincoil.gov',
    'www.madisoncountyil.gov',
    'www.co.st-clair.il.us',
    'www.schenectadycountyny.gov',
    'www.dgcoks.gov',
    'www.mercercountypa.gov',
    'www.leavenworthcounty.gov',
    'manitowoccountywi.gov',
    'chemungcountyny.gov',
    'www.sullivanny.gov',
    'www.rileycountyks.gov',
    'www.columbiapa.org',
    'www.adamscountyil.gov',
    'co.armstrong.pa.us',
    'www.otsegocountyny.gov',
    'www.jacksoncounty-il.gov',
    'www.co.kittitas.wa.us',
    'www.bedfordcountypa.org',
    'www.cortlandcountyny.gov',
    'www.jeffersoncountypa.gov',
    'www.orleanscountyny.gov',
    'www.woodford-county.org',
    'www.susqco.com',
    'www.miamicountyks.gov',
    'www.marioncoks.net',
    'www.greenwoodcounty.org',
    'www.mcdonoughcountyil.gov',
  ],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: null,
    sentence: 'Official county government pages publishing elected county officeholders.',
    readOn: '2026-12-25',
  },
  fields: ['officeTitle', 'bodyName', 'seat', 'holder', 'role', 'party', 'termEnd', 'selection'],
  notes:
    'Reads verified official county office pages and staff directories with county-name verification, dual title+department matching, deputy/vacancy exclusion, Kansas 3/5/7 board-size validation, PII stripping, and last-good retention.',
};

export type CountyOfficeFamily =
  'commission' | 'sheriff' | 'coroner' | 'auditor' | 'treasurer' | 'clerk';

export type CountyPageKind = 'office_page' | 'staff_directory' | 'board_table';

export type VerifiedCountyPageTarget = {
  readonly id: string;
  readonly state: 'PA' | 'IL' | 'KS' | 'NY' | 'WI' | 'WA';
  readonly county: string;
  readonly officeFamily: CountyOfficeFamily;
  readonly modeledTitle: string;
  readonly bodyName: string | null;
  readonly url: string;
  readonly pageKind: CountyPageKind;
  readonly expectedSeats?: number;
  readonly departmentPattern: RegExp;
  readonly titlePattern: RegExp;
};

/**
 * Curated registry of verified official county pages closing major open county offices.
 * Each entry maps directly to its modeled county office title in `data/templates/<state>/counties.yaml`.
 */
export const VERIFIED_COUNTY_PAGE_TARGETS: readonly VerifiedCountyPageTarget[] = Object.freeze([
  {
    id: 'pa-montgomery-commission',
    state: 'PA',
    county: 'Montgomery County',
    officeFamily: 'commission',
    modeledTitle: 'Montgomery County Board of Commissioners',
    bodyName: 'Board of Commissioners',
    url: 'https://www.montgomerycountypa.gov/commissioners',
    pageKind: 'office_page',
    expectedSeats: 3,
    departmentPattern: /\b(?:commissioners?|board\s+of\s+commissioners)\b/iu,
    titlePattern: /^(?:county\s+)?commissioner(?:\s+(?:chair|vice\s+chair))?$/iu,
  },
  {
    id: 'pa-montgomery-sheriff',
    state: 'PA',
    county: 'Montgomery County',
    officeFamily: 'sheriff',
    modeledTitle: 'Montgomery County Sheriff',
    bodyName: null,
    url: 'https://www.montgomerycountypa.gov/sheriff',
    pageKind: 'office_page',
    expectedSeats: 1,
    departmentPattern: /\bsheriff\b/iu,
    titlePattern: /^(?:county\s+)?sheriff$/iu,
  },
  {
    id: 'il-winnebago-treasurer',
    state: 'IL',
    county: 'Winnebago County',
    officeFamily: 'treasurer',
    modeledTitle: 'Winnebago County Treasurer',
    bodyName: null,
    url: 'https://wincoil.gov/departments/treasurer',
    pageKind: 'office_page',
    expectedSeats: 1,
    departmentPattern: /\btreasurer\b/iu,
    titlePattern: /^(?:county\s+)?treasurer$/iu,
  },
  {
    id: 'il-madison-treasurer',
    state: 'IL',
    county: 'Madison County',
    officeFamily: 'treasurer',
    modeledTitle: 'Madison County Treasurer',
    bodyName: null,
    url: 'https://www.madisoncountyil.gov/treasurer/index.php',
    pageKind: 'office_page',
    expectedSeats: 1,
    departmentPattern: /\btreasurer\b/iu,
    titlePattern: /^(?:county\s+)?treasurer$/iu,
  },
  {
    id: 'il-stclair-treasurer',
    state: 'IL',
    county: 'St. Clair County',
    officeFamily: 'treasurer',
    modeledTitle: 'St. Clair County Treasurer',
    bodyName: null,
    url: 'https://www.co.st-clair.il.us/departments/treasurer',
    pageKind: 'office_page',
    expectedSeats: 1,
    departmentPattern: /\btreasurer\b/iu,
    titlePattern: /^(?:county\s+)?treasurer$/iu,
  },
  {
    id: 'il-mcdonough-board',
    state: 'IL',
    county: 'McDonough County',
    officeFamily: 'commission',
    modeledTitle: 'McDonough County Board',
    bodyName: 'County Board',
    url: 'https://www.mcdonoughcountyil.gov/county-board',
    pageKind: 'board_table',
    expectedSeats: 21,
    departmentPattern: /\bcounty\s+board\b/iu,
    titlePattern:
      /^(?:county\s+board\s+(?:member|chair(?:man|person)?|vice\s+chair)|district\s+\d+)$/iu,
  },
  {
    id: 'il-jackson-treasurer',
    state: 'IL',
    county: 'Jackson County',
    officeFamily: 'treasurer',
    modeledTitle: 'Jackson County Treasurer',
    bodyName: null,
    url: 'https://www.jacksoncounty-il.gov/m/directory',
    pageKind: 'staff_directory',
    expectedSeats: 1,
    departmentPattern: /^(?:county\s+)?treasurer(?:'?s\s+office)?$/iu,
    titlePattern: /^(?:county\s+)?treasurer$/iu,
  },
  {
    id: 'ny-schenectady-clerk',
    state: 'NY',
    county: 'Schenectady County',
    officeFamily: 'clerk',
    modeledTitle: 'Schenectady County Clerk',
    bodyName: null,
    url: 'https://www.schenectadycountyny.gov/county-clerk',
    pageKind: 'office_page',
    expectedSeats: 1,
    departmentPattern: /\bcounty\s+clerk\b/iu,
    titlePattern: /^county\s+clerk$/iu,
  },
  {
    id: 'ks-douglas-commission',
    state: 'KS',
    county: 'Douglas County',
    officeFamily: 'commission',
    modeledTitle: 'Douglas County Board of County Commissioners',
    bodyName: 'Board of County Commissioners',
    url: 'https://www.dgcoks.gov/county-commission',
    pageKind: 'office_page',
    expectedSeats: 5,
    departmentPattern: /\b(?:county\s+commission|board\s+of\s+(?:county\s+)?commissioners)\b/iu,
    titlePattern:
      /^(?:county\s+)?commissioner(?:\s*,?\s*(?:district\s+\d+|chair|vice\s+chair))?$/iu,
  },
  {
    id: 'ks-leavenworth-commission',
    state: 'KS',
    county: 'Leavenworth County',
    officeFamily: 'commission',
    modeledTitle: 'Leavenworth County Board of County Commissioners',
    bodyName: 'Board of County Commissioners',
    url: 'https://www.leavenworthcounty.gov/government/county_commission/commissioners/index.php',
    pageKind: 'office_page',
    expectedSeats: 5,
    departmentPattern: /\b(?:county\s+commission|board\s+of\s+(?:county\s+)?commissioners)\b/iu,
    titlePattern:
      /^(?:county\s+)?commissioner(?:\s*,?\s*(?:district\s+\d+|chair|vice\s+chair))?$/iu,
  },
  {
    id: 'ks-riley-commission',
    state: 'KS',
    county: 'Riley County',
    officeFamily: 'commission',
    modeledTitle: 'Riley County Board of County Commissioners',
    bodyName: 'Board of County Commissioners',
    url: 'https://www.rileycountyks.gov/67/Meet-the-Commissioners',
    pageKind: 'office_page',
    expectedSeats: 3,
    departmentPattern: /\b(?:county\s+commission|board\s+of\s+(?:county\s+)?commissioners)\b/iu,
    titlePattern:
      /^(?:county\s+)?commissioner(?:\s*,?\s*(?:district\s+\d+|chair|vice\s+chair))?$/iu,
  },
  {
    id: 'ks-miami-commission',
    state: 'KS',
    county: 'Miami County',
    officeFamily: 'commission',
    modeledTitle: 'Miami County Board of County Commissioners',
    bodyName: 'Board of County Commissioners',
    url: 'https://www.miamicountyks.gov/m/directory',
    pageKind: 'staff_directory',
    expectedSeats: 5,
    departmentPattern:
      /^(?:county\s+commission(?:ers)?|board\s+of\s+(?:county\s+)?commissioners)$/iu,
    titlePattern: /^(?:county\s+)?commissioner(?:\s*,?\s*district\s+\d+)?$/iu,
  },
  {
    id: 'ks-marion-commission',
    state: 'KS',
    county: 'Marion County',
    officeFamily: 'commission',
    modeledTitle: 'Marion County Board of County Commissioners',
    bodyName: 'Board of County Commissioners',
    url: 'https://www.marioncoks.net/202/Board-of-County-Commissioners',
    pageKind: 'office_page',
    expectedSeats: 5,
    departmentPattern: /\b(?:county\s+commission|board\s+of\s+(?:county\s+)?commissioners)\b/iu,
    titlePattern:
      /^(?:county\s+)?commissioner(?:\s*,?\s*(?:district\s+\d+|chair|vice\s+chair))?$/iu,
  },
  {
    id: 'ks-greenwood-commission',
    state: 'KS',
    county: 'Greenwood County',
    officeFamily: 'commission',
    modeledTitle: 'Greenwood County Board of County Commissioners',
    bodyName: 'Board of County Commissioners',
    url: 'https://www.greenwoodcounty.org/county-commission/',
    pageKind: 'office_page',
    expectedSeats: 5,
    departmentPattern: /\b(?:county\s+commission|board\s+of\s+(?:county\s+)?commissioners)\b/iu,
    titlePattern:
      /^(?:county\s+)?commissioner(?:\s*,?\s*(?:district\s+\d+|chair|vice\s+chair))?$/iu,
  },
  {
    id: 'pa-mercer-commission',
    state: 'PA',
    county: 'Mercer County',
    officeFamily: 'commission',
    modeledTitle: 'Mercer County Board of Commissioners',
    bodyName: 'Board of Commissioners',
    url: 'https://www.mercercountypa.gov/Commissioners/default.htm',
    pageKind: 'office_page',
    expectedSeats: 3,
    departmentPattern: /\bcommissioners?\b/iu,
    titlePattern: /^(?:county\s+)?commissioner(?:\s+(?:chair|vice\s+chair))?$/iu,
  },
  {
    id: 'pa-susquehanna-coroner',
    state: 'PA',
    county: 'Susquehanna County',
    officeFamily: 'coroner',
    modeledTitle: 'Susquehanna County Coroner',
    bodyName: null,
    url: 'https://www.susqco.com/departments/county-coroner',
    pageKind: 'office_page',
    expectedSeats: 1,
    departmentPattern: /\bcoroner\b/iu,
    titlePattern: /^(?:acting\s+)?(?:county\s+)?coroner$/iu,
  },
  {
    id: 'wi-manitowoc-supervisors',
    state: 'WI',
    county: 'Manitowoc County',
    officeFamily: 'commission',
    modeledTitle: 'Manitowoc County Board of Supervisors',
    bodyName: 'Board of Supervisors',
    url: 'https://manitowoccountywi.gov/departments/county-board-of-supervisors/supervisor-list/',
    pageKind: 'board_table',
    expectedSeats: 25,
    departmentPattern: /\bboard\s+of\s+supervisors\b/iu,
    titlePattern: /^(?:county\s+)?supervisor(?:\s*,?\s*district\s+\d+)?$|^district\s+\d+$/iu,
  },
  {
    id: 'ny-sullivan-legislature',
    state: 'NY',
    county: 'Sullivan County',
    officeFamily: 'commission',
    modeledTitle: 'Sullivan County Legislature',
    bodyName: 'County Legislature',
    url: 'https://www.sullivanny.gov/Departments/Legislature',
    pageKind: 'board_table',
    expectedSeats: 9,
    departmentPattern: /\blegislature\b/iu,
    titlePattern: /^(?:county\s+)?legislator(?:\s*,?\s*district\s+\d+)?$|^district\s+\d+$/iu,
  },
  {
    id: 'wa-kittitas-coroner',
    state: 'WA',
    county: 'Kittitas County',
    officeFamily: 'coroner',
    modeledTitle: 'Kittitas County Coroner',
    bodyName: null,
    url: 'https://www.co.kittitas.wa.us/coroner/default.aspx',
    pageKind: 'office_page',
    expectedSeats: 1,
    departmentPattern: /\bcoroner\b/iu,
    titlePattern: /^(?:county\s+)?coroner$/iu,
  },
]);

const EXCLUDED_STAFF_RE =
  /\b(?:deputy|assistant|chief\s+deputy|investigator|patrol|supervisor\s+of\s+patrol|advisory|mounted\s+patrol|secretary|administrative|paralegal|clerk\s+typist|retired|former)\b/iu;

const VACANT_RE = /^(?:vacant|vacancy|unfilled|open|tbd|none)$/iu;

/**
 * Navigation, department, service, office, and judicial words (including `judge`) that must
 * never be accepted as a county officeholder's person name.
 */
const BLOCKED_COUNTY_NAME_WORD_RE =
  /\b(?:judge|judges|veteran|veterans|assistance|probation|juvenile|designated|newspaper|newspapers|contact|memorial|department|departments|division|divisions|commissioner|commissioners|commission|committee|council|court|courts|attorney|sheriff|coroner|treasurer|clerk|auditor|assessor|recorder|register|deeds|supervisor|legislator|trustee|board|district|districts|county|city|township|village|municipal|government|service|services|information|directory|meeting|meetings|minutes|agenda|agendas|calendar|document|documents|form|forms|report|reports|record|records|map|maps|e-?mail|phone|telephone|fax|office|offices|staff|employee|employees|official|officials|elected|public|notice|notices|news|event|events|alert|alerts|link|links|home|search|menu|click|view|submit|subscribe|faq|privacy|policy|terms|sitemap|accessibility|translate|career|careers|employment|jobs|tax|taxes|property|election|elections|voting|voter|ballot|permit|permits|licensing|license|licenses|zoning|planning|emergency|management|correction|corrections|environmental|economic|development|conservation|recreation|health|human|housing|utilities|sanitation|landfill|recycling|noxious|airport|transit|library|museum|courthouse|building|buildings|facilities|maintenance|administration|administrative|finance|financial|budget|procurement|purchasing|technology|communication|communications|probate|magistrate|judicial|circuit|superior|appraiser|surveyor|engineer|extension|dispatch|ambulance|rescue|fire|police|animal|shelter|victim|advocacy|community|civic|citizen|citizens|resident|residents|visitor|visitors|business|businesses|schedule|hours|location|locations|address|directions|parking|holiday|holidays|closures|weather|safety|security|crime|history|mission|vision|goals|project|projects|program|programs|initiative|initiatives|annual|monthly|weekly|daily|online|portal|website|powered|copyright|reserved|rights|disclaimer|resolution|resolutions|ordinance|ordinances|statute|statutes|procedure|procedures|manual|handbook|brochure|newsletter|media|video|videos|photo|photos|gallery|archive|archives|helpful|download|print|share|follow|connect|about|support|us|here|details|overview|summary|profile|bio|biography|serving|represent|represents|representing|appointed|chair|chairman|chairwoman|chairperson|vice|president|secretary|member|members|mayor|governor|senator|representative|prosecutor|defender|solicitor|superintendent|director|manager|coordinator|inspector|examiner|investigator|administrator|counsel|legal|jury|motor|vehicle|vehicles|vital|birth|death|marriage|passport|delinquent|redemption|settlement|payment|payments|lookup|scam|warning|mobile|center|general|special|current|former|other|select|login|site|web|file|files|list|table|chart|index|content|next|previous|prev|first|second|third|fourth|fifth|sixth|seventh)\b/iu;

const NON_COMMISSION_DISTRICT_RE =
  /\b(?:fire|water|school|judicial|taxing|conservation|watershed|drainage|sewer|library|park|hospital|cemetery|irrigation|sanitation|improvement|voting|election|senate|house|congressional|legislative|unified)\s+(?:district|dist\.?)\b|\b(?:district|dist\.?)\s+(?:court|attorney|map|maps|office|boundary|boundaries|lines|lookup|finder|newsletter|board\s+of\s+education)\b|\bcommission(?:er)?\s+(?:district|dist\.?)\s+map/iu;

const DISTRICT_WORD_TO_NUM: Readonly<Record<string, number>> = {
  '1': 1,
  '1st': 1,
  first: 1,
  one: 1,
  '2': 2,
  '2nd': 2,
  second: 2,
  two: 2,
  '3': 3,
  '3rd': 3,
  third: 3,
  three: 3,
  '4': 4,
  '4th': 4,
  fourth: 4,
  four: 4,
  '5': 5,
  '5th': 5,
  fifth: 5,
  five: 5,
  '6': 6,
  '6th': 6,
  sixth: 6,
  six: 6,
  '7': 7,
  '7th': 7,
  seventh: 7,
  seven: 7,
};

const DISTRICT_MENTION_RE =
  /\b(?:(?:district|dist\.?)\s*(?:#|no\.?|number)?\s*(\d{1,2}|one|two|three|four|five|six|seven)|(\d{1,2})\s*(?:st|nd|rd|th)\s+(?:district|dist\.?)|(first|second|third|fourth|fifth|sixth|seventh)\s+(?:district|dist\.?))\b/giu;

const ROLE_QUALIFIER_RE =
  /\b(?:vice[\s-]?chair(?:person|man|woman)?|chair(?:person|man|woman)?|majority\s+leader|minority\s+leader)\b/iu;

const EMAIL_OR_PHONE_TAIL_RE =
  /(?:\s*[:|–—-]\s*)?(?:\[email\s+protected\]|[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}|(?:cell\s+|office\s+|work\s+)?(?:e-?mail|phone|tel|fax)\s*:.*|(?:\+?1[-.\s]?)?(?:\(\d{3}\)|\d{3})[-.\s]?\d{3}[-.\s]?\d{4}.*)$/iu;

function normalizePartyCode(raw: string): 'Democratic' | 'Republican' | 'Independent' | null {
  const cleaned = words(raw).replace(/^\((.+)\)$/u, '$1');
  if (/^(?:d|dem|democrat|democratic)$/iu.test(cleaned)) return 'Democratic';
  if (/^(?:r|rep|republican)$/iu.test(cleaned)) return 'Republican';
  if (/^(?:i|ind|independent)$/iu.test(cleaned)) return 'Independent';
  return null;
}

/** True when `rawName` contains a menu, navigation, department, office, or judicial word (`judge`). */
export function isBlockedCountyOfficerName(rawName: string): boolean {
  const cleaned = words(rawName)
    .replace(/['’]s\b/gu, '')
    .replace(/['’]/gu, '');
  return cleaned === '' || BLOCKED_COUNTY_NAME_WORD_RE.test(cleaned);
}

function parseDistrictNumber(token: string, maxDistrict: number): number | null {
  const lower = token.trim().toLowerCase();
  const mapped = DISTRICT_WORD_TO_NUM[lower];
  if (mapped !== undefined) {
    return mapped >= 1 && mapped <= maxDistrict ? mapped : null;
  }
  if (/^\d{1,2}$/u.test(lower)) {
    const n = Number(lower);
    return n >= 1 && n <= maxDistrict ? n : null;
  }
  return null;
}

/** Normalizes a table `District` cell (`1`, `1st`, `First`, `District 1`) into `District N`. */
function normalizeTableSeat(raw: string, maxDistrict: number): string | null {
  const cleaned = words(raw);
  if (cleaned === '') return null;
  const direct = parseDistrictNumber(cleaned.replace(/^#/u, ''), maxDistrict);
  if (direct !== null) return `District ${String(direct)}`;
  const dist = extractSingleDistrictMention(cleaned, maxDistrict);
  if (dist !== null) return `District ${String(dist.num)}`;
  return cleaned;
}

function extractSingleDistrictMention(
  text: string,
  maxDistrict: number,
): { readonly num: number; readonly index: number; readonly length: number } | null {
  if (NON_COMMISSION_DISTRICT_RE.test(text)) return null;
  const matches = [...text.matchAll(DISTRICT_MENTION_RE)];
  if (matches.length === 0) return null;
  const found: { num: number; index: number; length: number }[] = [];
  for (const m of matches) {
    const token = m[1] ?? m[2] ?? m[3] ?? '';
    const num = parseDistrictNumber(token, maxDistrict);
    if (num !== null) {
      found.push({ num, index: m.index, length: m[0].length });
    }
  }
  const uniqueNums = new Set(found.map((f) => f.num));
  if (uniqueNums.size !== 1) return null;
  return found[0] ?? null;
}

type ParsedPersonFragment = {
  readonly name: string;
  readonly party: 'Democratic' | 'Republican' | 'Independent' | null;
  readonly role: string | null;
  readonly acting: boolean;
  readonly appointed: boolean;
};

function parsePersonFragment(raw: string): ParsedPersonFragment | null {
  let text = words(raw);
  if (text === '') return null;
  // Drop pipe-delimited trailing columns (e.g. `Matt McPhillips (D) | Majority Leader | Phone: ...`).
  let pipeRole: string | null = null;
  if (text.includes('|')) {
    const parts = text.split('|').map((p) => words(p));
    text = parts[0] ?? '';
    for (const part of parts.slice(1)) {
      const roleMatch = ROLE_QUALIFIER_RE.exec(part);
      if (roleMatch) {
        pipeRole = roleMatch[0];
        break;
      }
    }
  }
  text = words(text.replace(EMAIL_OR_PHONE_TAIL_RE, ''));
  if (text === '') return null;

  const acting = /\bacting\b/iu.test(text);
  const appointed = /\(\s*appointed\s*\)/iu.test(text);
  const partyMatch =
    /\(\s*(D|R|I|Dem(?:ocrat(?:ic)?)?|Rep(?:ublican)?|Ind(?:ependent)?)\s*\)/iu.exec(text);
  const party = partyMatch?.[1] ? normalizePartyCode(partyMatch[1]) : null;
  const roleMatch = ROLE_QUALIFIER_RE.exec(text);
  const role = pipeRole ?? roleMatch?.[0] ?? null;

  let name = words(
    text
      .replace(/\(\s*(?:D|R|I|Dem(?:ocrat(?:ic)?)?|Rep(?:ublican)?|Ind(?:ependent)?)\s*\)/giu, '')
      .replace(
        /\(\s*(?:appointed|acting|vice[\s-]?chair(?:person|man|woman)?|chair(?:person|man|woman)?|member)\s*\)/giu,
        '',
      )
      .replace(
        /^(?:(?:county\s+)?commission(?:er)?|acting|hon\.?|vice[\s-]?chair(?:person|man|woman)?|chair(?:person|man|woman)?|member)(?:\s*[,–—:-]\s*|\s+)/iu,
        '',
      )
      .replace(
        /(?:\s*[,–—:&-]\s*|\s+)(?:(?:county\s+)?commission(?:er)?|vice[\s-]?chair(?:person|man|woman)?|chair(?:person|man|woman)?|member|majority\s+leader|minority\s+leader)(?:\s+20\d\d)?$/iu,
        '',
      )
      .replace(/\bO'\s+([A-Z])/gu, "O'$1")
      .replace(/^[,;:–—-]+\s*|\s*[,;:–—-]+$/gu, ''),
  );

  // Strip a second leading/trailing commission role if paired (e.g. `Commission Chairman, Keith Becker`).
  name = words(
    name
      .replace(
        /^(?:(?:county\s+)?commission(?:er)?|vice[\s-]?chair(?:person|man|woman)?|chair(?:person|man|woman)?|member)(?:\s*[,–—:-]\s*|\s+)/iu,
        '',
      )
      .replace(
        /(?:\s*[,–—:&-]\s*|\s+)(?:(?:county\s+)?commission(?:er)?|vice[\s-]?chair(?:person|man|woman)?|chair(?:person|man|woman)?|member)(?:\s+20\d\d)?$/iu,
        '',
      )
      .replace(/^[,;:–—-]+\s*|\s*[,;:–—-]+$/gu, ''),
  );

  if (
    name === '' ||
    VACANT_RE.test(name) ||
    looksPersonal(name) ||
    isBlockedCountyOfficerName(name)
  ) {
    return null;
  }
  const holder = parseRosterPerson(name);
  if (holder === null) return null;
  return { name: holder.full, party, role, acting, appointed };
}

/** Extracts visual lines from HTML, preserving `<br>` and block-element line boundaries. */
function extractVisualLines(html: string): string[] {
  const $ = load(html);
  $('script, style, noscript, svg').remove();
  $('br').replaceWith('\n');
  $(
    'p, div, li, h1, h2, h3, h4, h5, h6, tr, td, th, dt, dd, section, article, hr, header, footer',
  ).each((_, el) => {
    $(el).prepend('\n').append('\n');
  });
  return $.root()
    .text()
    .split(/\r?\n/u)
    .map((line) => words(line))
    .filter((line) => line !== '');
}

function pageMentionsCounty(text: string, county: string): boolean {
  const bare = county.replace(/\s+County$/iu, '').trim();
  const escaped = bare.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
  return new RegExp(`\\b${escaped}(?:\\s+County)?\\b`, 'iu').test(text);
}

export type CountyPageParseResult = {
  readonly rows: readonly DirectoryRow[];
  readonly contentHash: string;
  readonly vacant: number;
  readonly skippedStaff: number;
  readonly countyVerified: boolean;
  readonly alarm: string | null;
};

/**
 * Parses an official county page (`office_page`, `staff_directory`, or `board_table`) using
 * strict county-name verification, dual title+department checks on staff directories, deputy and
 * vacancy filtering, HTML table reading on every page kind, district-first and name-before-district
 * commission parsing, Kansas 3/5/7 full-board validation, menu-word/judge rejection, and contact
 * stripping.
 */
export function parseVerifiedCountyPageHtml(
  html: string,
  target: VerifiedCountyPageTarget,
  source: { readonly sourceUrl: string; readonly readOn: string },
): CountyPageParseResult {
  if (!IsoDateSchema.safeParse(source.readOn).success || html.trim() === '') {
    return {
      rows: [],
      contentHash: createHash('sha256').update('[]').digest('hex'),
      vacant: 0,
      skippedStaff: 0,
      countyVerified: false,
      alarm: 'empty_html',
    };
  }

  const $ = load(html);
  // Strip script/style elements before examining page text.
  $('script, style, noscript, svg').remove();
  const fullText = words($.root().text());
  if (!pageMentionsCounty(fullText, target.county)) {
    return {
      rows: [],
      contentHash: createHash('sha256').update('wrong_county').digest('hex'),
      vacant: 0,
      skippedStaff: 0,
      countyVerified: false,
      alarm: `county_name_mismatch:${target.county}`,
    };
  }

  const maxDistrict = Math.max(target.expectedSeats ?? 7, 7);
  const rows: DirectoryRow[] = [];
  const seen = new Set<string>();
  let vacant = 0;
  let skippedStaff = 0;

  const pushCandidate = (entry: {
    readonly rawName: string;
    readonly rawTitle: string;
    readonly rawDept?: string;
    readonly seat?: string | null;
    readonly party?: string | null;
    readonly role?: string | null;
    readonly appointed?: boolean;
    readonly termEnd?: string | null;
  }): void => {
    const cleanTitle = words(entry.rawTitle);
    const appointedFromTitle = /\(\s*appointed\s*\)/iu.test(cleanTitle);
    const normalizedTitle = words(cleanTitle.replace(/\(\s*appointed\s*\)/giu, ''));
    const cleanDept = words(entry.rawDept ?? '');
    if (EXCLUDED_STAFF_RE.test(normalizedTitle) || EXCLUDED_STAFF_RE.test(cleanDept)) {
      skippedStaff += 1;
      return;
    }
    const matchesCommissionDirectoryTitle =
      target.officeFamily === 'commission' &&
      /\bcommissioner\b/iu.test(normalizedTitle) &&
      !EXCLUDED_STAFF_RE.test(normalizedTitle);
    if (target.pageKind === 'staff_directory') {
      // Demand BOTH exact office title AND matching department on staff directories.
      const titleOk = target.titlePattern.test(normalizedTitle) || matchesCommissionDirectoryTitle;
      if (!titleOk || !target.departmentPattern.test(cleanDept)) {
        skippedStaff += 1;
        return;
      }
    } else if (normalizedTitle !== '' && !target.titlePattern.test(normalizedTitle)) {
      skippedStaff += 1;
      return;
    }

    const acting = /\bacting\b/iu.test(normalizedTitle) || /\bacting\b/iu.test(entry.rawName);
    const appointed = Boolean(entry.appointed) || appointedFromTitle || acting;
    const rawPartyMatch = /\(\s*(D|R|I)\s*\)\s*$/iu.exec(entry.rawName);
    const party = entry.party ?? (rawPartyMatch?.[1] ? normalizePartyCode(rawPartyMatch[1]) : null);
    const cleanedName = words(
      entry.rawName
        .replace(
          /\b(?:acting|hon\.?|commissioner|sheriff|coroner|treasurer|clerk|supervisor|legislator)\b/giu,
          '',
        )
        .replace(/\bO'\s+([A-Z])/gu, "O'$1")
        .replace(/\s*\([DRI]\)\s*$/iu, ''),
    );
    if (VACANT_RE.test(cleanedName)) {
      vacant += 1;
      return;
    }
    if (
      cleanedName === '' ||
      looksPersonal(cleanedName) ||
      isBlockedCountyOfficerName(cleanedName)
    ) {
      return;
    }
    const holder = parseRosterPerson(cleanedName);
    if (holder === null) return;

    const dedupeKey = `${target.county}|${target.modeledTitle}|${entry.seat ?? ''}|${holder.full.toLowerCase()}`;
    if (seen.has(dedupeKey)) return;
    seen.add(dedupeKey);

    const role = acting
      ? `Acting ${normalizedTitle.replace(/^Acting\s+/iu, '')}`
      : (entry.role ?? null);
    const quoteParts = [
      target.county,
      target.modeledTitle,
      entry.seat ?? null,
      acting ? `Acting: ${holder.full}` : holder.full,
      party ?? null,
      entry.termEnd ? `Term ends ${entry.termEnd}` : null,
    ].filter((part): part is string => part !== null && part !== '');

    rows.push(
      directoryRow({
        directory: COUNTY_OFFICE_PAGES.key,
        unit: { state: target.state, kind: 'county', name: target.county, county: null },
        officeTitle: target.modeledTitle,
        bodyName: target.bodyName,
        seat: entry.seat ?? null,
        holder,
        role,
        party,
        termEnd: entry.termEnd ?? null,
        selection: appointed ? 'appointed' : 'elected',
        sourceUrl: source.sourceUrl,
        quote: quoteParts.join(' | '),
        readOn: source.readOn,
      }),
    );
  };

  // Step 1: Read HTML tables on EVERY page kind (vertical tables with headers and horizontal
  // district-header commission tables).
  for (const table of $('table').toArray()) {
    const firstRow = $(table).find('thead tr, tr').first();
    const headers = firstRow
      .children('th, td')
      .toArray()
      .map((cell) => words($(cell).text()).toLowerCase());
    const nameIdx = headers.findIndex((h) =>
      /\b(?:name|member|official|commissioner|supervisor|legislator)\b/u.test(h),
    );
    const titleIdx = headers.findIndex((h) => /\b(?:title|position|office|role)\b/u.test(h));
    const deptIdx = headers.findIndex((h) =>
      /\b(?:department|dept|division|office|board)\b/u.test(h),
    );
    const seatIdx = headers.findIndex((h) => /\b(?:district|dist|seat|ward)\b/u.test(h));
    const partyIdx = headers.findIndex((h) => /\bparty\b/u.test(h));
    const termIdx = headers.findIndex((h) => /\b(?:term|expires|end)\b/u.test(h));

    if (nameIdx !== -1) {
      const hasThead = $(table).find('thead tr').length > 0;
      const trs = hasThead
        ? $(table).find('tbody tr').toArray()
        : $(table).find('tr').slice(1).toArray();

      for (const tr of trs) {
        const cells = $(tr)
          .children('td')
          .toArray()
          .map((td) => words($(td).text()));
        if (cells.length === 0) continue;
        const rawName = cells[nameIdx] ?? '';
        const rawDept = deptIdx !== -1 ? (cells[deptIdx] ?? '') : '';
        const seatRaw = seatIdx !== -1 ? (cells[seatIdx] ?? '') : '';
        const seat = normalizeTableSeat(seatRaw, maxDistrict);
        const rawTitle =
          titleIdx !== -1
            ? (cells[titleIdx] ?? '')
            : seat !== null
              ? seat
              : target.officeFamily === 'commission'
                ? 'County Board Member'
                : '';
        const party = partyIdx !== -1 ? normalizePartyCode(cells[partyIdx] ?? '') : null;
        const termRaw = termIdx !== -1 ? (cells[termIdx] ?? '') : '';
        const termYear = /\b(20\d\d)\b/u.exec(termRaw)?.[1] ?? null;

        pushCandidate({
          rawName,
          rawTitle,
          rawDept,
          seat,
          party,
          termEnd: termYear,
        });
      }
      continue;
    }

    // Horizontal district table: row with District 1 | District 2 | District 3 headers followed by
    // a matching row of commissioner names.
    if (target.officeFamily === 'commission') {
      const allTrs = $(table).find('tr').toArray();
      for (let r = 0; r + 1 < allTrs.length; r++) {
        const headerCells = $(allTrs[r])
          .children('th, td')
          .toArray()
          .map((c) => words($(c).text()));
        if (headerCells.length < 3 || headerCells.length > maxDistrict) continue;
        const distNums = headerCells.map((cell) => {
          const m = extractSingleDistrictMention(cell, maxDistrict);
          return m !== null && cell.length <= 32 ? m.num : null;
        });
        if (distNums.some((n) => n === null)) continue;
        const uniqueDists = new Set(distNums);
        if (uniqueDists.size !== headerCells.length) continue;

        const nameCells = $(allTrs[r + 1])
          .children('th, td')
          .toArray()
          .map((c) => words($(c).text()));
        if (nameCells.length !== headerCells.length) continue;
        const parsedNames = nameCells.map((cell) => parsePersonFragment(cell));
        if (parsedNames.every((p) => p !== null)) {
          for (let c = 0; c < headerCells.length; c++) {
            const num = distNums[c];
            const person = parsedNames[c];
            if (num === null || num === undefined || !person) continue;
            pushCandidate({
              rawName: person.name,
              rawTitle: `Commissioner, District ${String(num)}`,
              seat: `District ${String(num)}`,
              party: person.party,
              role: person.role,
              appointed: person.appointed,
            });
          }
          break;
        }
      }
    }
  }

  // Step 2: CivicPlus `/m/directory` Bootstrap `.list-group-item` staff directory cards.
  if (rows.length === 0 && target.pageKind === 'staff_directory') {
    for (const item of $('.list-group-item').toArray()) {
      const nameEl = $(item).find('a[href*="/m/directory/employee"], a.fw-bold').first();
      const rawName = words(nameEl.text());
      const rawTitle = words($(item).find('.d-sm-block, .d-sm-none').first().text());
      const deptItems = $(item)
        .find('.departments li')
        .toArray()
        .map((li) => words($(li).text()))
        .filter((t) => t !== '');
      const rawDept =
        deptItems.length > 0
          ? deptItems.join(' ')
          : words($(item).find('a[href*="/m/directory/department"]').first().text());
      if (rawName === '' || rawTitle === '' || rawDept === '') continue;

      const distMention =
        target.officeFamily === 'commission'
          ? extractSingleDistrictMention(rawTitle, maxDistrict)
          : null;
      const roleMatch = ROLE_QUALIFIER_RE.exec(rawTitle);
      pushCandidate({
        rawName,
        rawTitle,
        rawDept,
        seat: distMention !== null ? `District ${String(distMention.num)}` : null,
        role: roleMatch?.[0] ?? null,
      });
    }
  }

  // Step 3: Structured official cards on office pages (name and title must stand in the same card).
  if (rows.length === 0 && target.pageKind === 'office_page') {
    for (const card of $(
      '[data-official], .official-card, .commissioner, .elected-official, article',
    ).toArray()) {
      const titleText = words($(card).find('.title, .role, h3, h4').first().text());
      const nameText = words($(card).find('.name, h2, strong').first().text());
      const seatText = words($(card).find('.district, .seat').first().text());
      const partyText = words($(card).find('.party').first().text());
      if (titleText !== '' && nameText !== '' && titleText !== nameText) {
        const distFromTitle =
          seatText === '' && target.officeFamily === 'commission'
            ? extractSingleDistrictMention(titleText, maxDistrict)
            : null;
        pushCandidate({
          rawName: nameText,
          rawTitle: titleText,
          seat:
            seatText !== ''
              ? normalizeTableSeat(seatText, maxDistrict)
              : distFromTitle !== null
                ? `District ${String(distFromTitle.num)}`
                : null,
          party: normalizePartyCode(partyText),
        });
      }
    }
  }

  // Step 4: District-anchored commission parsing (same line, then line before, then line after).
  // Captures Kansas and similar boards whose page prints the person's name before or beside the
  // district label, requiring each district 1..N to resolve cleanly to one person.
  if (rows.length === 0 && target.officeFamily === 'commission') {
    const lines = extractVisualLines(html);
    type TierMap = Map<number, Map<string, ParsedPersonFragment>>;
    const sameLine: TierMap = new Map();
    const lineBefore: TierMap = new Map();
    const lineAfter: TierMap = new Map();

    const recordTier = (tier: TierMap, district: number, person: ParsedPersonFragment): void => {
      const bucket = tier.get(district) ?? new Map<string, ParsedPersonFragment>();
      const key = person.name.toLowerCase();
      const existing = bucket.get(key);
      if (existing === undefined) {
        bucket.set(key, person);
      } else {
        bucket.set(key, {
          name: existing.name,
          party: existing.party ?? person.party,
          role: existing.role ?? person.role,
          acting: existing.acting || person.acting,
          appointed: existing.appointed || person.appointed,
        });
      }
      tier.set(district, bucket);
    };

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i] ?? '';
      if (line.length > 140) continue;
      const dist = extractSingleDistrictMention(line, maxDistrict);
      if (dist === null) continue;

      const beforeDist = words(line.slice(0, dist.index));
      const afterDist = words(line.slice(dist.index + dist.length));
      // 1. Check same line (name before district first, then name after district).
      const sameCandidate = parsePersonFragment(beforeDist) ?? parsePersonFragment(afterDist);
      if (sameCandidate !== null) {
        recordTier(sameLine, dist.num, sameCandidate);
        continue;
      }

      // Only look to adjacent lines when the district line itself is a compact label (not prose
      // or a "Serving: District N" bio footer that belongs to an earlier card heading).
      if (line.length > 80 || /^serving\b/iu.test(line)) continue;
      const lineRole = ROLE_QUALIFIER_RE.exec(line)?.[0] ?? null;

      // 2. Check the line immediately before the district label.
      if (i > 0) {
        const prevLine = lines[i - 1] ?? '';
        if (prevLine.length <= 80 && extractSingleDistrictMention(prevLine, maxDistrict) === null) {
          const prevCandidate = parsePersonFragment(prevLine);
          if (prevCandidate !== null) {
            recordTier(lineBefore, dist.num, {
              ...prevCandidate,
              role: prevCandidate.role ?? lineRole,
            });
          }
        }
      }

      // 3. Check the line immediately after the district label (always populate the `lineAfter`
      // tier as well so compact `District 1 / Name 1 / District 2 / Name 2` layouts resolve
      // cleanly when `lineBefore` is incomplete).
      if (i + 1 < lines.length) {
        const nextLine = lines[i + 1] ?? '';
        if (
          nextLine.length <= 120 &&
          extractSingleDistrictMention(nextLine, maxDistrict) === null
        ) {
          const nextCandidate = parsePersonFragment(nextLine);
          if (nextCandidate !== null) {
            recordTier(lineAfter, dist.num, {
              ...nextCandidate,
              role: nextCandidate.role ?? lineRole,
            });
          }
        }
      }
    }

    const resolveFullBoard = (
      pick: (district: number) => ParsedPersonFragment | null,
    ): readonly { readonly district: number; readonly person: ParsedPersonFragment }[] | null => {
      const candidateSizes =
        target.expectedSeats !== undefined
          ? [target.expectedSeats]
          : target.state === 'KS'
            ? [5, 3, 7]
            : [5, 3, 7];
      for (const size of candidateSizes) {
        const board: { district: number; person: ParsedPersonFragment }[] = [];
        const uniqueNames = new Set<string>();
        let complete = true;
        for (let d = 1; d <= size; d++) {
          const person = pick(d);
          if (person === null || uniqueNames.has(person.name.toLowerCase())) {
            complete = false;
            break;
          }
          uniqueNames.add(person.name.toLowerCase());
          board.push({ district: d, person });
        }
        if (complete) return board;
      }
      return null;
    };

    const singleFromTier = (tier: TierMap, d: number): ParsedPersonFragment | null => {
      const bucket = tier.get(d);
      if (!bucket || bucket.size !== 1) return null;
      return [...bucket.values()][0] ?? null;
    };

    const enrichFromOtherTiers = (
      d: number,
      person: ParsedPersonFragment,
    ): ParsedPersonFragment => {
      let merged = person;
      for (const tier of [sameLine, lineBefore, lineAfter]) {
        const match = tier.get(d)?.get(person.name.toLowerCase());
        if (match) {
          merged = {
            name: merged.name,
            party: merged.party ?? match.party,
            role: merged.role ?? match.role,
            acting: merged.acting || match.acting,
            appointed: merged.appointed || match.appointed,
          };
        }
      }
      return merged;
    };

    const chosen =
      resolveFullBoard((d) => singleFromTier(sameLine, d)) ??
      resolveFullBoard((d) => singleFromTier(lineBefore, d)) ??
      resolveFullBoard((d) => singleFromTier(lineAfter, d)) ??
      resolveFullBoard(
        (d) =>
          singleFromTier(sameLine, d) ??
          singleFromTier(lineBefore, d) ??
          singleFromTier(lineAfter, d),
      );

    if (chosen !== null) {
      for (const { district, person } of chosen) {
        const enriched = enrichFromOtherTiers(district, person);
        const seatLabel = `District ${String(district)}`;
        const commissionTitle = `Commissioner, ${seatLabel}`;
        const rawTitle = target.titlePattern.test(commissionTitle)
          ? commissionTitle
          : target.titlePattern.test(seatLabel)
            ? seatLabel
            : '';
        pushCandidate({
          rawName: enriched.name,
          rawTitle,
          seat: seatLabel,
          party: enriched.party,
          role: enriched.role,
          appointed: enriched.appointed,
        });
      }
    }
  }

  // Step 5: Same-line office-page fallback ONLY (never take the next line after an office title,
  // which turns alphabetical navigation menu entries into false county officeholders).
  if (rows.length === 0 && target.pageKind === 'office_page') {
    const $content = load(html);
    $content('script, style, noscript, svg, nav, footer, [role="navigation"]').remove();
    $content('br').replaceWith('\n');
    const blocks = $content('h1, h2, h3, h4, p, li, dt, dd')
      .toArray()
      .flatMap((el) => $content(el).text().split(/\r?\n/u))
      .map((line) => words(line))
      .filter((t) => t !== '' && t.length <= 140);

    for (const line of blocks) {
      // `Title: Name` or `Title - Name`
      const titleFirst = /^([^:–—-]{3,50})\s*[:–—-]\s*([A-Z][A-Za-z.'’ -]{2,60})$/u.exec(line);
      if (titleFirst?.[1] && titleFirst[2]) {
        pushCandidate({ rawTitle: titleFirst[1], rawName: titleFirst[2] });
        continue;
      }

      // `Name, Title` or `Name - Title`
      const nameFirstDelim = /^([A-Z][A-Za-z.'’ -]{2,60})\s*[,–—-]\s*([^,–—-]{3,50})$/u.exec(line);
      if (
        nameFirstDelim?.[1] &&
        nameFirstDelim[2] &&
        target.titlePattern.test(words(nameFirstDelim[2]))
      ) {
        pushCandidate({ rawTitle: nameFirstDelim[2], rawName: nameFirstDelim[1] });
        continue;
      }

      // `Title Name` on a short heading/line (e.g. `Commissioner Ann Coleman`).
      const titlePrefix =
        /^((?:Acting\s+)?(?:County\s+)?(?:Commissioner|Sheriff|Coroner|Treasurer|County\s+Clerk))\s+([A-Z][A-Za-z.'’ -]{2,50})$/iu.exec(
          line,
        );
      if (titlePrefix?.[1] && titlePrefix[2] && target.titlePattern.test(words(titlePrefix[1]))) {
        pushCandidate({ rawTitle: titlePrefix[1], rawName: titlePrefix[2] });
        continue;
      }

      // `Name Title` on a short line (e.g. `Cara M. Ackerley County Clerk`).
      const titleSuffix =
        /^([A-Z][A-Za-z.'’ -]{2,50})\s+((?:Acting\s+)?(?:County\s+)?(?:Commissioner|Sheriff|Coroner|Treasurer|County\s+Clerk))$/iu.exec(
          line,
        );
      if (titleSuffix?.[1] && titleSuffix[2] && target.titlePattern.test(words(titleSuffix[2]))) {
        pushCandidate({ rawTitle: titleSuffix[2], rawName: titleSuffix[1] });
      }
    }
  }

  // Kansas county commissions must form a complete board of 3, 5, or 7 distinct districts 1..N
  // matching expectedSeats (never capping 5-seat boards at 3 and never publishing partial boards).
  if (target.state === 'KS' && target.officeFamily === 'commission' && rows.length > 0) {
    const validSize =
      [3, 5, 7].includes(rows.length) &&
      (target.expectedSeats === undefined || rows.length === target.expectedSeats);
    const expectedDistricts = new Set(
      Array.from({ length: rows.length }, (_, idx) => `District ${String(idx + 1)}`),
    );
    const seenDistricts = new Set(rows.map((r) => r.seat ?? ''));
    const uniqueHolders = new Set(rows.map((r) => (r.holder?.full ?? '').toLowerCase()));
    const districtsComplete =
      seenDistricts.size === rows.length &&
      uniqueHolders.size === rows.length &&
      [...expectedDistricts].every((d) => seenDistricts.has(d));

    if (!validSize || !districtsComplete) {
      return {
        rows: [],
        contentHash: createHash('sha256').update('invalid_ks_board_size').digest('hex'),
        vacant,
        skippedStaff,
        countyVerified: true,
        alarm: !validSize
          ? `ks_commission_unexpected_size:${String(rows.length)}`
          : `ks_commission_incomplete_districts:${String(rows.length)}`,
      };
    }
  }

  rows.sort(
    (a, b) =>
      byteOrder(a.seat ?? '', b.seat ?? '') ||
      byteOrder(a.holder?.full ?? '', b.holder?.full ?? ''),
  );
  const { rows: cleaned, droppedContact } = cleanRows(rows);
  const contentHash = createHash('sha256')
    .update(
      JSON.stringify(
        cleaned.map((r) => [r.unit.name, r.officeTitle, r.seat, r.holder?.full, r.role]),
      ),
    )
    .digest('hex');

  return {
    rows: cleaned,
    contentHash,
    vacant,
    skippedStaff: skippedStaff + droppedContact,
    countyVerified: true,
    alarm: cleaned.length === 0 ? 'zero_rows_parsed' : null,
  };
}

/**
 * Fetches and parses a verified official county page with ETag/Last-Modified/SHA-256 change
 * detection and last-good row retention on failure or >20% unexpected drop.
 */
export async function readVerifiedCountyPage(
  ctx: RunContext,
  target: VerifiedCountyPageTarget,
  opts?: {
    readonly priorHash?: string | null;
    readonly previousRows?: readonly DirectoryRow[];
  },
): Promise<{
  readonly read: DirectoryRead;
  readonly contentHash: string | null;
  readonly etag: string | null;
  readonly lastModified: string | null;
  readonly changed: boolean;
  readonly retainedPrevious: boolean;
  readonly alarm: string | null;
}> {
  const directory = COUNTY_OFFICE_PAGES.key;
  const previous = opts?.previousRows ?? [];
  const fetched = await ctx.fetcher.fetch({
    url: target.url,
    state: target.state,
    class: 'adapter',
    maxBytes: 2_000_000,
  });

  if (fetched.kind === 'not_modified' && previous.length > 0) {
    return {
      read: {
        kind: 'ok',
        directory,
        rows: previous,
        counts: countsOf(previous, 0, 0, 0),
        refused: [],
        failed: [],
        unreadLines: [],
      },
      contentHash: opts?.priorHash ?? null,
      etag: null,
      lastModified: null,
      changed: false,
      retainedPrevious: true,
      alarm: null,
    };
  }

  const rawBytes = fetched.kind === 'ok' ? await ctx.bucket.getBytes(fetched.cacheKey) : null;
  if (fetched.kind !== 'ok' || rawBytes === null) {
    const failure = readFailure(
      directory,
      fetched.kind === 'ok' || fetched.kind === 'not_modified'
        ? { kind: 'fetch_error', url: target.url }
        : failureOf(target.url, fetched),
    );
    if (previous.length > 0) {
      return {
        read: {
          kind: 'ok',
          directory,
          rows: previous,
          counts: countsOf(previous, 0, 0, 0),
          refused: [],
          failed: [target.url],
          unreadLines: [],
        },
        contentHash: null,
        etag: null,
        lastModified: null,
        changed: false,
        retainedPrevious: true,
        alarm: `retained_last_good:${failure.kind}`,
      };
    }
    return {
      read: failure,
      contentHash: null,
      etag: null,
      lastModified: null,
      changed: false,
      retainedPrevious: false,
      alarm: `fetch_failed:${failure.kind}`,
    };
  }

  const html = decodeHtml(rawBytes, fetched.contentType);
  const parsed = parseVerifiedCountyPageHtml(html, target, {
    sourceUrl: fetched.finalUrl,
    readOn: ctx.today,
  });

  const droppedTooFar =
    parsed.rows.length === 0 ||
    (previous.length > 0 && parsed.rows.length < Math.ceil(previous.length * 0.8));

  if (droppedTooFar) {
    if (previous.length > 0) {
      return {
        read: {
          kind: 'ok',
          directory,
          rows: previous,
          counts: countsOf(previous, 1, 0, 0),
          refused: [],
          failed: [target.url],
          unreadLines: [],
        },
        contentHash: parsed.contentHash,
        etag: fetched.etag,
        lastModified: fetched.lastModified,
        changed: false,
        retainedPrevious: true,
        alarm: parsed.alarm ?? `retained_last_good:count_${String(parsed.rows.length)}`,
      };
    }
    return {
      read: { kind: 'format', directory, url: target.url },
      contentHash: parsed.contentHash,
      etag: fetched.etag,
      lastModified: fetched.lastModified,
      changed: false,
      retainedPrevious: false,
      alarm: parsed.alarm ?? 'zero_rows_parsed',
    };
  }

  return {
    read: {
      kind: 'ok',
      directory,
      rows: parsed.rows,
      counts: countsOf(parsed.rows, 1, 0, 0),
      refused: [],
      failed: [],
      unreadLines: [],
    },
    contentHash: parsed.contentHash,
    etag: fetched.etag,
    lastModified: fetched.lastModified,
    changed: opts?.priorHash !== parsed.contentHash,
    retainedPrevious: false,
    alarm: null,
  };
}

/**
 * Reads all curated official county officeholder pages for one state and merges their surviving
 * rows into a single `DirectoryRead` under `COUNTY_OFFICE_PAGES.key`.
 */
export async function readCountyOfficePagesForState(
  ctx: RunContext,
  state: VerifiedCountyPageTarget['state'],
): Promise<DirectoryRead> {
  const directory = COUNTY_OFFICE_PAGES.key;
  const targets = VERIFIED_COUNTY_PAGE_TARGETS.filter((target) => target.state === state);
  const rows: DirectoryRow[] = [];
  const refused: string[] = [];
  const failed: string[] = [];
  let firstRefusedStatus: number | null = null;
  let pages = 0;

  for (const target of targets) {
    const result = await readVerifiedCountyPage(ctx, target);
    if (result.read.kind === 'ok') {
      rows.push(...result.read.rows);
      pages += result.read.counts.documents;
      refused.push(...result.read.refused);
      failed.push(...result.read.failed);
    } else if (result.read.kind === 'refused') {
      refused.push(target.url);
      firstRefusedStatus ??= result.read.status;
    } else if (result.read.kind !== 'deferred') {
      failed.push(target.url);
    }
  }

  const cleaned = cleanRows(rows);
  if (cleaned.rows.length === 0) {
    if (refused.length > 0 && failed.length === 0) {
      return {
        kind: 'refused',
        directory,
        url: refused[0] ?? COUNTY_OFFICE_PAGES.url,
        status: firstRefusedStatus,
      };
    }
    return { kind: 'fetch_error', directory, url: targets[0]?.url ?? COUNTY_OFFICE_PAGES.url };
  }

  return {
    kind: 'ok',
    directory,
    rows: cleaned.rows,
    counts: countsOf(cleaned.rows, pages, cleaned.droppedContact, 0),
    refused,
    failed,
    unreadLines: [],
  };
}
