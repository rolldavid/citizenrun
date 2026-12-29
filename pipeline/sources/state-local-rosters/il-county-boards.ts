// Illinois county board member page reader covering verified official Illinois county board HTML pages.
//
// Safety guards enforced strictly:
// 1. Seat-cap & coverage guards: every county carries its verified modeled board seat count (from
//    data/verified-board-sizes.yaml and data/board-size-rules/il-county-boards.yaml). If parsing
//    a county page yields more unique board members than seats or fewer than half of expected seats,
//    that county's rows are held (never emit an overflowed or partial/broken board). For counties
//    with a separately-elected countywide Chair (St. Clair, Madison, Tazewell, DuPage), the Chair
//    is separated so district member seats never overflow.
// 2. Non-member & expired-term guards: county clerks, board administrative assistants, secretaries,
//    administrators, executive assistants, committee rosters, and members whose printed term has
//    already ended (e.g. 2022-2026 or Term expires 2026) are refused and remembered so nested
//    headings can never re-add them.
// 3. Handover & November-winner verification guard: Illinois county board members elected on
//    November 3, 2026 took office on December 7, 2026 (first Monday in December, 55 ILCS 5/2-3009).
//    `crossCheckCountyBoardWithWinners` NEVER treats an empty winner list as verified: it loads
//    certified November 2026 county-board winners from stage 7 results (when available) and holds
//    any county lacking certified winners or omitting a certified winner.
// 4. Zero-PII guard: every page is streamed transiently in memory (`transientStream: true`),
//    emails/phones/street addresses/ZIPs are stripped before parsing or quoting, and every row
//    passes `cleanRows` (`rowCarriesContact === false`).
import {
  BOfficeSchema,
  BResultSchema,
  IsoDateSchema,
  looksPersonal,
  namesShareKey,
  parseName,
  type BOffice,
  type BResult,
} from '@citizenrun/shared';
import { load } from 'cheerio';
import type { RunContext } from '../../lib/runner.ts';
import { loadStageRows } from '../../stages/shared/stage-io.ts';
import { cleanHolder, normalizeParty, streamTransient } from './batch23-shared.ts';
import { byteOrder } from './pdf-roster-helpers.ts';
import { cleanRows, countsOf, directoryRow, withoutContact, words } from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

export const SOURCE_IDS = ['il-county-boards'] as const;

/** Illinois November 2026 general election date. */
export const IL_NOV_2026_ELECTION_DATE = '2026-11-03';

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
 * Curated registry of verified official Illinois county board member pages.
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
    requiresWinnerVerification: true,
  },
  {
    county: 'Adams',
    censusKey: 'census:194541',
    url: 'https://www.adamscountyil.gov/county-board/adams-county-board/members/',
    expectedSeats: 21,
    requiresWinnerVerification: true,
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
    url: 'https://effinghamcountyil.gov/county-board/board-members/',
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
    requiresWinnerVerification: true,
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
    'Streams verified Illinois county board member pages transiently, stripping all contact data, excluding staff and expired terms, enforcing verified seat-count caps, and verifying against certified November 2026 winners.',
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
  /\b(?:committee\s+member|advisory|liaison|clerk\s+(?:to|of)\s+the\s+board|county\s+board\s+clerk|county\s+clerk|clerk\s*(?:&|and)\s*recorder|circuit\s+clerk|county\s+administrator|administrator|administration|board\s+secretary|county\s+board\s+secretary|secretary\s+to|board\s+administrative\s+assistant|executive\s+assistant|administrative\s+assistant|assistant|deputy|office\s+manager|receptionist|staff|director|coordinator|state'?s\s+attorney|attorney|counsel|engineer|treasurer|sheriff|coroner|auditor|recorder|assessor|superintendent|public\s+defender|probation|pretrial\s+services|notary|foia\s+officer|it\s+manager|minutes|agenda|calendar|meeting\s+schedule|contact\s+us|board\s+committees?|standing\s+committees?|committee\s+assignments?|points\s+of\s+contact)\b/iu;

const STANDALONE_CLERK_LABEL = /^(?:county\s+)?clerk$/iu;

const COMMITTEE_SECTION_HEADING =
  /^(?:committees?)$|\b(?:board\s+committees?|standing\s+committees?|committee\s+assignments?|county\s+board\s+assignments?|points\s+of\s+contact|advisory\s+boards?|appointed\s+boards?|meeting\s+dates?|meeting\s+information|past\s+members?|former\s+members?|past\s+meeting\s+minutes|next\s+meeting|board\s+meeting\s+minutes|agendas?|minutes|document\s+center|notice\s+of\s+foreclosures|quick\s+links|popular\s+links|popular\s+pages|most\s+popular|related\s+pages|share\s+this\s+page|elected\s+county\s+officials?|department\s+heads?)\b/iu;

const STAFF_SECTION_HEADING =
  /^(?:(?:county\s+board\s+|board\s+|administrative\s+|office\s+|support\s+)?staff|(?:county\s+)?administration|board\s+administrative\s+assistant|clerk\s+(?:to|of)\s+the\s+board|county\s+clerk|board\s+secretary|other\s+elected\s+officials?|county\s+officials?|department\s+heads?|contact\s+(?:us|information)|search\b.*)$/iu;

const BOARD_MEMBERS_SECTION_HEADING =
  /\b(?:county\s+board\s+members?|board\s+members?|county\s+commissioners?|board\s+of\s+commissioners?)\b/iu;

const NON_PERSON_UI_TOKEN =
  /\b(?:accessibility|toolbar|sitemap|navigation|navbar|sidebar|widget|dropdown|breadcrumb|hyperlink|webpage|website|homepage|portal|downloads?|calendar|agendas?|minutes|packets|ordinances|resolutions|directory|departments?|division|government|services|resources|documents|information|overview|copyright|disclaimer|privacy|feedback|subscribe|unsubscribe|newsletter|facebook|youtube|twitter|instagram|linkedin|search|login|logout|menu|maps?|county|illinois|districts?|precincts?|townships?|committees?|boards?|commissions?|commissioners?|members?|chair(?:man|woman|person)?|chaiman|denotes|officials?|elected|appointed|staff|administration|administrative|offices?|hours|address|phone|email|contacts?|meetings?|schedule|budget|budgetary|finance|elections?|zoning|planning|courthouse|building|terms?|expires?|expired|ending|pdf|faqs?|click\s+here|show\s+all|most\s+popular|view|read|more|learn|home|skip|main|content|share|print|translate|contrast|font|zoom|cruelty|adoption|payments|tickets|license|records|fees|complaints|court|council|development|veterans|memorial\s+hall|city\s+hall|town\s+hall|participation|youth|leadership|compensation|insurance|rates|revised|petition|application|solar|permit|form|dial|access|web\s+link|send\s+message|upcoming|welcome|duties|mission|photography|notice|incident|holiday|announcements|storm|damage|residents|emergency|foia|requests?|getting\s+married|marriage|animal\s+control|grant\s+writing|legislative\s+functions|authority|policy\s+making|ambulance\s+service|public\s+safety|resident\s+judge|community\s+organizations|mental\s+health|public\s+health|mass\s+transit|city\s+contracts)\b/iu;

const VACANT_TEXT =
  /\b(?:currently\s+vacant|vacant|vacancy|open\s+seat|unfilled|pending|tbd|to\s+be\s+(?:filled|appointed)|no\s+member)\b/iu;

const WORD_NUMERALS: Readonly<Record<string, string>> = {
  one: '1',
  two: '2',
  three: '3',
  four: '4',
  five: '5',
  six: '6',
  seven: '7',
  eight: '8',
  nine: '9',
  ten: '10',
};

const ROMAN_NUMERALS: Readonly<Record<string, string>> = {
  I: '1',
  II: '2',
  III: '3',
  IV: '4',
  V: '5',
  VI: '6',
  VII: '7',
  VIII: '8',
  IX: '9',
  X: '10',
};

function stripEmailsAndPhones(raw: string): string {
  return words(
    raw
      .replace(
        /This\s+email\s+address\s+is\s+being\s+protected\s+from\s+spambots\.\s*You\s+need\s+JavaScript\s+enabled\s+to\s+view\s+it\.?/giu,
        ' ',
      )
      .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/gu, ' ')
      .replace(/\[email\s*protected\]/giu, ' ')
      .replace(/\b\d{3}[-.\s](?:XXX[-.\s]XXXX|TBD)\b/giu, ' ')
      // Require +1 or 1- before area code so "District 1 (815) 555-0100" never eats "1".
      .replace(
        /(?:\+1[-.\s]?|\b1[-.])?(?:\(\d{3}\)[-.\s]?|\b\d{3}[-.\s])\d{3}[-.\s]\d{4}(?:\s*(?:x|ext\.?)\s*\d+)?/giu,
        ' ',
      )
      .replace(/\b(?:Hm|Home|Cell|Office|Ph|Phone|Fax)\s*:?\s*\d{3}[-.\s]\d{4}\b/giu, ' ')
      .replace(/\bhttps?:\/\/\S+/giu, ' '),
  );
}

function stripContactTokens(raw: string): string {
  return words(
    stripEmailsAndPhones(raw)
      .replace(/\bP\.?\s*O\.?\s*Box\s+\d+\b/giu, ' ')
      // Do not consume a preceding 4-digit year ("Term 2024-2028 2983 North 900 East Rd")
      // or a district committee phrase ("District 2 Serves on the Road & Bridge").
      .replace(
        /(?<!District\s+#?)\b(?!20\d{2}\b)\d{1,5}\s+(?!20\d{2}\b|Serves\b)[A-Za-z0-9.'-]+(?:\s+(?!20\d{2}\b|Serves\b)[A-Za-z0-9.'-]+){0,5}\s+(?:St\.?|Street|Ave\.?|Avenue|Rd\.?|Road(?!\s*(?:&|and)\s*Bridge\b)|Dr\.?|Drive|Ln\.?|Lane|Blvd\.?|Boulevard|Ct\.?|Court|Cir\.?|Circle|Pl\.?|Place|Way|Hwy\.?|Highway|Route|Rt\.?|Pkwy\.?|Parkway|Ter\.?|Terrace)\b(?:\s*,?\s*[A-Za-z .'-]+,?\s*IL\.?\s*\d{5}(?:-\d{4})?)?/giu,
        ' ',
      )
      .replace(/\b[A-Za-z .'-]+,\s*IL\.?\s+\d{5}(?:-\d{4})?\b/giu, ' '),
  );
}

function extractSeatLabel(text: string, allowSingleRomanI = false): string | null {
  const numeric = text.match(
    /\b(?:District|Distirct|Dist\.?|Ward)\s*(?:No\.?\s*|#\s*)?(\d{1,2}[A-C]?)\b/iu,
  );
  if (numeric?.[1] !== undefined) return `District ${numeric[1].toUpperCase()}`;

  const wordNum = text.match(
    /\b(?:District|Distirct|Dist\.?)\s+(One|Two|Three|Four|Five|Six|Seven|Eight|Nine|Ten)\b/iu,
  );
  if (wordNum?.[1] !== undefined) {
    const mapped = WORD_NUMERALS[wordNum[1].toLowerCase()];
    if (mapped !== undefined) return `District ${mapped}`;
  }

  const multiRoman = text.match(/\b(?:District|Distirct|Dist\.?)\s+(VIII|VII|III|IV|VI|II|IX)\b/u);
  if (multiRoman?.[1] !== undefined) {
    const mapped = ROMAN_NUMERALS[multiRoman[1]];
    if (mapped !== undefined) return `District ${mapped}`;
  }

  if (allowSingleRomanI) {
    const singleRoman = text.match(/\b(?:District|Distirct|Dist\.?)\s+(I|V|X)\b/u);
    if (singleRoman?.[1] !== undefined) {
      const mapped = ROMAN_NUMERALS[singleRoman[1]];
      if (mapped !== undefined) return `District ${mapped}`;
    }
  }

  const lettered = text.match(/\b(?:District|Dist\.?)\s+([A-N])\b/u);
  if (lettered?.[1] !== undefined) return `District ${lettered[1]}`;

  const compactPartyDist = text.match(/\b[RD]-(\d{1,2})(?!\d)/u);
  if (compactPartyDist?.[1] !== undefined) return `District ${compactPartyDist[1]}`;

  return null;
}

/** Strips committee-assignment clauses so committee chairs never leak into board Chair/Vice Chair. */
function stripCommitteeRoleNoise(text: string): string {
  return words(
    text
      .replace(
        /\b(?:Vice[-\s]?)?Chair(?:man|woman|person)?\s+(?:of|on)\s+the\s+[A-Za-z &/-]+Committee\b/giu,
        ' ',
      )
      .replace(/\bServes\s+on\s+[^|.]*$/giu, ' ')
      .replace(/\bCommittees?\b[\s\S]*$/iu, ' ')
      .replace(
        /(?:^|[\s|•-])(?:Land\s+Use|Finance|Public\s+Safety|Property|Road\s+and\s+Bridge|Compliance\s+and\s+Technology|Liquor\s+Commission|Education[^|]*|Law\s+&\s+Justice[^|]*|Animal\s+Control[^|]*|Elections[^|]*|Highway[^|]*|Personnel[^|]*|Budget[^|]*|Building[^|]*|Insurance[^|]*)\s*[–—-]?\s*\(?(?:Vice[-\s]?)?Chair(?:man|woman|person)?\)?/giu,
        ' ',
      ),
  );
}

function extractRole(text: string): {
  readonly role: 'Chair' | 'Vice Chair' | null;
  readonly isChairOnly: boolean;
} {
  const safe = stripCommitteeRoleNoise(text);
  if (/\bvice[-\s]?chair(?:man|woman|person)?\b|\(\s*vice\s*\)/iu.test(safe)) {
    return { role: 'Vice Chair', isChairOnly: false };
  }
  if (
    /\b(?:county\s+board\s+)?chair(?:man|woman|person)?\b|\bboard\s+chair\b|\(\s*chair\s*\)/iu.test(
      safe,
    )
  ) {
    const isChairOnly =
      /\bcounty\s+board\s+chair(?:man|woman|person)?\b/iu.test(safe) &&
      extractSeatLabel(safe) === null;
    return { role: 'Chair', isChairOnly };
  }
  return { role: null, isChairOnly: false };
}

function extractParty(text: string): string | null {
  const paren = text.match(/\(([RD]|Democrat(?:ic)?|Republican|Independent)\)/iu);
  if (paren?.[1] !== undefined) return normalizeParty(paren[1]);
  const dash = text.match(/[-–—]\s*(Democrat(?:ic)?|Republican|Independent)\b/iu);
  if (dash?.[1] !== undefined) return normalizeParty(dash[1]);
  const bare = text.match(/\bParty\s*:\s*(Democrat(?:ic)?|Republican|Independent|[RD])\b/iu);
  if (bare?.[1] !== undefined) return normalizeParty(bare[1]);
  const compact = text.match(/\b([RD])-(?:\d{1,2}|20\d{2})\b/u);
  if (compact?.[1] !== undefined) return normalizeParty(compact[1]);
  const leadingWord = text.match(
    /\b(Democrat(?:ic)?|Republican|Independent)\b(?=\s*[·,|]|\s+Term\b|\s+Board\s+Member\b)/iu,
  );
  if (leadingWord?.[1] !== undefined) return normalizeParty(leadingWord[1]);
  return null;
}

function twoOrFourDigitYear(raw: string): string {
  return raw.length === 2 ? `20${raw}` : raw;
}

function extractTermEnd(rawText: string): string | null {
  const text = stripEmailsAndPhones(rawText);

  // Full date ranges like "12/1/26-11/30/30" or "12/01/2026 - 11/30/2030".
  const dateRange = text.match(
    /\b\d{1,2}\/\d{1,2}\/\d{2,4}\s*[-–—]\s*(\d{1,2})\/(\d{1,2})\/(\d{2,4})\b/u,
  );
  if (dateRange?.[1] !== undefined && dateRange[2] !== undefined && dateRange[3] !== undefined) {
    const iso = `${twoOrFourDigitYear(dateRange[3])}-${dateRange[1].padStart(2, '0')}-${dateRange[2].padStart(2, '0')}`;
    if (IsoDateSchema.safeParse(iso).success) return iso;
  }

  // Year ranges like "2024-2028", "2024–2028", "2022 to 2026".
  const range = text.match(/\b20\d{2}\s*(?:[-–—]|to)\s*(20\d{2})\b/iu);
  if (range?.[1] !== undefined) return range[1];

  // Explicit slash/dash date after Term / Expires (e.g. "Term Expires: 11-30-28", "Term Expires: 12/04/2028").
  const slashOrDash = text.match(
    /\b(?:terms?(?:\s+(?:expires?|ends?|ending|exp\.?|through|in\s+year\s+in))?|expires?)\s*(?:[:–—-]\s*)?(\d{1,2})[/-](?:(\d{1,2})[/-])?(20\d{2}|\d{2})\b/iu,
  );
  if (slashOrDash?.[1] !== undefined && slashOrDash[3] !== undefined) {
    const year = twoOrFourDigitYear(slashOrDash[3]);
    if (slashOrDash[2] !== undefined) {
      const iso = `${year}-${slashOrDash[1].padStart(2, '0')}-${slashOrDash[2].padStart(2, '0')}`;
      if (IsoDateSchema.safeParse(iso).success) return iso;
    }
    return year;
  }

  // Explicit text term (e.g. "Term expires - 2026", "Term Exp. 2028", "Term through 2030",
  // "Terms expire in year in 2028", "Term Expires: December 2030").
  const explicit = text.match(
    /\b(?:terms?(?:\s+(?:expires?|ends?|ending|exp\.?|through|in\s+year\s+in))?|expires?)\s*(?:[:–—-]\s*)?(?:(?:in\s+year\s+in|in)\s+)?(?:(Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\s+(\d{1,2})?,?\s*)?(20\d{2})\b/iu,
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

  // Party-year shorthand like "R-2030", "D-2028".
  const partyYear = text.match(/\b[RD]-(20\d{2})\b/u);
  if (partyYear?.[1] !== undefined) return partyYear[1];

  // "Elected 2024 4 year term" -> "2028".
  const electedTerm = text.match(/\belected\s+(20\d{2})\b[^0-9]{1,20}(\d)\s*[- ]?year\s+term\b/iu);
  if (electedTerm?.[1] !== undefined && electedTerm[2] !== undefined) {
    const endYear = Number.parseInt(electedTerm[1], 10) + Number.parseInt(electedTerm[2], 10);
    if (endYear >= 2020 && endYear <= 2040) return String(endYear);
  }

  // Short MM/YY column like "| 12/30" or "| 12/28" or "| 12/26".
  const shortMmYy = text.match(/(?:^|\|\s*)(1[0-2]|0?[1-9])\/(2[4-9]|3[0-4])(?:\s*$|\s*\|)/u);
  if (shortMmYy?.[2] !== undefined) return `20${shortMmYy[2]}`;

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
      // Strip leading honorifics and section-title prefixes.
      .replace(/^(?:the\s+)?honorable\s+/iu, '')
      .replace(/^chair(?:man|woman|person)?\s+of\s+the\s+[^:]{2,50}:\s*/iu, '')
      .replace(
        /^(?:district|dist\.?)\s*(?:no\.?\s*|#\s*)?(?:\d{1,2}[A-C]?|[A-N])\s*[-–—:]\s*/iu,
        '',
      )
      .replace(/\bSend\s+Message\b/giu, '')
      // Strip party marker and any trailing town/role after "(R)" or "(D)" (e.g. "Becky Hawn (R) Keithsburg").
      .replace(/\(\s*(?:[RD]|Democrat(?:ic)?|Republican|Independent)\s*\).*$/iu, '')
      .replace(/\b[RD]-(?:\d{1,2}|20\d{2})\b.*$/u, '')
      .replace(
        /\b(?:District|Distirct|Dist\.?|Ward)\s*(?:No\.?\s*|#\s*)?(?:\d{1,2}[A-C]?|One|Two|Three|Four|Five|Six|Seven|Eight|Nine|Ten|I{1,3}|IV|V|[A-N])\b.*$/iu,
        '',
      )
      .replace(/\(\s*(?:board\s+)?(?:vice[-\s]?)?chair(?:man|woman|person)?\s*\)/giu, '')
      .replace(/\(\s*vice\s*\)/giu, '')
      .replace(/\b(?:County\s+)?(?:Board\s+)?(?:Vice[-\s]?)?Chair(?:man|woman|person)?\b/giu, '')
      .replace(/\b(?:County\s+)?(?:Board\s+)?(?:Member|Commissioner|Representative)\b/giu, '')
      .replace(/[–—-]\s*Secretary\b.*$/iu, '')
      .replace(/[-–—]\s*(?:Democrat(?:ic)?|Republican|Independent)\b.*$/iu, '')
      .replace(
        /\b(?:Term(?:\s+(?:Expires?|Ends?|Ending|Length|Dates?|Exp\.?|Through))?|Expires?|Elected\s+20\d{2})\b.*$/iu,
        '',
      )
      .replace(/\b20\d{2}\s*(?:[-–—]|to)\s*20\d{2}\b/giu, '')
      .replace(/^[,;:|–—\s-]+|[,;:|–—\s-]+$/gu, ''),
  );
  return normalizeLastFirst(stripped);
}

function hasBoardMemberContext(
  safeContext: string,
  inheritedSeat: string | null,
  inheritedRole: 'Chair' | 'Vice Chair' | null,
  sectionContext: boolean,
): boolean {
  if (inheritedSeat !== null || inheritedRole !== null || sectionContext) return true;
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

/** Unwraps Duda CDN JSON `{ content: "<html>..." }` responses when present. */
function unwrapHtmlBody(raw: string): string {
  const trimmed = raw.trimStart();
  if (!trimmed.startsWith('{')) return raw;
  try {
    const parsed: unknown = JSON.parse(trimmed);
    if (
      typeof parsed === 'object' &&
      parsed !== null &&
      'content' in parsed &&
      typeof (parsed as { readonly content?: unknown }).content === 'string'
    ) {
      const content = (parsed as { readonly content: string }).content;
      if (content.includes('<')) return content;
    }
  } catch {
    // Not a JSON wrapper; treat as raw HTML.
  }
  return raw;
}

function looksLikeStaffOrNonMember(
  rawNameText: string,
  safeContext: string,
  roleOnlyText: string,
): boolean {
  const isExplicitBoardMember =
    /\b(?:county\s+board\s+member|board\s+member|county\s+commissioner|commissioner)\b/iu.test(
      safeContext,
    );
  if (VACANT_TEXT.test(rawNameText) || STAFF_OR_COMMITTEE_SKIP.test(rawNameText)) {
    return true;
  }
  if (STANDALONE_CLERK_LABEL.test(words(roleOnlyText))) {
    return true;
  }
  // Allow "Clerk" label inside a card whose title/role text says Clerk without board-member context.
  if (/\bclerk\b/iu.test(roleOnlyText) && !isExplicitBoardMember) {
    return true;
  }
  if (
    STAFF_OR_COMMITTEE_SKIP.test(stripCommitteeRoleNoise(safeContext)) &&
    !isExplicitBoardMember
  ) {
    return true;
  }
  return false;
}

/**
 * Parses an Illinois county board HTML page into validated, zero-PII `DirectoryRow` records.
 * Enforces seat-count caps (no county board ever emits more names than `target.expectedSeats`),
 * non-member/expired-term guards, and handover/staleness checks.
 */
export function parseIlCountyBoardHtml(
  rawHtml: string,
  target: IlCountyBoardTarget,
  options: {
    readonly sourceUrl: string;
    readonly readOn: string;
    readonly winnerVerified?: boolean | undefined;
  },
): CountyBoardParseOutcome {
  if (!IsoDateSchema.safeParse(options.readOn).success || rawHtml.trim() === '') {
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

  const html = unwrapHtmlBody(rawHtml);
  const pageUsesRomanDistricts = /\b(?:District|Distirct|Dist\.?)\s+(?:II|III|IV)\b/u.test(html);
  const seatOf = (text: string): string | null => extractSeatLabel(text, pageUsesRomanDistricts);

  // Preserve explicit line breaks inside <p>/<span>/<td> with a marker before inserting spaces
  // at block boundaries so adjacent text never glues together ("Alice Smith<br>Term: 2028").
  const BR_MARKER = ' \uE000 ';
  const spacedHtml = html
    .replace(/<br\s*\/?>/giu, BR_MARKER)
    .replace(
      /<\/?(?:p|div|li|ul|ol|tr|td|th|h[1-6]|dt|dd|section|article|hr|blockquote|address)\b[^>]*>/giu,
      (tag) => ` ${tag} `,
    );
  const $ = load(spacedHtml);
  // Keep <form> intact because ASP.NET pages wrap their entire body inside one <form>.
  // Remove only form controls, scripts, styles, navigation chrome, modals, and footers.
  $(
    'script, style, noscript, svg, nav, header, footer, aside, iframe, select, option, textarea, button, input, .modal, [role="navigation"], [role="menu"], .navbar, .site-footer, #t4-footer, .widget_nav_menu, .djacc',
  ).remove();

  // Remove committee and staff sections without destroying any subsequent Board Members section.
  $('h1, h2, h3, h4, h5, h6').each((_, heading) => {
    const label = words($(heading).text().replaceAll('\uE000', ' '));
    if (seatOf(label) !== null || BOARD_MEMBERS_SECTION_HEADING.test(label)) return;
    if (!COMMITTEE_SECTION_HEADING.test(label) && !STAFF_SECTION_HEADING.test(label)) return;

    // For accordion/wrapper sections (Richland Committees accordion, Jasper Points of Contact,
    // Brown Beaver Builder committees, Wayne Elementor committees), anchor at the wrapper block.
    const accordionItem = $(heading).closest('.accordion-item');
    if (accordionItem.length > 0 && !BOARD_MEMBERS_SECTION_HEADING.test(accordionItem.text())) {
      accordionItem.remove();
      return;
    }
    const flModule = $(heading).closest('.fl-module');
    if (flModule.length > 0 && !BOARD_MEMBERS_SECTION_HEADING.test(flModule.text())) {
      const nextSibs = flModule.nextAll();
      const rm: unknown[] = [];
      for (const sib of nextSibs.toArray()) {
        if (BOARD_MEMBERS_SECTION_HEADING.test(words($(sib).text().replaceAll('\uE000', ' '))))
          break;
        rm.push(sib);
      }
      flModule.remove();
      for (const node of rm) $(node as never).remove();
      return;
    }

    const parent = $(heading).parent();
    const isElementorHeading = parent.hasClass('elementor-widget-container');
    const anchor = isElementorHeading ? parent.parent() : $(heading);
    const nextSiblings = anchor.nextAll();
    const toRemove: unknown[] = [];
    for (const sib of nextSiblings.toArray()) {
      const sibText = words($(sib).text().replaceAll('\uE000', ' '));
      if (BOARD_MEMBERS_SECTION_HEADING.test(sibText)) break;
      toRemove.push(sib);
    }
    anchor.remove();
    for (const node of toRemove) $(node as never).remove();
  });

  type StrategyState = {
    readonly candidates: ParsedMemberCandidate[];
    readonly seenNames: Set<string>;
    readonly refusedNames: Set<string>;
    sawAnyTermEnd: boolean;
    sawActiveTermEnd: boolean;
  };

  const makeState = (): StrategyState => ({
    candidates: [],
    seenNames: new Set<string>(),
    refusedNames: new Set<string>(),
    sawAnyTermEnd: false,
    sawActiveTermEnd: false,
  });

  const pushCandidate = (
    state: StrategyState,
    rawNameText: string,
    rawContextText: string,
    inheritedSeat: string | null,
    inheritedRole: 'Chair' | 'Vice Chair' | null = null,
    sectionContext = false,
    roleSourceText?: string,
  ): boolean => {
    const cleanRawName = words(rawNameText.replaceAll('\uE000', ' '));
    const cleanRawContext = words(rawContextText.replaceAll('\uE000', ' '));
    const roleText = words((roleSourceText ?? rawNameText).replaceAll('\uE000', ' '));
    const safeContext = stripContactTokens(cleanRawContext);
    const cleaned = cleanCandidateName(cleanRawName);
    if (cleaned === '' || looksPersonal(cleaned) || NON_PERSON_UI_TOKEN.test(cleaned)) {
      return false;
    }
    const holder = cleanHolder(cleaned);
    if (holder === null) return false;

    const key = holder.full.toLowerCase();
    if (state.refusedNames.has(key) || state.seenNames.has(key)) return false;

    if (looksLikeStaffOrNonMember(cleanRawName, safeContext, roleText)) {
      state.refusedNames.add(key);
      return false;
    }

    const termEnd = extractTermEnd(cleanRawContext);
    if (termEnd !== null) {
      state.sawAnyTermEnd = true;
      if (isTermExpiredBeforeHandover(termEnd, options.readOn)) {
        state.refusedNames.add(key);
        return false;
      }
      state.sawActiveTermEnd = true;
    }

    if (!hasBoardMemberContext(safeContext, inheritedSeat, inheritedRole, sectionContext)) {
      return false;
    }

    const seat = seatOf(safeContext) ?? inheritedSeat;
    const roleInfo = extractRole(roleSourceText !== undefined ? roleText : safeContext);
    const role = roleInfo.role ?? inheritedRole;
    const party = extractParty(cleanRawContext);
    const isSeparateChair =
      target.separateChair === true && role === 'Chair' && (seat === null || roleInfo.isChairOnly);

    state.seenNames.add(key);
    state.candidates.push({
      fullName: holder.full,
      seat,
      role,
      isSeparateChair,
      party,
      termEnd,
    });
    return true;
  };

  // Strategy 1: HTML tables (standard rows, First/Last columns, multi-cell rows, columnar district tables).
  const tableState = makeState();
  $('table').each((_, tableEl) => {
    const tableText = words($(tableEl).text().replaceAll('\uE000', ' '));
    if (
      (COMMITTEE_SECTION_HEADING.test(tableText) &&
        !/\b(?:district|commissioner|chairman|county\s+board\s+position)\b/iu.test(tableText)) ||
      /\b(?:sunday\s+monday\s+tuesday|circuit\s+clerk.*sheriff|supervisor\s+of\s+assessments.*animal\s+control)\b/iu.test(
        tableText,
      )
    ) {
      return;
    }
    const prevHeading = words(
      $(tableEl).prevAll('h1, h2, h3, h4').first().text().replaceAll('\uE000', ' '),
    );
    const precededByBoardHeading = BOARD_MEMBERS_SECTION_HEADING.test(prevHeading);

    const rowsEls = $(tableEl).find('tr').toArray();
    if (rowsEls.length === 0) return;

    // Check for columnar district table (Menard pattern: tr[0] = "District 1 | District 2 | ...").
    const firstRowCells = $(rowsEls[0])
      .find('th, td')
      .map((__, c) => words($(c).text().replaceAll('\uE000', ' ')))
      .get();
    if (
      firstRowCells.length >= 3 &&
      firstRowCells.every((c) => seatOf(c) !== null) &&
      rowsEls.length >= 2
    ) {
      for (const tr of rowsEls.slice(1)) {
        $(tr)
          .find('td')
          .each((colIdx, cellEl) => {
            const seat = seatOf(firstRowCells[colIdx] ?? '');
            const cellRaw = words($(cellEl).text().replaceAll('\uE000', ' '));
            const strongName = words(
              $(cellEl).find('strong, b, a').first().text().replaceAll('\uE000', ' '),
            );
            const nameText = strongName !== '' && strongName.length <= 80 ? strongName : cellRaw;
            pushCandidate(tableState, nameText, cellRaw, seat, null, true, nameText);
          });
      }
      return;
    }

    let tableDistrict: string | null = null;
    let tableHasBoardHeader =
      precededByBoardHeading ||
      (/\bname\b/iu.test(firstRowCells.join(' ')) &&
        /\b(?:chair(?:man|woman|person)?|vice[-\s]?chair|county\s+board|commissioner)\b/iu.test(
          tableText,
        ));
    let firstNameCol = -1;
    let lastNameCol = -1;
    let districtCol = -1;
    let roleCol = -1;
    let committeeCol = -1;

    for (const tr of rowsEls) {
      const rawCells = $(tr)
        .find('th, td')
        .map((__, cell) => ({
          el: cell,
          text: words($(cell).text().replaceAll('\uE000', ' ')),
          rawWithBr: $(cell).text(),
        }))
        .get();
      const nonEmptyCells = rawCells.filter((c) => c.text !== '');
      if (nonEmptyCells.length === 0) continue;

      const rowText = nonEmptyCells.map((c) => c.text).join(' | ');
      if (nonEmptyCells.length === 1) {
        const only = nonEmptyCells[0]?.text ?? '';
        if (STAFF_SECTION_HEADING.test(only) || COMMITTEE_SECTION_HEADING.test(only)) {
          tableDistrict = null;
          break;
        }
        const d = seatOf(only);
        const maybeOnlyName = cleanCandidateName(
          only
            .split('\uE000')
            .map(words)
            .find((l) => l !== '') ?? only,
        );
        if (
          d !== null &&
          (maybeOnlyName === '' ||
            NON_PERSON_UI_TOKEN.test(maybeOnlyName) ||
            cleanHolder(maybeOnlyName) === null)
        ) {
          tableDistrict = d;
          continue;
        }
      }

      const headerCellPattern =
        /^(?:sort|name|first\s+name|last\s+name|member(?:\s+name)?|(?:county\s+)?board\s+member|district|commissioner|title|position|(?:county\s+board\s+)?position|role|office|party|email|e-mail|phone|contact|address|committees?|committee\s+assignments?|term(?:\s+(?:length|expires?|ends?))?)$/iu;
      const allTh = $(tr).find('td').length === 0 && $(tr).find('th').length > 0;
      if (allTh || nonEmptyCells.every((c) => headerCellPattern.test(c.text))) {
        if (
          /\b(?:member|district|commissioner|term|county\s+board|first\s+name)\b/iu.test(rowText)
        ) {
          tableHasBoardHeader = true;
        }
        rawCells.forEach((c, idx) => {
          const lower = c.text.toLowerCase();
          if (lower === 'first name') firstNameCol = idx;
          else if (lower === 'last name') lastNameCol = idx;
          else if (lower === 'district') districtCol = idx;
          else if (/^(?:county\s+board\s+)?(?:position|role|title)$/u.test(lower)) roleCol = idx;
          else if (/committee/u.test(lower)) committeeCol = idx;
        });
        continue;
      }

      // Update district from explicit district cell or any standalone District cell (e.g. DeWitt col 1).
      const districtCellText =
        districtCol >= 0
          ? (rawCells[districtCol]?.text ?? '')
          : (rawCells.find((c) => seatOf(c.text) !== null && c.text.length <= 24)?.text ??
            rawCells[0]?.text ??
            '');
      let rowSeat = seatOf(districtCellText);
      if (rowSeat === null && districtCol >= 0) {
        const bareNum = districtCellText.match(/^#?\s*(\d{1,2}[A-C]?)$/iu);
        if (bareNum?.[1] !== undefined) rowSeat = `District ${bareNum[1].toUpperCase()}`;
      }
      if (rowSeat !== null) {
        tableDistrict = rowSeat;
      }

      const roleCellText = roleCol >= 0 ? (rawCells[roleCol]?.text ?? '') : undefined;

      // Split First Name + Last Name columns (Moultrie pattern).
      if (firstNameCol >= 0 && lastNameCol >= 0) {
        const full = words(
          `${rawCells[firstNameCol]?.text ?? ''} ${rawCells[lastNameCol]?.text ?? ''}`,
        );
        if (full !== '') {
          pushCandidate(
            tableState,
            full,
            rowText,
            rowSeat ?? tableDistrict,
            null,
            true,
            roleCellText ?? full,
          );
        }
        continue;
      }

      // Skip staff/non-board rows and record any person name as refused.
      const rowWithoutCommittee = rawCells
        .filter((_, idx) => idx !== committeeCol)
        .map((c) => c.text)
        .filter(Boolean)
        .join(' | ');
      if (
        STAFF_OR_COMMITTEE_SKIP.test(stripCommitteeRoleNoise(rowWithoutCommittee)) &&
        !/\b(?:county\s+board\s+member|board\s+member|county\s+commissioner|commissioner)\b/iu.test(
          rowWithoutCommittee,
        )
      ) {
        for (const cell of nonEmptyCells.slice(0, 3)) {
          const maybe = cleanCandidateName(cell.text);
          const h = maybe !== '' && !NON_PERSON_UI_TOKEN.test(maybe) ? cleanHolder(maybe) : null;
          if (h !== null) tableState.refusedNames.add(h.full.toLowerCase());
        }
        continue;
      }

      const firstNonEmptyLine = (cell: {
        readonly rawWithBr: string;
        readonly text: string;
      }): string =>
        cell.rawWithBr
          .split('\uE000')
          .map((l) => words(l))
          .find((l) => l !== '') ?? cell.text;

      // Multi-member row (Stephenson: 2 member cells with terms; Boone: 2-4 member cells with terms).
      const hasStandaloneEmailOrPhoneCol = rawCells.some(
        (c) =>
          /^[^\s@]+@[^\s@]+\.[^\s@]+$/u.test(c.text) ||
          /^\(?\d{3}\)?[-.\s]\d{3}[-.\s]\d{4}$/u.test(c.text),
      );
      const memberCells = hasStandaloneEmailOrPhoneCol
        ? []
        : rawCells.filter((cell) => {
            if (cell.text === '' || seatOf(cell.text) === cell.text) return false;
            const firstLine = firstNonEmptyLine(cell);
            const maybe = cleanCandidateName(firstLine);
            return (
              maybe !== '' &&
              !NON_PERSON_UI_TOKEN.test(maybe) &&
              cleanHolder(maybe) !== null &&
              (extractTermEnd(cell.text) !== null || /\bTerm\b/iu.test(cell.text))
            );
          });

      if (memberCells.length >= 2) {
        for (const cell of memberCells) {
          const firstLine = firstNonEmptyLine(cell);
          const linkOrStrong = words(
            $(cell.el).find('a, strong, b').first().text().replaceAll('\uE000', ' '),
          );
          const candidateName =
            linkOrStrong !== '' &&
            linkOrStrong.length <= 60 &&
            cleanHolder(cleanCandidateName(linkOrStrong)) !== null
              ? linkOrStrong
              : firstLine;
          pushCandidate(
            tableState,
            candidateName,
            cell.text,
            rowSeat ?? tableDistrict,
            null,
            tableHasBoardHeader || tableDistrict !== null,
            candidateName,
          );
        }
        continue;
      }

      // Standard single-member row: find the name cell (first 3 non-empty cells).
      for (const cell of nonEmptyCells.slice(0, 3)) {
        const firstLine = firstNonEmptyLine(cell);
        const headingText = words(
          $(cell.el).find('h2, h3, h4, h5, strong, b, a').first().text().replaceAll('\uE000', ' '),
        );
        const nameSource =
          headingText !== '' &&
          headingText.length <= 70 &&
          !NON_PERSON_UI_TOKEN.test(cleanCandidateName(headingText)) &&
          cleanHolder(cleanCandidateName(headingText)) !== null
            ? headingText
            : firstLine;
        const maybe = cleanCandidateName(nameSource);
        if (maybe !== '' && !NON_PERSON_UI_TOKEN.test(maybe) && cleanHolder(maybe) !== null) {
          const roleSource = roleCellText !== undefined ? roleCellText : rowWithoutCommittee;
          pushCandidate(
            tableState,
            nameSource,
            rowWithoutCommittee,
            rowSeat ?? tableDistrict,
            null,
            tableHasBoardHeader,
            roleSource,
          );
          break;
        }
      }
    }
  });

  // Strategy 2: Structured cards, Bootstrap/Elementor/Beaver Builder blocks, headings, lists, and <br> lines.
  const cardState = makeState();
  const tableMembersOnly = tableState.candidates.filter((c) => !c.isSeparateChair);
  const runStrategy2 =
    tableMembersOnly.length < minRequiredMembers(target.expectedSeats) ||
    tableMembersOnly.length > target.expectedSeats;

  if (runStrategy2) {
    const CARD_SELECTOR = [
      'article',
      '.card',
      '.member',
      '.board-member',
      '.et_pb_team_member',
      '.et_pb_blurb',
      '.elementor-widget-eael-team-member',
      '.elementor-widget-container',
      '.fl-post-text',
      '.contact-single',
      '[id$="-panel-members"] .rounded-lg',
      '.staff-member',
      '.directory-item',
    ].join(', ');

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

    const pickCardNameText = (cardEl: unknown, fullText: string): string => {
      const card = $(cardEl as never);
      // Priority 1: explicit name/heading elements (avoids picking <b>Phone:</b> before <h2>Name</h2>).
      const prioritySelectors = [
        '.eael-team-member-name',
        '.fl-post-title',
        '.member-name',
        '.post__title',
        '.card-title',
        'p.fs-3',
        '.font-semibold',
        'h2, h3, h4, h5, h6',
        '.card-body > p:first-child',
        'strong, b',
      ];
      for (const sel of prioritySelectors) {
        const nodes = card.find(sel).toArray();
        for (const n of nodes) {
          const t = words($(n).text().replaceAll('\uE000', ' '));
          if (t === '' || t.length > 90) continue;
          if (VACANT_TEXT.test(t)) return t;
          const cleaned = cleanCandidateName(t);
          if (
            cleaned !== '' &&
            !NON_PERSON_UI_TOKEN.test(cleaned) &&
            cleanHolder(cleaned) !== null
          ) {
            return t;
          }
        }
      }
      // Fallback: check individual lines / spans (e.g. Iroquois .contact-single <span>Brent Sinn</span>).
      const spans = card.find('span, div, p').toArray();
      for (const n of spans) {
        if ($(n).children('div').length > 0) continue;
        const t = words($(n).text().replaceAll('\uE000', ' '));
        if (t === '' || t.length > 70) continue;
        const cleaned = cleanCandidateName(t);
        if (cleaned !== '' && !NON_PERSON_UI_TOKEN.test(cleaned) && cleanHolder(cleaned) !== null) {
          return t;
        }
      }
      return fullText;
    };

    const processBrLines = (
      rawWithBr: string,
      inheritedSeat: string | null,
      inheritedRole: 'Chair' | 'Vice Chair' | null,
      inBoardSection: boolean,
    ): boolean => {
      if (!rawWithBr.includes('\uE000')) return false;
      const lines = rawWithBr
        .split('\uE000')
        .map((line) => words(line))
        .filter((line) => line !== '');
      if (lines.length < 2) return false;

      // Only treat as a multi-member <br>-delimited block when >= 2 lines contain distinct person names
      // (so single-member blocks like "<p>Amy Mohme<br>2026-2030</p>" or Adams "<p>Bret Austin<br>Term expires - 2026</p>" stay intact!).
      const distinctPersonLines = new Set<string>();
      for (const line of lines) {
        const c = cleanCandidateName(line);
        if (c === '' || NON_PERSON_UI_TOKEN.test(c)) continue;
        const h = cleanHolder(c);
        if (h !== null) distinctPersonLines.add(h.full.toLowerCase());
      }
      if (distinctPersonLines.size < 2) return false;

      let lineSeat = inheritedSeat;
      let addedAny = false;
      for (const line of lines) {
        const lineDist = seatOf(line);
        if (lineDist !== null) {
          lineSeat = lineDist;
          const afterDist = cleanCandidateName(line);
          if (
            afterDist === '' ||
            NON_PERSON_UI_TOKEN.test(afterDist) ||
            cleanHolder(afterDist) === null
          ) {
            continue;
          }
        }
        const hasLineContext =
          lineDist !== null ||
          lineSeat !== null ||
          inBoardSection ||
          extractRole(line).role !== null ||
          /\bboard\s+member\b/iu.test(line);
        if (!hasLineContext) continue;
        if (pushCandidate(cardState, line, line, lineSeat, inheritedRole, inBoardSection, line)) {
          addedAny = true;
        }
      }
      return addedAny;
    };

    // Detect paired Revize gallery rows: a <div> directly containing N <p> member cells paired
    // 1-to-1 with N <a> links to chairman/administrator/District_N pages (Madison pattern).
    const pairedGalleryDivs = $('div')
      .filter((__, divEl) => {
        const ps = $(divEl).children('p');
        const links = $(divEl).children('a[href]');
        if (ps.length === 0 || ps.length !== links.length || ps.length > 6) return false;
        return links
          .toArray()
          .every((a) =>
            /(?:chairman|administrator|district[_-]?\d+)\.(?:php|aspx|html?)$/iu.test(
              $(a).attr('href') ?? '',
            ),
          );
      })
      .toArray();
    if (pairedGalleryDivs.length >= 2) {
      for (const divEl of pairedGalleryDivs) {
        const ps = $(divEl).children('p').toArray();
        const links = $(divEl).children('a[href]').toArray();
        for (let i = 0; i < ps.length; i += 1) {
          const pEl = ps[i];
          const aEl = links[i];
          if (pEl === undefined || aEl === undefined) continue;
          markTreeVisited(pEl);
          const pText = words($(pEl).text().replaceAll('\uE000', ' '));
          const href = $(aEl).attr('href') ?? '';
          const hrefMeta = /administrator/iu.test(href)
            ? 'County Administrator'
            : /chairman/iu.test(href)
              ? 'County Board Chairman'
              : (() => {
                  const m = href.match(/district[_-]?(\d{1,2})\b/iu);
                  return m?.[1] !== undefined ? `District ${m[1]}` : '';
                })();
          pushCandidate(
            cardState,
            pText,
            `${pText} ${hrefMeta}`,
            seatOf(hrefMeta),
            null,
            true,
            hrefMeta,
          );
        }
      }
    }

    // Detect Bootstrap-style card groups using <p class="m-0 fs-3"> (Carroll, Piatt).
    const fs3Names = cardState.candidates.length === 0 ? $('p.fs-3').toArray() : [];
    if (fs3Names.length >= 3) {
      for (const nameEl of fs3Names) {
        const nameText = words($(nameEl).text().replaceAll('\uE000', ' '));
        let cardParent = $(nameEl).closest('.staff-info');
        if (cardParent.length === 0) {
          cardParent = $(nameEl).parent();
          if (words(cardParent.text().replaceAll('\uE000', ' ')) === nameText) {
            cardParent = cardParent.parent();
          }
        }
        const cardText = words(cardParent.text().replaceAll('\uE000', ' '));
        if (cardText.length > 600) continue;
        markTreeVisited(cardParent.get(0));
        // Role label is in the <p> siblings of the name (e.g. "Chair / District II", "Clerk", "County Administrator").
        const roleLabel = words(
          cardParent
            .find('p')
            .not(nameEl)
            .map((__, p) => words($(p).text().replaceAll('\uE000', ' ')))
            .get()
            .join(' | '),
        );
        pushCandidate(cardState, nameText, cardText, null, null, true, roleLabel);
      }
    }

    if (cardState.candidates.length === 0) {
      let activeDistrict: string | null = null;
      let pendingRole: 'Chair' | 'Vice Chair' | null = null;
      let inBoardMembersSection = false;
      let boardMemberHintPending = false;

      $(`h1, h2, h3, h4, h5, h6, ${CARD_SELECTOR}, li, p, span`).each((_, el) => {
        if (visitedNodes.has(el)) return;
        const tag = el.tagName.toLowerCase();
        // Only inspect <span> if it directly contains <br>-delimited board members (Putnam pattern).
        if (tag === 'span') {
          const rawSpan = $(el).text();
          if (
            !rawSpan.includes('\uE000') ||
            $(el).find('div, p, table').length > 0 ||
            !/\b(?:Chairman|Vice-?Chairman|Board Member)\b/iu.test(rawSpan)
          ) {
            return;
          }
          if (processBrLines(rawSpan, activeDistrict, pendingRole, true)) {
            markTreeVisited(el);
            pendingRole = null;
          }
          return;
        }

        const rawWithBr = $(el).text();
        const text = words(rawWithBr.replaceAll('\uE000', ' '));
        if (text === '' || text.length > 2500) return;

        const isHeading =
          tag === 'h1' ||
          tag === 'h2' ||
          tag === 'h3' ||
          tag === 'h4' ||
          tag === 'h5' ||
          tag === 'h6';

        if (isHeading) {
          if (STAFF_SECTION_HEADING.test(text) || COMMITTEE_SECTION_HEADING.test(text)) {
            activeDistrict = null;
            pendingRole = null;
            inBoardMembersSection = false;
            boardMemberHintPending = false;
            return;
          }
          if (BOARD_MEMBERS_SECTION_HEADING.test(text) && text.length <= 90) {
            inBoardMembersSection = true;
            pendingRole = null;
            return;
          }
          const d = seatOf(text);
          if (d !== null && text.length < 60) {
            const maybeName = cleanCandidateName(text);
            if (
              maybeName === '' ||
              NON_PERSON_UI_TOKEN.test(maybeName) ||
              cleanHolder(maybeName) === null
            ) {
              activeDistrict = d;
              pendingRole = null;
              // Check if immediate sibling <p> holds the single member for this district (Effingham: <h4>District A</h4><p>Ronald Kelly</p>).
              const nextP = $(el).next('p');
              const nextPNode = nextP.get(0);
              if (nextPNode !== undefined && !visitedNodes.has(nextPNode)) {
                const nextPText = words(nextP.text().replaceAll('\uE000', ' '));
                if (
                  nextPText !== '' &&
                  nextPText.length <= 90 &&
                  !nextPText.includes('(') &&
                  cleanHolder(cleanCandidateName(nextPText)) !== null
                ) {
                  markTreeVisited(nextPNode);
                  pushCandidate(
                    cardState,
                    nextPText,
                    `${text} ${nextPText}`,
                    d,
                    null,
                    true,
                    nextPText,
                  );
                }
              }
              return;
            }
          }
          const roleOnly = extractRole(text);
          if (roleOnly.role !== null && text.length < 50) {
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

        // Elementor single-label blocks right before a name heading (Alexander: <p>County chairman</p> then <h4>Name</h4>).
        if ((tag === 'p' || $(el).hasClass('elementor-widget-container')) && text.length <= 50) {
          if (/^white\s+county\s+board\s+members$/iu.test(text)) {
            inBoardMembersSection = true;
            return;
          }
          if (/^(?:county\s+)?board\s+member$/iu.test(text)) {
            boardMemberHintPending = true;
            return;
          }
          if (/^(?:county\s+)?(?:vice[-\s]?)?chair(?:man|woman|person)?$/iu.test(text)) {
            pendingRole = extractRole(text).role;
            boardMemberHintPending = true;
            return;
          }
        }

        const isPageArticle =
          tag === 'article' &&
          (/\btype-page\b|\bpage\b/iu.test($(el).attr('class') ?? '') ||
            $(el).find('h1, h2, h3, h4').length >= 2 ||
            $(el).find('ul').length >= 2 ||
            $(el).find('p').length >= 6 ||
            text.length > 500);
        const isExplicitCard = !isPageArticle && $(el).is(CARD_SELECTOR);
        if (isExplicitCard) {
          if ($(el).find(CARD_SELECTOR).length > 0) return;
          if (text.length > 900) return;
          // Elementor widget containing ONLY a district/section heading or a label: let inner element handle state.
          if ($(el).hasClass('elementor-widget-container')) {
            const innerHeading = $(el).find('h1, h2, h3, h4, h5, h6').first();
            const innerHText = words(innerHeading.text().replaceAll('\uE000', ' '));
            if (
              innerHeading.length > 0 &&
              innerHText === text &&
              (seatOf(text) !== null ||
                BOARD_MEMBERS_SECTION_HEADING.test(text) ||
                STAFF_SECTION_HEADING.test(text) ||
                COMMITTEE_SECTION_HEADING.test(text))
            ) {
              return;
            }
            // If widget contains <p> with <br>-delimited multiple members (Wayne) or <ul><li> (Warren), let inner walk handle it.
            if ($(el).find('p, li').length >= 3) return;
            // If widget only contains a name heading (Alexander), inherit pending role/board hint.
            if (
              innerHeading.length > 0 &&
              innerHText === text &&
              (pendingRole !== null || boardMemberHintPending || inBoardMembersSection)
            ) {
              markTreeVisited(el);
              const added = pushCandidate(
                cardState,
                innerHText,
                `${pendingRole ?? 'Board Member'} ${innerHText}`,
                activeDistrict,
                pendingRole,
                inBoardMembersSection || boardMemberHintPending,
                pendingRole ?? '',
              );
              if (added) {
                pendingRole = null;
                boardMemberHintPending = false;
              }
              return;
            }
          }

          markTreeVisited(el);
          const candidateText = pickCardNameText(el, text);
          // Collect role text from card headings, labels, and paragraphs, excluding committee lists.
          const cardClone = $(el).clone();
          cardClone.find('ul, ol').remove();
          const cardRoleText = words(cardClone.text().replaceAll('\uE000', ' '));
          if (
            STAFF_OR_COMMITTEE_SKIP.test(stripCommitteeRoleNoise(text)) &&
            !/\b(?:county\s+board\s+member|board\s+member|county\s+commissioner|commissioner)\b/iu.test(
              text,
            )
          ) {
            activeDistrict = null;
          }
          const isIroquoisCard = $(el).hasClass('contact-single');
          const isHamiltonCard = $(el).is('[id$="-panel-members"] .rounded-lg');
          const added = pushCandidate(
            cardState,
            candidateText,
            text,
            activeDistrict,
            pendingRole,
            inBoardMembersSection || isIroquoisCard || isHamiltonCard,
            cardRoleText !== '' ? cardRoleText : candidateText,
          );
          if (added) {
            pendingRole = null;
            boardMemberHintPending = false;
          }
          return;
        }

        if (isHeading) {
          // Tazewell pattern: <h6>Brett Grimm</h6> followed immediately by <p>County Board Chairman</p> or <p>District 2 Representative</p>.
          const nextP = $(el).next('p');
          const nextPNode = nextP.get(0);
          const nextPText =
            nextPNode !== undefined ? words(nextP.text().replaceAll('\uE000', ' ')) : '';
          if (
            nextPNode !== undefined &&
            !visitedNodes.has(nextPNode) &&
            nextPText !== '' &&
            nextPText.length <= 120 &&
            (seatOf(nextPText) !== null ||
              extractRole(nextPText).role !== null ||
              extractTermEnd(nextPText) !== null ||
              /\b(?:representative|board\s+member|commissioner)\b/iu.test(nextPText))
          ) {
            markTreeVisited(nextPNode);
            const added = pushCandidate(
              cardState,
              text,
              `${text} ${nextPText}`,
              activeDistrict,
              pendingRole,
              inBoardMembersSection,
              nextPText,
            );
            if (added) pendingRole = null;
            return;
          }

          // Single-member container (e.g. Grundy / Bootstrap div): read the whole card before emitting.
          const parent = $(el).parent();
          const parentNode = parent.get(0);
          const parentTag = parentNode?.tagName.toLowerCase() ?? '';
          const parentText = parentNode ? words(parent.text().replaceAll('\uE000', ' ')) : '';
          if (
            parentNode !== undefined &&
            (parentTag === 'div' || parentTag === 'section' || parentTag === 'li') &&
            parentText.length > text.length &&
            parentText.length <= 600 &&
            parent.find('h2, h3, h4, h5, h6').length === 1
          ) {
            markTreeVisited(parentNode);
            if (
              STAFF_OR_COMMITTEE_SKIP.test(stripCommitteeRoleNoise(parentText)) &&
              !/\b(?:county\s+board\s+member|board\s+member|county\s+commissioner|commissioner)\b/iu.test(
                parentText,
              )
            ) {
              activeDistrict = null;
            }
            // Extract board role only from text excluding committee bullet lists (Grundy!).
            const nonCommitteeRoleText = words(
              parent
                .children()
                .not('ul, ol')
                .map((__, n) => words($(n).text().replaceAll('\uE000', ' ')))
                .get()
                .join(' ') +
                ' ' +
                parent
                  .find('li')
                  .filter((__, li) =>
                    /\bcounty\s+board\s+(?:vice[-\s]?)?chair/iu.test($(li).text()),
                  )
                  .text(),
            );
            const added = pushCandidate(
              cardState,
              text,
              parentText,
              activeDistrict,
              pendingRole,
              inBoardMembersSection,
              nonCommitteeRoleText,
            );
            if (added) pendingRole = null;
            return;
          }
        }

        // <p> with <br>-delimited multiple members (Sangamon, Saline, Wayne, Massac).
        if (tag === 'p' && rawWithBr.includes('\uE000')) {
          const lineCount = rawWithBr
            .split('\uE000')
            .map((l) => words(l))
            .filter(Boolean).length;
          if (
            lineCount >= 2 &&
            (inBoardMembersSection ||
              /\b(?:District\s+\d+|Chairman|Vice\s+Chairman)\b/iu.test(text))
          ) {
            if (processBrLines(rawWithBr, activeDistrict, pendingRole, inBoardMembersSection)) {
              markTreeVisited(el);
              pendingRole = null;
              return;
            }
          }
        }

        // Warren pattern: <li>Name</li> followed by <li>County Board Member District 1 ... Term expires 2028</li>.
        if (tag === 'li' && text.length <= 60) {
          const nextLi = $(el).next('li');
          const nextLiNode = nextLi.get(0);
          const nextLiText = nextLiNode ? words(nextLi.text().replaceAll('\uE000', ' ')) : '';
          if (
            nextLiNode !== undefined &&
            !visitedNodes.has(nextLiNode) &&
            /\b(?:county\s+board\s+member|board\s+member|district\s+\d+)\b/iu.test(nextLiText)
          ) {
            markTreeVisited(nextLiNode);
            const added = pushCandidate(
              cardState,
              text,
              `${text} ${nextLiText}`,
              activeDistrict,
              pendingRole,
              inBoardMembersSection,
              text,
            );
            if (added) pendingRole = null;
            return;
          }
        }

        if (isHeading || tag === 'p' || tag === 'li') {
          if (text.length > 700) return;
          // Skip navigation/footer bare <li> items unless they sit directly inside a district or board list
          // with clear member cues (avoids Winnebago's footer menu items leaking into District 20).
          if (
            tag === 'li' &&
            !inBoardMembersSection &&
            extractParty(text) === null &&
            extractTermEnd(text) === null &&
            !/\b(?:board\s+member|commissioner|district\s+\d+)\b/iu.test(text)
          ) {
            return;
          }
          // Pick the first <strong>/<b> that is a person name (Macon: <strong>Chairman</strong> <strong>Kevin Greenfield</strong>).
          let targetText = text;
          const strongs = $(el).find('strong, b').toArray();
          for (const st of strongs) {
            const stText = words($(st).text().replaceAll('\uE000', ' '));
            if (stText === '' || stText.length > 70) continue;
            if (VACANT_TEXT.test(stText)) {
              targetText = stText;
              break;
            }
            const c = cleanCandidateName(stText);
            if (c !== '' && !NON_PERSON_UI_TOKEN.test(c) && cleanHolder(c) !== null) {
              targetText = stText;
              break;
            }
          }
          const cleanedTarget = cleanCandidateName(targetText);
          if (cleanedTarget !== '' && cleanedTarget.length <= 80 && targetText.length <= 240) {
            const added = pushCandidate(
              cardState,
              targetText,
              text,
              activeDistrict,
              pendingRole,
              inBoardMembersSection,
              text,
            );
            if (added) pendingRole = null;
          }
        }
      });
    }
  }

  // Pick the better strategy between table parsing and card/block parsing.
  const cardMembersOnly = cardState.candidates.filter((c) => !c.isSeparateChair);
  const tableValid =
    tableMembersOnly.length >= minRequiredMembers(target.expectedSeats) &&
    tableMembersOnly.length <= target.expectedSeats;
  const cardValid =
    cardMembersOnly.length >= minRequiredMembers(target.expectedSeats) &&
    cardMembersOnly.length <= target.expectedSeats;

  const chosen =
    tableValid && !cardValid
      ? tableState
      : cardValid && !tableValid
        ? cardState
        : cardMembersOnly.length > tableMembersOnly.length
          ? cardState
          : tableState;

  const sawAnyTermEnd = chosen.sawAnyTermEnd || tableState.sawAnyTermEnd || cardState.sawAnyTermEnd;
  const sawActiveTermEnd =
    chosen.sawActiveTermEnd || tableState.sawActiveTermEnd || cardState.sawActiveTermEnd;

  // If the page printed explicit term dates and EVERY single one expired before handover, hold it.
  if (chosen.candidates.length === 0 && sawAnyTermEnd && !sawActiveTermEnd) {
    return { status: 'stale_page', rows: [], parsedCount: 0, expectedSeats: target.expectedSeats };
  }
  if (chosen.candidates.length === 0) {
    return { status: 'empty', rows: [], parsedCount: 0, expectedSeats: target.expectedSeats };
  }

  // Separate countywide-elected Chair from district board members on counties with separateChair.
  const boardMembers = chosen.candidates.filter((c) => !c.isSeparateChair);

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

/**
 * Indexes certified November 3, 2026 Illinois county-board winners by county name from stage 7
 * results and stage 4 expanded offices.
 */
export function ilNov2026CountyBoardWinners(
  results: readonly Pick<
    BResult,
    'office_key' | 'election_date' | 'kind' | 'certified' | 'candidates'
  >[],
  offices: readonly Pick<BOffice, 'slug' | 'jurisdiction_key' | 'office_type_id' | 'title'>[],
  targets: readonly IlCountyBoardTarget[] = IL_COUNTY_BOARD_TARGETS,
): Map<string, NovemberBoardWinner[]> {
  const countyByJurisdiction = new Map(targets.map((t) => [t.censusKey, t.county]));
  const officeBySlug = new Map<string, { readonly county: string; readonly seat: string | null }>();
  for (const office of offices) {
    if (office.office_type_id !== 'county-commission') continue;
    const county = countyByJurisdiction.get(office.jurisdiction_key);
    if (county === undefined) continue;
    const seat =
      extractSeatLabel(office.title) ?? extractSeatLabel(office.slug.replaceAll('-', ' '));
    officeBySlug.set(office.slug, { county, seat });
  }

  const byCounty = new Map<string, NovemberBoardWinner[]>();
  const seen = new Set<string>();
  for (const result of results) {
    if (
      !result.certified ||
      result.election_date !== IL_NOV_2026_ELECTION_DATE ||
      (result.kind !== 'general' && result.kind !== 'special') ||
      result.candidates === null
    ) {
      continue;
    }
    const meta = officeBySlug.get(result.office_key);
    if (meta === undefined) continue;
    for (const candidate of result.candidates) {
      if (!candidate.winner) continue;
      const name = words(candidate.name);
      if (name === '') continue;
      const dedupeKey = `${meta.county}|${meta.seat ?? ''}|${name.toLowerCase()}`;
      if (seen.has(dedupeKey)) continue;
      seen.add(dedupeKey);
      const list = byCounty.get(meta.county) ?? [];
      list.push({ name, seat: meta.seat });
      byCounty.set(meta.county, list);
    }
  }
  return byCounty;
}

/** Loads certified November 2026 Illinois county-board winners from stage outputs when available. */
export async function loadIlCountyBoardNov2026Winners(
  ctx: Partial<Pick<RunContext, 'bucket' | 'log'>>,
  targets: readonly IlCountyBoardTarget[] = IL_COUNTY_BOARD_TARGETS,
): Promise<Map<string, NovemberBoardWinner[]>> {
  if (ctx.bucket === undefined || ctx.log === undefined) return new Map();
  const readyCtx = ctx as RunContext;
  const [results, offices] = await Promise.all([
    loadStageRows(readyCtx, 's07-results', 'IL', 'results', BResultSchema).catch(() => null),
    loadStageRows(readyCtx, 's04-expand', 'IL', 'offices', BOfficeSchema).catch(() => null),
  ]);
  if (results === null || offices === null) return new Map();
  return ilNov2026CountyBoardWinners(results, offices, targets);
}

function holderMatchesWinner(
  rowHolder: NonNullable<DirectoryRow['holder']>,
  winnerName: string,
): boolean {
  const parsedWinner = parseName(words(winnerName), 'first_last');
  if (parsedWinner.last === null) return false;
  const parsedRow =
    rowHolder.first !== null && rowHolder.last !== null
      ? { first: rowHolder.first, middle: rowHolder.middle, last: rowHolder.last }
      : parseName(words(rowHolder.full), 'first_last');
  if (parsedRow.last === null) return false;
  if (parsedWinner.first !== null && parsedRow.first !== null) {
    if (namesShareKey(parsedRow, parsedWinner)) return true;
    if (parsedRow.last.toLowerCase() !== parsedWinner.last.toLowerCase()) return false;
    const rowFirst = parsedRow.first.replaceAll('.', '').toLowerCase();
    const winFirst = parsedWinner.first.replaceAll('.', '').toLowerCase();
    // Match explicit nickname (e.g. James "Jim" Carter vs Jim Carter).
    const rowNick = rowHolder.nickname?.replaceAll('.', '').toLowerCase() ?? null;
    if (rowNick !== null && rowNick === winFirst) return true;
    // Allow first-initial match only when one side is an initial (e.g. "J." vs "Jane").
    if ((rowFirst.length === 1 || winFirst.length === 1) && rowFirst[0] === winFirst[0]) {
      return true;
    }
    return false;
  }
  return parsedRow.last.toLowerCase() === parsedWinner.last.toLowerCase();
}

/**
 * Cross-checks parsed county board rows against certified November 2026 winners for the county.
 * Never treats an empty winners list as verified. If any November 2026 winner is missing from the
 * parsed county board roster, the page is treated as stale/lagging and held so defeated incumbents
 * are never published as sitting.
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

  const pageHolders: NonNullable<DirectoryRow['holder']>[] = [];
  const pageBySeat = new Map<string, NonNullable<DirectoryRow['holder']>[]>();
  for (const row of rows) {
    if (row.holder === null) continue;
    pageHolders.push(row.holder);
    if (row.seat !== null) {
      const seatKey = row.seat.toLowerCase();
      const list = pageBySeat.get(seatKey) ?? [];
      list.push(row.holder);
      pageBySeat.set(seatKey, list);
    }
  }

  const missing: string[] = [];
  let matched = 0;
  for (const winner of winners) {
    const parsed = parseName(words(winner.name), 'first_last');
    if (parsed.last === null) continue;
    const seatKey = winner.seat ? winner.seat.toLowerCase() : null;
    const seatList = seatKey !== null ? pageBySeat.get(seatKey) : undefined;
    const pool = seatList !== undefined ? seatList : pageHolders;
    const found = pool.some((holder) => holderMatchesWinner(holder, winner.name));
    if (found) {
      matched += 1;
    } else {
      missing.push(winner.seat ?? `winner#${String(missing.length + 1)}`);
    }
  }

  if (missing.length > 0 || matched === 0) {
    return { verified: false, matchedWinners: matched, missingWinners: missing, rows: [] };
  }

  // Only release rows whose district is verified by a certified winner (or, for seatless
  // at-large boards, rows matching a winner or carrying an explicit post-2026 term end).
  const verifiedSeats = new Set(
    winners
      .map((winner) => winner.seat?.toLowerCase() ?? null)
      .filter((seat): seat is string => seat !== null && seat !== ''),
  );
  const keptRows = rows.filter((row) => {
    const holder = row.holder;
    if (row.seat !== null) {
      if (verifiedSeats.size > 0) {
        return verifiedSeats.has(row.seat.toLowerCase());
      }
      return holder !== null && winners.some((winner) => holderMatchesWinner(holder, winner.name));
    }
    if (holder !== null && winners.some((winner) => holderMatchesWinner(holder, winner.name))) {
      return true;
    }
    return row.termEnd !== null && row.termEnd.slice(0, 4) > IL_NOV_2026_ELECTION_DATE.slice(0, 4);
  });

  return { verified: true, matchedWinners: matched, missingWinners: [], rows: keptRows };
}

/** Streams and parses verified Illinois county board member pages via `ctx.fetcher`. */
export async function readIlCountyBoards(
  ctx: RunContext,
  options?: {
    readonly targets?: readonly IlCountyBoardTarget[] | undefined;
    readonly winnersByCounty?: ReadonlyMap<string, readonly NovemberBoardWinner[]> | undefined;
  },
): Promise<DirectoryRead> {
  const targets = options?.targets ?? IL_COUNTY_BOARD_TARGETS;
  const winnersByCounty =
    options?.winnersByCounty !== undefined
      ? options.winnersByCounty
      : await loadIlCountyBoardNov2026Winners(ctx, targets);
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
    const winners = winnersByCounty.get(target.county) ?? [];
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
        winners.length === 0
          ? `${target.county} County: unverified (no certified November 2026 winners)`
          : `${target.county} County: held after winner cross-check (${String(check.missingWinners.length)} missing)`,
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
