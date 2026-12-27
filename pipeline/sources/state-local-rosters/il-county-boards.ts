// Illinois county board member page reader covering 45 verified county board HTML pages.
//
// Safety guards enforced strictly:
// 1. Seat-cap guard: every county carries its verified modeled board seat count (from
//    data/verified-board-sizes.yaml and data/board-size-rules/il-county-boards.yaml). If parsing
//    a county page yields more unique board members than seats, that county's rows are quarantined
//    (never emit a board with more names than seats). For counties with a separately-elected
//    countywide Chair (St. Clair, Madison, Tazewell, DuPage), the Chair is separated so district
//    member seats never overflow.
// 2. Handover & November-winner cross-check guard: Illinois county board members elected in
//    November 2026 took office on December 7, 2026 (first Monday in December, 55 ILCS 5/2-3009).
//    Pages with explicit term years entirely predating 2027 or flagged as lagging without winner
//    verification are held, and `crossCheckCountyBoardWithWinners` holds any county whose page
//    omits a certified November 2026 winner.
// 3. Zero-PII guard: every page is streamed transiently in memory (`transientStream: true`),
//    emails/phones/street addresses/ZIPs are stripped before parsing or quoting, and every row
//    passes `cleanRows` (`rowCarriesContact === false`).
import { IsoDateSchema, looksPersonal, parseName } from '@citizenrun/shared';
import { load } from 'cheerio';
import type { RunContext } from '../../lib/runner.ts';
import { cleanHolder, normalizeParty, streamTransient } from './batch23-shared.ts';
import { byteOrder } from './pdf-roster-helpers.ts';
import { cleanRows, countsOf, directoryRow, withoutContact, words } from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

export const SOURCE_IDS = ['il-county-boards'] as const;

/** First Monday of December 2026, when Illinois county board members elected in Nov 2026 seated. */
export const IL_BOARD_HANDOVER_DATE = '2026-12-07';

export type IlCountyBoardTarget = {
  readonly county: string;
  readonly censusKey: string;
  readonly url: string;
  /** Verified modeled seat count for the county board (excluding separately-elected Chair). */
  readonly expectedSeats: number;
  /** True when the county elects a County Board Chair countywide in addition to district seats. */
  readonly separateChair?: boolean | undefined;
  /** True when evidence showed the county page lagging after the Dec 7, 2026 handover. */
  readonly requiresWinnerVerification?: boolean | undefined;
};

/**
 * Curated registry of 45 verified official Illinois county board member pages.
 * Excludes Will and Macoupin (covered by il-clerk-feed.ts), Ogle (covered by il-ogle-officials),
 * stale 2022 pages (Franklin, Pulaski), scanned PDFs (Crawford, Mason), script-loaded MuniBit
 * (Scott), and unavailable pages (Lawrence).
 */
export const IL_COUNTY_BOARD_TARGETS: readonly IlCountyBoardTarget[] = Object.freeze([
  {
    county: 'St. Clair',
    censusKey: 'census:162161',
    url: 'https://www.stclaircountyil.gov/board',
    expectedSeats: 28,
    separateChair: true,
  },
  {
    county: 'Sangamon',
    censusKey: 'census:194545',
    url: 'https://sangamonil.gov/departments/a-c/county-board/districts/members',
    expectedSeats: 29,
  },
  {
    county: 'Madison',
    censusKey: 'census:162149',
    url: 'https://www.madisoncountyil.gov/government/county_board/board_members.php',
    expectedSeats: 26,
    separateChair: true,
  },
  {
    county: 'Tazewell',
    censusKey: 'census:162164',
    url: 'https://www.tazewell-il.gov/boardreps/',
    expectedSeats: 21,
    separateChair: true,
  },
  {
    county: 'Shelby',
    censusKey: 'census:184901',
    url: 'https://www.shelbycounty-il.gov/coboard.aspx',
    expectedSeats: 22,
  },
  {
    county: 'Adams',
    censusKey: 'census:194541',
    url: 'https://www.adamscountyil.gov/county-board/adams-county-board/members/',
    expectedSeats: 21,
  },
  {
    county: 'Winnebago',
    censusKey: 'census:162169',
    url: 'https://wincoil.gov/government/county-board',
    expectedSeats: 20,
  },
  {
    county: 'DuPage',
    censusKey: 'census:201614',
    url: 'https://www.dupagecounty.gov/government/county_board/county_board_members/index.php',
    expectedSeats: 18,
    separateChair: true,
  },
  {
    county: 'Grundy',
    censusKey: 'census:124842',
    url: 'https://www.grundycountyil.gov/government/county_board.php',
    expectedSeats: 18,
    requiresWinnerVerification: true,
  },
  {
    county: 'Livingston',
    censusKey: 'census:162145',
    url: 'https://www.livingstoncountyil.gov/government/county_board_members.php',
    expectedSeats: 18,
  },
  {
    county: 'Bureau',
    censusKey: 'census:162121',
    url: 'https://bureaucounty-il.gov/person-category/board-member/',
    expectedSeats: 18,
  },
  {
    county: 'Stephenson',
    censusKey: 'census:204264',
    url: 'https://www.stephensoncountyil.gov/government/county_board/index.php',
    expectedSeats: 16,
  },
  {
    county: 'Warren',
    censusKey: 'census:207766',
    url: 'https://warrencountyil.gov/government/county-board/',
    expectedSeats: 16,
  },
  {
    county: 'Washington',
    censusKey: 'census:162166',
    url: 'https://washingtonco.illinois.gov/county-board/',
    expectedSeats: 15,
  },
  {
    county: 'Marion',
    censusKey: 'census:204262',
    url: 'https://marioncountyil.gov/county-board/',
    expectedSeats: 15,
  },
  {
    county: 'Macon',
    censusKey: 'census:194546',
    url: 'https://maconcounty.illinois.gov/departments/county-board/macon-county-board-members/',
    expectedSeats: 15,
    requiresWinnerVerification: true,
  },
  {
    county: 'Hancock',
    censusKey: 'census:184898',
    url: 'https://hancockcounty-il.gov/county-board-members/',
    expectedSeats: 15,
  },
  {
    county: 'Iroquois',
    censusKey: 'census:211997',
    url: 'https://iroquoiscountyil.gov/county-board',
    expectedSeats: 16,
  },
  {
    county: 'Clay',
    censusKey: 'census:162125',
    url: 'https://claycounty.illinois.gov/county-board/members/',
    expectedSeats: 14,
  },
  {
    county: 'Fayette',
    censusKey: 'census:193180',
    url: 'https://www.fayettecountyillinois.gov/county-offices/county-board/',
    expectedSeats: 14,
  },
  {
    county: 'Wayne',
    censusKey: 'census:162167',
    url: 'https://waynecountyil.gov/wayne-county-board/',
    expectedSeats: 14,
  },
  {
    county: 'Saline',
    censusKey: 'census:162162',
    url: 'https://salinecounty.illinois.gov/county-board/',
    expectedSeats: 13,
  },
  {
    county: 'Jefferson',
    censusKey: 'census:124843',
    url: 'https://www.jeffersoncounty.illinois.gov/county_board/index.php',
    expectedSeats: 13,
  },
  {
    county: 'Boone',
    censusKey: 'census:201613',
    url: 'https://www.boonecountyil.gov/government/county_board_members.php',
    expectedSeats: 12,
  },
  {
    county: 'DeWitt',
    censusKey: 'census:162129',
    url: 'https://www.dewittcountyil.gov/government/county_board.php',
    expectedSeats: 12,
  },
  {
    county: 'Jersey',
    censusKey: 'census:162140',
    url: 'https://jerseycounty-il.gov/county-board/',
    expectedSeats: 12,
  },
  {
    county: 'Cass',
    censusKey: 'census:184897',
    url: 'https://www.co.cass.il.us/elected-officials/cass-county-board',
    expectedSeats: 11,
  },
  {
    county: 'Mercer',
    censusKey: 'census:162152',
    url: 'https://www.mercercountyil.org/county_board/index.php',
    expectedSeats: 10,
  },
  {
    county: 'Effingham',
    censusKey: 'census:162132',
    url: 'https://effinghamcountyil.gov/county-board/',
    expectedSeats: 9,
  },
  {
    county: 'Jasper',
    censusKey: 'census:102549',
    url: 'https://jaspercountyillinois.gov/county-board/board-members/',
    expectedSeats: 9,
  },
  {
    county: 'Moultrie',
    censusKey: 'census:162154',
    url: 'https://www.moultriecountyil.gov/moultrie_county_board/board_members.php',
    expectedSeats: 9,
  },
  {
    county: 'Carroll',
    censusKey: 'census:124837',
    url: 'https://www.carrollcountyil.gov/government/county_board/index.php',
    expectedSeats: 9,
  },
  {
    county: 'Pike',
    censusKey: 'census:162157',
    url: 'https://www.pikecountyil.org/county-boards/',
    expectedSeats: 9,
  },
  {
    county: 'Richland',
    censusKey: 'census:124849',
    url: 'https://richlandcounty.illinois.gov/county-board/',
    expectedSeats: 7,
  },
  {
    county: 'Brown',
    censusKey: 'census:124836',
    url: 'https://www.browncoil.org/county-board/',
    expectedSeats: 7,
  },
  {
    county: 'Greene',
    censusKey: 'census:162135',
    url: 'https://greenecountyil.org/county-board/',
    expectedSeats: 7,
    requiresWinnerVerification: true,
  },
  {
    county: 'Piatt',
    censusKey: 'census:102553',
    url: 'https://www.piatt.gov/government/county_board/index.php',
    expectedSeats: 6,
  },
  {
    county: 'Cumberland',
    censusKey: 'census:162128',
    url: 'https://cumberlandcoil.gov/county-board-members-committees/',
    expectedSeats: 6,
  },
  {
    county: 'Hamilton',
    censusKey: 'census:162136',
    url: 'https://www.hamiltoncountyil.gov/departments/county-board',
    expectedSeats: 5,
  },
  {
    county: 'Menard',
    censusKey: 'census:162151',
    url: 'https://www.menardcountyil.gov/elected-officials/board-commissioners/',
    expectedSeats: 5,
  },
  {
    county: 'Putnam',
    censusKey: 'census:162159',
    url: 'https://www.putnamil.gov/government/county_board/index.php',
    expectedSeats: 5,
  },
  {
    county: 'Bond',
    censusKey: 'census:162120',
    url: 'https://bondcountyil.gov/bond-county-board/',
    expectedSeats: 5,
  },
  {
    county: 'White',
    censusKey: 'census:124851',
    url: 'https://www.whitecounty-il.gov/county-board',
    expectedSeats: 5,
  },
  {
    county: 'Massac',
    censusKey: 'census:124847',
    url: 'https://massaccountyil.gov/county-commissioner/',
    expectedSeats: 3,
  },
  {
    county: 'Alexander',
    censusKey: 'census:162119',
    url: 'https://alexandercounty.illinois.gov/county-board/',
    expectedSeats: 3,
  },
]);

export const IL_COUNTY_BOARDS: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'IL',
  name: 'Illinois Official County Board Member Pages',
  publisher: 'Illinois County Governments',
  url: IL_COUNTY_BOARD_TARGETS[0]?.url ?? 'https://www.stclaircountyil.gov/board',
  hosts: IL_COUNTY_BOARD_TARGETS.map((t) => new URL(t.url).hostname),
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: null,
    sentence: 'Official Illinois county government pages publishing sitting county board members.',
    readOn: '2026-12-27',
  },
  fields: ['officeTitle', 'bodyName', 'seat', 'holder', 'role', 'party', 'termEnd', 'selection'],
  notes:
    'Streams 45 verified Illinois county board member pages transiently, stripping all contact data, enforcing verified seat-count caps, and holding pages that fail post-handover or November-winner cross-checks.',
};

export type NovemberBoardWinner = {
  readonly name: string;
  readonly seat?: string | null | undefined;
};

export type CountyBoardParseOutcome = {
  readonly status:
    'ok' | 'over_capacity' | 'under_capacity' | 'stale_page' | 'lagging_unverified' | 'empty';
  readonly rows: DirectoryRow[];
  readonly parsedCount: number;
  readonly expectedSeats: number;
};

const STAFF_OR_COMMITTEE_SKIP =
  /\b(?:committee\s+member|advisory|liaison|clerk\s+(?:to|of)\s+the\s+board|county\s+board\s+clerk|county\s+clerk|circuit\s+clerk|county\s+administrator|administrator|administration|board\s+secretary|secretary\s+to|executive\s+assistant|administrative\s+assistant|assistant|deputy|office\s+manager|receptionist|staff|director|coordinator|attorney|counsel|engineer|treasurer|sheriff|coroner|auditor|recorder|assessor|superintendent|public\s+defender|probation|foia\s+officer|it\s+manager|minutes|agenda|calendar|meeting\s+schedule|contact\s+us|board\s+committees?|standing\s+committees?|committee\s+assignments?)\b/iu;

const COMMITTEE_SECTION_HEADING =
  /\b(?:board\s+committees?|standing\s+committees?|committee\s+assignments?|advisory\s+boards?|appointed\s+boards?|meeting\s+dates?|past\s+members?|former\s+members?)\b/iu;

const STAFF_SECTION_HEADING =
  /^(?:(?:county\s+board\s+|board\s+|administrative\s+|office\s+|support\s+)?staff|(?:county\s+)?administration|clerk\s+(?:to|of)\s+the\s+board|county\s+clerk|board\s+secretary|other\s+elected\s+officials?|county\s+officials?|department\s+heads?|contact\s+(?:us|information))$/iu;

const NON_PERSON_UI_TOKEN =
  /\b(?:accessibility|toolbar|sitemap|navigation|navbar|sidebar|widget|dropdown|breadcrumb|hyperlink|webpage|website|homepage|portal|downloads?|calendar|agendas?|minutes|packets|ordinances|resolutions|directory|departments?|division|government|services|resources|documents|information|overview|copyright|disclaimer|privacy|feedback|subscribe|unsubscribe|newsletter|facebook|youtube|twitter|instagram|linkedin|search|login|logout|menu|maps?|county|illinois|districts?|precincts?|townships?|committees?|boards?|commissions?|commissioners?|members?|chair(?:man|woman|person)?|officials?|elected|appointed|staff|administration|administrative|offices?|hours|address|phone|email|contacts?|meetings?|schedule|budget|finance|elections?|zoning|planning|courthouse|building|terms?|expires?|expired|ending|pdf|faqs?|click|here|view|read|more|learn|home|skip|main|content|share|print|translate|contrast|font|zoom)\b/iu;

const VACANT_TEXT =
  /\b(?:vacant|vacancy|open\s+seat|unfilled|tbd|to\s+be\s+(?:filled|appointed)|no\s+member)\b/iu;

function stripContactTokens(raw: string): string {
  return words(
    raw
      .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/gu, ' ')
      .replace(/\[email\s*protected\]/giu, ' ')
      .replace(
        /(?:\+?1[-.\s]?)?\(?\d{3}\)?[-.\s]\d{3}[-.\s]\d{4}(?:\s*(?:x|ext\.?)\s*\d+)?/giu,
        ' ',
      )
      .replace(/\bP\.?\s*O\.?\s*Box\s+\d+\b/giu, ' ')
      .replace(
        /\b\d{1,5}\s+[A-Za-z0-9.\s'-]{2,40}\b(?:St\.?|Street|Ave\.?|Avenue|Rd\.?|Road|Dr\.?|Drive|Ln\.?|Lane|Blvd\.?|Boulevard|Ct\.?|Court|Cir\.?|Circle|Pl\.?|Place|Way|Hwy\.?|Highway|Route|Rt\.?|Pkwy\.?|Parkway|Ter\.?|Terrace)\b[^|]*/giu,
        ' ',
      )
      .replace(/\b[A-Za-z .'-]+,\s*IL\s+\d{5}(?:-\d{4})?\b/giu, ' ')
      .replace(/\bhttps?:\/\/\S+/giu, ' '),
  );
}

function extractSeatLabel(text: string): string | null {
  const numeric = text.match(/\b(?:District|Dist\.?|Ward)\s*#?\s*(\d{1,2})\b/iu);
  if (numeric?.[1] !== undefined) return `District ${numeric[1]}`;
  const lettered = text.match(/\bDistrict\s+([A-N])\b/u);
  if (lettered?.[1] !== undefined) return `District ${lettered[1]}`;
  return null;
}

function extractRole(text: string): {
  readonly role: 'Chair' | 'Vice Chair' | null;
  readonly isChairOnly: boolean;
} {
  if (/\bvice[-\s]?chair(?:man|woman|person)?\b/iu.test(text)) {
    return { role: 'Vice Chair', isChairOnly: false };
  }
  if (/\b(?:county\s+board\s+)?chair(?:man|woman|person)?\b|\bboard\s+chair\b/iu.test(text)) {
    const isChairOnly =
      /\bcounty\s+board\s+chair(?:man|woman|person)?\b/iu.test(text) &&
      extractSeatLabel(text) === null;
    return { role: 'Chair', isChairOnly };
  }
  return { role: null, isChairOnly: false };
}

function extractParty(text: string): string | null {
  const paren = text.match(/\(([RD]|Democrat(?:ic)?|Republican|Independent)\)/iu);
  if (paren?.[1] !== undefined) return normalizeParty(paren[1]);
  const dash = text.match(/[-–]\s*(Democrat(?:ic)?|Republican|Independent)\b/iu);
  if (dash?.[1] !== undefined) return normalizeParty(dash[1]);
  const bare = text.match(/\bParty\s*:\s*(Democrat(?:ic)?|Republican|Independent|[RD])\b/iu);
  if (bare?.[1] !== undefined) return normalizeParty(bare[1]);
  return null;
}

function extractTermEnd(text: string): string | null {
  // Check explicit year ranges FIRST so "Term: 2024-2028" returns 2028, never the start year 2024.
  const range = text.match(/\b20\d{2}\s*(?:[-–—]|to)\s*(20\d{2})\b/iu);
  if (range?.[1] !== undefined) return range[1];
  const slash = text.match(
    /\b(?:term(?:\s+(?:expires?|ends?|ending))?|expires?)\s*:?\s*(\d{1,2})\/(?:(\d{1,2})\/)?(20\d{2})\b/iu,
  );
  if (slash?.[1] !== undefined && slash[3] !== undefined) {
    const year = slash[3];
    if (slash[2] !== undefined) {
      const iso = `${year}-${slash[1].padStart(2, '0')}-${slash[2].padStart(2, '0')}`;
      if (IsoDateSchema.safeParse(iso).success) return iso;
    }
    return year;
  }
  const explicit = text.match(
    /\b(?:term(?:\s+(?:expires?|ends?|ending))?|expires?)\s*:?\s*(?:(Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\s+(\d{1,2})?,?\s*)?(20\d{2})\b/iu,
  );
  if (explicit?.[3] !== undefined) {
    const year = explicit[3];
    if (explicit[1] !== undefined && explicit[2] !== undefined) {
      const mMap: Readonly<Record<string, string>> = {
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
      const mm = mMap[explicit[1].slice(0, 3).toLowerCase()];
      if (mm !== undefined) {
        const iso = `${year}-${mm}-${explicit[2].padStart(2, '0')}`;
        if (IsoDateSchema.safeParse(iso).success) return iso;
      }
    }
    return year;
  }
  return null;
}

const SUFFIX_ONLY_RE = /^(?:Jr\.?|Sr\.?|II|III|IV|V|Ph\.?D\.?|M\.?D\.?|Esq\.?)$/iu;

/** Converts `Last, First [Middle]` (and `Last, First, Jr.`) into `First [Middle] Last`. */
function normalizeLastFirst(cleaned: string): string {
  const twoComma = cleaned.match(
    /^([A-Za-z][A-Za-z'’-]+(?:\s+[A-Za-z][A-Za-z'’-]+)?),\s+([^,]+),\s*(Jr\.?|Sr\.?|II|III|IV|V)$/iu,
  );
  if (twoComma?.[1] !== undefined && twoComma[2] !== undefined && twoComma[3] !== undefined) {
    const first = words(twoComma[2]);
    const last = words(twoComma[1]);
    const suffix = words(twoComma[3]);
    if (first !== '' && last !== '') return `${first} ${last}, ${suffix}`;
  }
  const suffixMiddle = cleaned.match(
    /^([A-Za-z][A-Za-z'’-]+(?:\s+[A-Za-z][A-Za-z'’-]+)?),\s*(Jr\.?|Sr\.?|II|III|IV|V),\s+([^,]+)$/iu,
  );
  if (
    suffixMiddle?.[1] !== undefined &&
    suffixMiddle[2] !== undefined &&
    suffixMiddle[3] !== undefined
  ) {
    const first = words(suffixMiddle[3]);
    const last = words(suffixMiddle[1]);
    const suffix = words(suffixMiddle[2]);
    if (first !== '' && last !== '') return `${first} ${last}, ${suffix}`;
  }
  const oneComma = cleaned.match(
    /^([A-Za-z][A-Za-z'’-]+(?:\s+[A-Za-z][A-Za-z'’-]+)?),\s+([A-Za-z][A-Za-z.'’"-]*(?:\s+[A-Za-z][A-Za-z.'’"-]*){0,3})$/u,
  );
  if (oneComma?.[1] !== undefined && oneComma[2] !== undefined) {
    const last = words(oneComma[1]);
    const right = words(oneComma[2]);
    if (right !== '' && !SUFFIX_ONLY_RE.test(right)) {
      const trailingSuffix = right.match(/^(.+?)\s+(Jr\.?|Sr\.?|II|III|IV|V)$/iu);
      if (trailingSuffix?.[1] !== undefined && trailingSuffix[2] !== undefined) {
        return `${words(trailingSuffix[1])} ${last}, ${trailingSuffix[2]}`;
      }
      return `${right} ${last}`;
    }
  }
  return cleaned;
}

function cleanCandidateName(raw: string): string {
  const stripped = words(
    stripContactTokens(raw)
      .replace(/\*+/gu, '')
      .replace(/\b(?:District|Dist\.?|Ward)\s*#?\s*(?:\d{1,2}|[A-N])\b.*$/iu, '')
      .replace(/\b(?:County\s+)?(?:Board\s+)?(?:Vice[-\s]?)?Chair(?:man|woman|person)?\b/giu, '')
      .replace(/\b(?:County\s+)?(?:Board\s+)?(?:Member|Commissioner)\b/giu, '')
      .replace(/\(([RD]|Democrat(?:ic)?|Republican|Independent)\)/giu, '')
      .replace(/[-–]\s*(?:Democrat(?:ic)?|Republican|Independent)\b.*$/iu, '')
      .replace(/\b(?:Term(?:\s+(?:Expires?|Ends?|Ending|Length|Dates?))?|Expires?)\b.*$/iu, '')
      .replace(/\b20\d{2}\s*(?:[-–—]|to)\s*20\d{2}\b/giu, '')
      .replace(/^[,;:|–—\s-]+|[,;:|–—\s-]+$/gu, ''),
  );
  return normalizeLastFirst(stripped);
}

function hasBoardMemberContext(
  safeContext: string,
  inheritedSeat: string | null,
  inheritedRole: 'Chair' | 'Vice Chair' | null,
  tableHasBoardHeader: boolean,
): boolean {
  if (inheritedSeat !== null || inheritedRole !== null || tableHasBoardHeader) return true;
  if (extractSeatLabel(safeContext) !== null) return true;
  if (extractRole(safeContext).role !== null) return true;
  if (extractTermEnd(safeContext) !== null) return true;
  if (extractParty(safeContext) !== null) return true;
  return /\b(?:board\s+member|county\s+board|commissioner|representative|rep\.?|member|at[-\s]?large)\b/iu.test(
    safeContext,
  );
}

function minRequiredMembers(expectedSeats: number): number {
  return Math.max(2, Math.ceil(expectedSeats * 0.5));
}

type ParsedMemberCandidate = {
  readonly fullName: string;
  readonly seat: string | null;
  readonly role: 'Chair' | 'Vice Chair' | null;
  readonly isSeparateChair: boolean;
  readonly party: string | null;
  readonly termEnd: string | null;
};

function isTermExpiredBeforeHandover(termEnd: string | null, readOn: string): boolean {
  if (termEnd === null) return false;
  if (/^\d{4}$/u.test(termEnd)) {
    const endYear = Number.parseInt(termEnd, 10);
    const readYear = Number.parseInt(readOn.slice(0, 4), 10);
    if (readOn >= IL_BOARD_HANDOVER_DATE && endYear <= 2026) return true;
    return endYear < readYear;
  }
  if (IsoDateSchema.safeParse(termEnd).success) {
    return termEnd < readOn;
  }
  return false;
}

/**
 * Parses an Illinois county board HTML page into validated, zero-PII `DirectoryRow` records.
 * Enforces seat-count caps (no county board ever emits more names than `target.expectedSeats`)
 * and handover/staleness checks.
 */
export function parseIlCountyBoardHtml(
  html: string,
  target: IlCountyBoardTarget,
  options: {
    readonly sourceUrl: string;
    readonly readOn: string;
    readonly winnerVerified?: boolean | undefined;
  },
): CountyBoardParseOutcome {
  if (!IsoDateSchema.safeParse(options.readOn).success || html.trim() === '') {
    return { status: 'empty', rows: [], parsedCount: 0, expectedSeats: target.expectedSeats };
  }

  // Lagging pages noted in evidence are held unless explicitly verified against November winners.
  if (target.requiresWinnerVerification === true && options.winnerVerified !== true) {
    return {
      status: 'lagging_unverified',
      rows: [],
      parsedCount: 0,
      expectedSeats: target.expectedSeats,
    };
  }

  // Insert spaces at line breaks and block element boundaries so adjacent text never glues
  // together (e.g., "Alice Smith<br>Term: 2028" -> "Alice Smith Term: 2028").
  const spacedHtml = html
    .replace(/<br\s*\/?>/giu, ' ')
    .replace(
      /<\/?(?:p|div|li|tr|td|th|h[1-6]|dt|dd|section|article|hr|blockquote|address)\b[^>]*>/giu,
      (tag) => ` ${tag} `,
    );
  const $ = load(spacedHtml);
  // Keep <form> intact because ASP.NET pages wrap their entire body inside one <form>.
  $(
    'script, style, noscript, nav, header, footer, aside, iframe, select, option, textarea',
  ).remove();

  // Remove trailing committee and staff sections so non-board lists never mix into members.
  $('h1, h2, h3, h4, h5, h6').each((_, heading) => {
    const label = words($(heading).text());
    if (extractSeatLabel(label) !== null) return;
    if (!COMMITTEE_SECTION_HEADING.test(label) && !STAFF_SECTION_HEADING.test(label)) return;
    const nextSiblings = $(heading).nextAll();
    $(heading).remove();
    nextSiblings.remove();
  });

  const candidates: ParsedMemberCandidate[] = [];
  const seenNames = new Set<string>();
  const refusedNames = new Set<string>();
  const termState = { sawAnyTermEnd: false, sawActiveTermEnd: false };

  const pushCandidate = (
    rawNameText: string,
    contextText: string,
    inheritedSeat: string | null,
    inheritedRole: 'Chair' | 'Vice Chair' | null = null,
    tableHasBoardHeader = false,
  ): boolean => {
    const safeContext = stripContactTokens(contextText);
    const cleaned = cleanCandidateName(rawNameText);
    if (cleaned === '' || looksPersonal(cleaned) || NON_PERSON_UI_TOKEN.test(cleaned)) {
      return false;
    }
    const holder = cleanHolder(cleaned);
    if (holder === null) return false;

    const key = holder.full.toLowerCase();
    if (refusedNames.has(key) || seenNames.has(key)) return false;

    const isExplicitBoardMember =
      /\b(?:county\s+board\s+member|board\s+member|county\s+commissioner|commissioner)\b/iu.test(
        safeContext,
      );
    if (
      VACANT_TEXT.test(rawNameText) ||
      STAFF_OR_COMMITTEE_SKIP.test(rawNameText) ||
      (STAFF_OR_COMMITTEE_SKIP.test(safeContext) && !isExplicitBoardMember)
    ) {
      refusedNames.add(key);
      return false;
    }

    const termEnd = extractTermEnd(safeContext);
    if (termEnd !== null) {
      termState.sawAnyTermEnd = true;
      if (isTermExpiredBeforeHandover(termEnd, options.readOn)) {
        refusedNames.add(key);
        return false;
      }
      termState.sawActiveTermEnd = true;
    }

    if (!hasBoardMemberContext(safeContext, inheritedSeat, inheritedRole, tableHasBoardHeader)) {
      return false;
    }

    const seat = extractSeatLabel(safeContext) ?? inheritedSeat;
    const roleInfo = extractRole(safeContext);
    const role = roleInfo.role ?? inheritedRole;
    const party = extractParty(safeContext);
    const isSeparateChair =
      target.separateChair === true && role === 'Chair' && (seat === null || roleInfo.isChairOnly);

    seenNames.add(key);
    candidates.push({
      fullName: holder.full,
      seat,
      role,
      isSeparateChair,
      party,
      termEnd,
    });
    return true;
  };

  // Strategy 1: Table rows (TablePress, Revize tables, plain HTML tables).
  $('table').each((_, tableEl) => {
    const tableText = words($(tableEl).text());
    if (
      COMMITTEE_SECTION_HEADING.test(tableText) &&
      !/\b(?:district|commissioner|chairman)\b/iu.test(tableText)
    ) {
      return;
    }
    let tableDistrict: string | null = null;
    let tableHasBoardHeader = false;
    let stoppedAtStaff = false;
    $(tableEl)
      .find('tr')
      .each((__, tr) => {
        if (stoppedAtStaff) return;
        const cells = $(tr)
          .find('th, td')
          .map((___, cell) => words($(cell).text()))
          .get()
          .filter((c) => c !== '');
        if (cells.length === 0) return;

        const rowText = cells.join(' | ');
        if (cells.length === 1) {
          const only = cells[0] ?? '';
          if (STAFF_SECTION_HEADING.test(only) || COMMITTEE_SECTION_HEADING.test(only)) {
            tableDistrict = null;
            stoppedAtStaff = true;
            return;
          }
          const d = extractSeatLabel(only);
          if (d !== null) {
            tableDistrict = d;
            return;
          }
        }
        const headerCellPattern =
          /^(?:name|member(?:\s+name)?|board\s+member|district|commissioner|title|position|role|office|party|email|phone|contact|address|term(?:\s+(?:expires?|ends?))?)$/iu;
        const allTh = $(tr).find('td').length === 0 && $(tr).find('th').length > 0;
        if (allTh || cells.every((c) => headerCellPattern.test(c))) {
          if (/\b(?:member|district|commissioner|term)\b/iu.test(rowText)) {
            tableHasBoardHeader = true;
          }
          return;
        }
        if (
          STAFF_OR_COMMITTEE_SKIP.test(rowText) &&
          !/\b(?:county\s+board\s+member|board\s+member|county\s+commissioner|commissioner)\b/iu.test(
            rowText,
          )
        ) {
          // Record any person name on the staff row as refused so a later block never re-adds it.
          for (const cell of cells.slice(0, 3)) {
            const maybe = cleanCandidateName(cell);
            const h = maybe !== '' && !NON_PERSON_UI_TOKEN.test(maybe) ? cleanHolder(maybe) : null;
            if (h !== null) refusedNames.add(h.full.toLowerCase());
          }
          return;
        }
        // Try each cell for a clean person name (commonly column 0 or column 1 after District).
        for (const cell of cells.slice(0, 3)) {
          const maybe = cleanCandidateName(cell);
          if (maybe !== '' && !NON_PERSON_UI_TOKEN.test(maybe) && cleanHolder(maybe) !== null) {
            pushCandidate(cell, rowText, tableDistrict, null, tableHasBoardHeader);
            break;
          }
        }
      });
  });

  // Strategy 2: Structured member cards / Revize / WordPress / Elementor / Divi / Bootstrap blocks.
  if (candidates.length === 0) {
    const CARD_SELECTOR =
      'article, .card, .member, .board-member, .et_pb_team_member, .et_pb_blurb, .elementor-widget-container, .staff-member, .directory-item';
    const visitedNodes = new Set<object>();
    const markTreeVisited = (root: unknown): void => {
      if (root === null || typeof root !== 'object') return;
      visitedNodes.add(root);
      $(root as never)
        .find('*')
        .each((__, child) => {
          visitedNodes.add(child);
        });
    };

    let activeDistrict: string | null = null;
    let pendingRole: 'Chair' | 'Vice Chair' | null = null;
    $(`h2, h3, h4, h5, ${CARD_SELECTOR}, li, p`).each((_, el) => {
      if (visitedNodes.has(el)) return;
      const tag = el.tagName.toLowerCase();
      const text = words($(el).text());
      if (text === '' || text.length > 700) return;

      const isHeading = tag === 'h2' || tag === 'h3' || tag === 'h4' || tag === 'h5';
      if (isHeading) {
        if (STAFF_SECTION_HEADING.test(text) || COMMITTEE_SECTION_HEADING.test(text)) {
          activeDistrict = null;
          pendingRole = null;
          return;
        }
        const d = extractSeatLabel(text);
        if (d !== null && text.length < 40) {
          const maybeName = cleanCandidateName(text);
          if (
            maybeName === '' ||
            NON_PERSON_UI_TOKEN.test(maybeName) ||
            cleanHolder(maybeName) === null
          ) {
            activeDistrict = d;
            pendingRole = null;
            return;
          }
        }
        const roleOnly = extractRole(text);
        if (roleOnly.role !== null && text.length < 40) {
          const maybeName = cleanCandidateName(text);
          if (
            maybeName === '' ||
            NON_PERSON_UI_TOKEN.test(maybeName) ||
            cleanHolder(maybeName) === null
          ) {
            pendingRole = roleOnly.role;
            return;
          }
        }
      }

      const isExplicitCard = $(el).is(CARD_SELECTOR);
      if (isExplicitCard) {
        // Skip outer wrapper cards that contain nested card elements; process innermost cards.
        if ($(el).find(CARD_SELECTOR).length > 0) return;
        markTreeVisited(el);
        const nameNode = $(el)
          .find('h2, h3, h4, h5, .name, .member-name, .card-title, strong, b')
          .first();
        const nameText = words(nameNode.text());
        const candidateText = nameText !== '' && nameText.length <= 80 ? nameText : text;
        if (
          STAFF_OR_COMMITTEE_SKIP.test(text) &&
          !/\b(?:county\s+board\s+member|board\s+member|county\s+commissioner|commissioner)\b/iu.test(
            text,
          )
        ) {
          activeDistrict = null;
        }
        const added = pushCandidate(candidateText, text, activeDistrict, pendingRole);
        if (added) pendingRole = null;
        return;
      }

      if (isHeading) {
        // Check if this heading sits inside a small single-member container (e.g. Bootstrap div)
        // so we read the whole card's term, district, role, and staff cues BEFORE emitting.
        const parent = $(el).parent();
        const parentNode = parent.get(0);
        const parentTag = parentNode?.tagName.toLowerCase() ?? '';
        const parentText = parentNode ? words(parent.text()) : '';
        if (
          parentNode !== undefined &&
          (parentTag === 'div' || parentTag === 'section' || parentTag === 'li') &&
          parentText.length > text.length &&
          parentText.length <= 500 &&
          parent.find('h2, h3, h4, h5').length === 1
        ) {
          markTreeVisited(parentNode);
          if (
            STAFF_OR_COMMITTEE_SKIP.test(parentText) &&
            !/\b(?:county\s+board\s+member|board\s+member|county\s+commissioner|commissioner)\b/iu.test(
              parentText,
            )
          ) {
            activeDistrict = null;
          }
          const added = pushCandidate(text, parentText, activeDistrict, pendingRole);
          if (added) pendingRole = null;
          return;
        }
      }

      if (isHeading || tag === 'p' || tag === 'li') {
        const strong = words($(el).find('strong, b').first().text());
        const targetText = strong !== '' && strong.length <= 60 ? strong : text;
        if (targetText.length <= 120) {
          const added = pushCandidate(targetText, text, activeDistrict, pendingRole);
          if (added) pendingRole = null;
        }
      }
    });
  }

  // If the page printed explicit term dates and EVERY single one expired before handover, hold it.
  if (candidates.length === 0 && termState.sawAnyTermEnd && !termState.sawActiveTermEnd) {
    return { status: 'stale_page', rows: [], parsedCount: 0, expectedSeats: target.expectedSeats };
  }
  if (candidates.length === 0) {
    return { status: 'empty', rows: [], parsedCount: 0, expectedSeats: target.expectedSeats };
  }

  // Separate countywide-elected Chair from district board members on counties with separateChair.
  const boardMembers = candidates.filter((c) => !c.isSeparateChair);

  // Strict seat-cap guard: no county board may ever emit more names than its verified seat count.
  if (boardMembers.length > target.expectedSeats) {
    return {
      status: 'over_capacity',
      rows: [],
      parsedCount: boardMembers.length,
      expectedSeats: target.expectedSeats,
    };
  }

  // Minimum-coverage guard: refuse partial/broken scrapes yielding far fewer names than seats.
  if (boardMembers.length < minRequiredMembers(target.expectedSeats)) {
    return {
      status: 'under_capacity',
      rows: [],
      parsedCount: boardMembers.length,
      expectedSeats: target.expectedSeats,
    };
  }

  const rows: DirectoryRow[] = [];
  for (const member of boardMembers) {
    const holder = cleanHolder(member.fullName);
    if (holder === null) continue;
    const seatSuffix = member.seat !== null ? ` ${member.seat}` : '';
    const quote = words(
      `${target.county} County | County Board Member${seatSuffix} | ${holder.full}`,
    );
    rows.push(
      directoryRow({
        directory: SOURCE_IDS[0],
        unit: {
          state: 'IL',
          county: target.county,
          kind: 'county',
          name: target.county,
        },
        officeTitle: 'County Board Member',
        bodyName: 'County Board',
        seat: member.seat,
        holder,
        role: member.role,
        party: member.party,
        termEnd: member.termEnd,
        selection: 'elected',
        sourceUrl: options.sourceUrl,
        quote,
        readOn: options.readOn,
      }),
    );
  }

  rows.sort(
    (a, b) =>
      byteOrder(a.seat ?? '', b.seat ?? '') ||
      byteOrder(a.holder?.full ?? '', b.holder?.full ?? ''),
  );

  const clean = cleanRows(rows);
  if (clean.rows.length === 0) {
    return { status: 'empty', rows: [], parsedCount: 0, expectedSeats: target.expectedSeats };
  }
  return {
    status: 'ok',
    rows: clean.rows,
    parsedCount: clean.rows.length,
    expectedSeats: target.expectedSeats,
  };
}

function surnameOf(fullName: string): string | null {
  const parsed = parseName(words(fullName), 'first_last');
  return parsed.last === null ? null : parsed.last.toLowerCase();
}

/**
 * Cross-checks parsed county board rows against certified November 2026 winners for the county.
 * If any November 2026 winner's surname is missing from the parsed county board roster, the page
 * is treated as stale/lagging and held so defeated incumbents are never published as sitting.
 */
export function crossCheckCountyBoardWithWinners(
  rows: readonly DirectoryRow[],
  winners: readonly NovemberBoardWinner[],
): {
  readonly verified: boolean;
  readonly matchedWinners: number;
  readonly missingWinners: readonly string[];
  readonly rows: readonly DirectoryRow[];
} {
  // Never treat an empty or missing certified-winner list as verified.
  if (winners.length === 0) {
    return { verified: false, matchedWinners: 0, missingWinners: [], rows: [] };
  }

  const pageSurnames = new Set<string>();
  const pageBySeat = new Map<string, Set<string>>();
  for (const row of rows) {
    if (row.holder === null) continue;
    const last = (row.holder.last ?? surnameOf(row.holder.full))?.toLowerCase();
    if (last === undefined || last === '') continue;
    pageSurnames.add(last);
    if (row.seat !== null) {
      const seatKey = row.seat.toLowerCase();
      const set = pageBySeat.get(seatKey) ?? new Set<string>();
      set.add(last);
      pageBySeat.set(seatKey, set);
    }
  }

  const missing: string[] = [];
  let matched = 0;
  for (const winner of winners) {
    const wLast = surnameOf(winner.name);
    if (wLast === null) continue;
    const seatKey = winner.seat ? winner.seat.toLowerCase() : null;
    const seatSet = seatKey !== null ? pageBySeat.get(seatKey) : undefined;
    const found = seatSet !== undefined ? seatSet.has(wLast) : pageSurnames.has(wLast);
    if (found) {
      matched += 1;
    } else {
      missing.push(winner.seat ?? `winner#${String(missing.length + 1)}`);
    }
  }

  if (missing.length > 0 || matched === 0) {
    return { verified: false, matchedWinners: matched, missingWinners: missing, rows: [] };
  }
  return { verified: true, matchedWinners: matched, missingWinners: [], rows };
}

/** Streams and parses all 45 verified Illinois county board member pages via `ctx.fetcher`. */
export async function readIlCountyBoards(
  ctx: RunContext,
  options?: {
    readonly targets?: readonly IlCountyBoardTarget[] | undefined;
    readonly winnersByCounty?: ReadonlyMap<string, readonly NovemberBoardWinner[]> | undefined;
  },
): Promise<DirectoryRead> {
  const targets = options?.targets ?? IL_COUNTY_BOARD_TARGETS;
  const allRows: DirectoryRow[] = [];
  const refused: string[] = [];
  const failed: string[] = [];
  const unread: string[] = [];
  let pagesRead = 0;

  for (const target of targets) {
    const file = await streamTransient(ctx, target.url, 'IL', 6_000_000);
    if (file.kind !== 'ok') {
      if (file.kind === 'refused') {
        refused.push(target.url);
      } else {
        failed.push(target.url);
      }
      continue;
    }
    pagesRead += 1;
    const html = new TextDecoder('utf-8').decode(file.bytes);
    const winners = options?.winnersByCounty?.get(target.county) ?? [];
    const outcome = parseIlCountyBoardHtml(html, target, {
      sourceUrl: file.finalUrl,
      readOn: ctx.today,
      winnerVerified: winners.length > 0,
    });
    if (outcome.status !== 'ok') {
      unread.push(
        `${target.county} County: ${outcome.status} (${String(outcome.parsedCount)}/${String(outcome.expectedSeats)})`,
      );
      continue;
    }
    const check = crossCheckCountyBoardWithWinners(outcome.rows, winners);
    if (!check.verified) {
      unread.push(
        `${target.county} County: held after winner cross-check (${String(check.missingWinners.length)} missing)`,
      );
      continue;
    }
    allRows.push(...check.rows);
  }

  allRows.sort(
    (a, b) =>
      byteOrder(a.unit.name, b.unit.name) ||
      byteOrder(a.seat ?? '', b.seat ?? '') ||
      byteOrder(a.holder?.full ?? '', b.holder?.full ?? ''),
  );

  const clean = cleanRows(allRows);
  const safeUnread = withoutContact(unread);
  if (clean.rows.length === 0) {
    return {
      kind: 'format',
      directory: SOURCE_IDS[0],
      url: IL_COUNTY_BOARDS.url,
    };
  }
  return {
    kind: 'ok',
    directory: SOURCE_IDS[0],
    rows: clean.rows,
    counts: countsOf(clean.rows, pagesRead, clean.droppedContact, safeUnread.length),
    refused,
    failed,
    unreadLines: safeUnread,
  };
}
