// New England supervisory union / multi-board school district pages (`ne-union-school-boards`)
// and Maine regional school directors reported on member town pages (`me-town-school-directors`).
//
// Covers the 50 New England school boards (21 NH, 11 VT, 13 MA, 5 ME; 340 verified seats) from
// open supervisory union sites (SchoolBlocks, Google Sites, ParentSquare, Edlio, WordPress,
// CampusSuite, Joomla, SharpSchool) plus Maine member town pages naming RSU/SAD directors.
//
// Guards:
// - Isolates only the heading block belonging to each board on shared multi-board union pages
//   (e.g., SAU 48, SAU 35, Union 28, SVSU).
// - Takes only the first/current board block on pages that archive earlier school years below
//   the current roster (e.g., North Country VT Derby / UHS 22B / Jr UHS 22A).
// - Drops student representatives (John Stark Regional), ex-officio mayors (Gloucester), staff,
//   vacant seats, and expired term ends (normalizing split years like `202 8` -> `2028`).
// - Strips invisible soft hyphens (`\u00ad`) inside names (Auburn MA) and drops all home
//   addresses, emails, and private phone numbers in memory (including RSU 40 ME).
import { load } from 'cheerio';
import { z } from 'zod';
import {
  DEFAULT_NAME_LEXICON,
  NAME_SUFFIXES,
  NON_PERSON_WORDS,
  PERSON_REJECT_WORDS,
  normalizeNameToken,
} from '../../crawlers/parsers/bodies/winner-key-names.ts';
import type { RunContext } from '../../lib/runner.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  fetchBody,
  holderName,
  readFailure,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

export const SOURCE_IDS = [
  'ne-union-school-boards-me',
  'ne-union-school-boards-nh',
  'ne-union-school-boards-vt',
  'ne-union-school-boards-ma',
] as const;

export type NeSchoolState = 'ME' | 'NH' | 'VT' | 'MA';

export type NeUnionSchoolBoardSpec = {
  readonly state: NeSchoolState;
  readonly board: string;
  readonly unitKey: string;
  readonly url: string;
  readonly seatsSeen: number | null;
  readonly multiBoardHeading?: RegExp;
  readonly stopHeading?: RegExp;
  /** True when the page prints prior-year boards below the current roster (take first block only). */
  readonly firstBlockOnly?: boolean;
  /** True when all names stand in one sentence with titles before names (CampusSuite SAU 24). */
  readonly sentenceList?: boolean;
};

export type MaineTownDirectorPageSpec = {
  readonly board: string;
  readonly unitKey: string;
  readonly town: string;
  readonly directorsExpected: number;
  readonly url: string;
};

/** 50 verified New England school boards on open supervisory union and district pages. */
export const NE_UNION_SCHOOL_BOARDS: readonly NeUnionSchoolBoardSpec[] = [
  // Maine (5 boards, 58 seats)
  {
    state: 'ME',
    board: 'School Administrative District 06',
    unitKey: 'census:128025',
    url: 'https://www.bonnyeagle.org/en-US/board-of-directors-d4f3944f',
    seatsSeen: 11,
  },
  {
    state: 'ME',
    board: 'School Administrative District 74',
    unitKey: 'census:105973',
    url: 'https://www.carrabec.org/board-district-information/board-of-directors',
    seatsSeen: 15,
  },
  {
    state: 'ME',
    board: 'School Administrative District 29',
    unitKey: 'census:179711',
    url: 'https://www.rsu29.org/school-board',
    seatsSeen: 13,
  },
  {
    state: 'ME',
    board: 'School Administrative District 40',
    unitKey: 'census:179728',
    url: 'https://rsu40.org/board-committees/',
    seatsSeen: 16,
  },
  {
    state: 'ME',
    board: 'Brooklin Town Schools',
    unitKey: 'census:160284',
    url: 'https://sites.google.com/su76.org/su76-org/school-boards/the-brooklin-school-board',
    seatsSeen: 5,
  },

  // New Hampshire (21 boards)
  {
    state: 'NH',
    board: 'Clarksville School District',
    unitKey: 'census:188404',
    url: 'https://www.sau7.org/en-US/pages/03364f69-fbbe-4b38-8392-35af600b5e34',
    seatsSeen: 3,
  },
  {
    state: 'NH',
    board: 'Colebrook School District',
    unitKey: 'census:181152',
    url: 'https://www.sau7.org/en-US/pages/b8f65b69-1024-4ee3-809b-5063c54eadfd',
    seatsSeen: 7,
  },
  {
    state: 'NH',
    board: 'Columbia School District',
    unitKey: 'census:181153',
    url: 'https://www.sau7.org/en-US/pages/ef82647c-123c-4fba-b02d-1194ed5aa38c',
    seatsSeen: 3,
  },
  {
    state: 'NH',
    board: 'Bow School District',
    unitKey: 'census:212824',
    url: 'https://www.sau67nh.gov/en-US/pages/b4a9d210-6232-4548-8252-6b8a59ade5d5',
    seatsSeen: 5,
  },
  {
    state: 'NH',
    board: 'Dunbarton School District',
    unitKey: 'census:117595',
    url: 'https://www.sau67nh.gov/en-US/pages/f7aa6adf-2bd0-4c1b-a390-d81232733ed9',
    seatsSeen: 5,
  },
  {
    state: 'NH',
    board: 'Goffstown School District',
    unitKey: 'census:109018',
    url: 'https://www.sau19.org/index.php/en/information-8/school-board/gsb-home?view=article&id=14:school-board-membership&catid=39',
    seatsSeen: 9,
  },
  {
    state: 'NH',
    board: 'New Boston School District',
    unitKey: 'census:203424',
    url: 'https://www.sau19.org/index.php/en/information3/school-board4/nbsb-home?view=article&id=871:nbsb-membership&catid=1062',
    seatsSeen: 5,
  },
  {
    state: 'NH',
    board: 'Weare School District',
    unitKey: 'census:181179',
    url: 'https://www.sau24.org/school-boards/weare/index',
    seatsSeen: 5,
    sentenceList: true,
  },
  {
    state: 'NH',
    board: 'John Stark Regional School District',
    unitKey: 'census:181193',
    url: 'https://www.sau24.org/school-boards/john-stark/index',
    seatsSeen: 5,
    sentenceList: true,
  },
  {
    state: 'NH',
    board: 'Epsom School District',
    unitKey: 'census:109024',
    url: 'https://sau.sau53.org/en-US/pages/10e488d9-2abc-4b3e-a427-2797457471db',
    seatsSeen: 5,
  },
  {
    state: 'NH',
    board: 'Pembroke School District',
    unitKey: 'census:181191',
    url: 'https://sau.sau53.org/en-US/pages/d60cc30a-606b-4660-bd51-5db477f8cd08',
    seatsSeen: 5,
  },
  {
    state: 'NH',
    board: 'Campton School District',
    unitKey: 'census:109009',
    url: 'https://sites.google.com/pemibaker.org/sau48/school-board/school-board-members',
    seatsSeen: 5,
    multiBoardHeading: /\bCampton\b/iu,
    stopHeading:
      /\b(?:Ellsworth|Holderness|Plymouth|Rumney|Thornton|Waterville|Wentworth|Pemi-?Baker)\b/iu,
  },
  {
    state: 'NH',
    board: 'Ellsworth School District',
    unitKey: 'census:109008',
    url: 'https://sites.google.com/pemibaker.org/sau48/school-board/school-board-members',
    seatsSeen: 3,
    multiBoardHeading: /\bEllsworth\b/iu,
    stopHeading:
      /\b(?:Campton|Holderness|Plymouth|Rumney|Thornton|Waterville|Wentworth|Pemi-?Baker)\b/iu,
  },
  {
    state: 'NH',
    board: 'Pemi-Baker Regional School District',
    unitKey: 'census:181169',
    url: 'https://sites.google.com/pemibaker.org/sau48/school-board/school-board-members',
    seatsSeen: 13,
    multiBoardHeading: /\bPemi-?Baker\b/iu,
    stopHeading:
      /\b(?:Campton|Ellsworth|Holderness|Plymouth|Rumney|Thornton|Waterville|Wentworth)\b/iu,
  },
  {
    state: 'NH',
    board: 'Profile School District',
    unitKey: 'census:186528',
    url: 'https://www.sau35.org/en-US/pages/21327ca3-3249-4af8-baac-8234b6545ba9',
    seatsSeen: 7,
    multiBoardHeading: /\bProfile\b/iu,
    stopHeading: /\b(?:Lafayette|Bethlehem|Landaff|Lisbon|Lyman|SAU\s*35)\b/iu,
  },
  {
    state: 'NH',
    board: 'Lafayette Regional School District',
    unitKey: 'census:181173',
    url: 'https://www.sau35.org/en-US/pages/21327ca3-3249-4af8-baac-8234b6545ba9',
    seatsSeen: 5,
    multiBoardHeading: /\bLafayette\b/iu,
    stopHeading: /\b(?:Profile|Bethlehem|Landaff|Lisbon|Lyman|SAU\s*35)\b/iu,
  },
  {
    state: 'NH',
    board: 'Contoocook Valley School District',
    unitKey: 'census:181184',
    url: 'https://schoolboard.conval.edu/en-US/pages/cdfe4858-8abf-40ff-ad62-91d81d287fe9',
    seatsSeen: 13,
  },
  {
    state: 'NH',
    board: 'Merrimack Valley School District',
    unitKey: 'census:188408',
    url: 'https://www.mvsdpride.org/school-board/mvsd-board-members',
    seatsSeen: 11,
  },
  {
    state: 'NH',
    board: 'South Hampton School District',
    unitKey: 'census:181205',
    url: 'https://www.sau21.nh.gov/school-boards/south-hampton/index',
    seatsSeen: 3,
  },
  {
    state: 'NH',
    board: 'Strafford School District',
    unitKey: 'census:181212',
    url: 'https://sites.google.com/strafford.k12.nh.us/straffordsau/school-board',
    seatsSeen: 5,
  },
  {
    state: 'NH',
    board: 'Shaker Regional School District',
    unitKey: 'census:130800',
    url: 'https://www.sau80.org/school_board/school_board_members',
    seatsSeen: 7,
  },

  // Vermont (11 boards)
  {
    state: 'VT',
    board: 'Missisquoi Valley School District 89',
    unitKey: 'census:248829',
    url: 'https://www.mvsdschools.org/apps/pages/index.jsp?uREC_ID=3916577&type=d&pREC_ID=2480673',
    seatsSeen: 9,
  },
  {
    state: 'VT',
    board: 'Mt. Abraham Unified School District',
    unitKey: 'census:247500',
    url: 'https://www.mausd.org/apps/pages/index.jsp?uREC_ID=1684642&type=d&pREC_ID=1969425',
    seatsSeen: 13,
  },
  {
    state: 'VT',
    board: 'Twinfield Union School District 33',
    unitKey: 'census:187846',
    url: 'https://www.twinfield.net/141357_3',
    seatsSeen: 6,
  },
  {
    state: 'VT',
    board: 'Vernon School District',
    unitKey: 'census:183328',
    url: 'https://wsesu.org/vsb-members/',
    seatsSeen: 5,
  },
  {
    state: 'VT',
    board: 'Windham Southeast Unified Union School District 96',
    unitKey: 'census:249391',
    url: 'https://wsesu.org/wsesd-members/',
    seatsSeen: 10,
  },
  {
    state: 'VT',
    board: 'Granville Hancock Unified School District',
    unitKey: 'census:217323',
    url: 'https://www.wrvsu.org/en-US/pages/2ec91ffc-bb89-4644-9398-82178a4d5a16',
    seatsSeen: 6,
  },
  {
    state: 'VT',
    board: 'White River Unified School District',
    unitKey: 'census:249461',
    url: 'https://www.wrvsu.org/en-US/pages/dd1f37df-f001-422c-b8a0-ecc0e5e8f1a2',
    seatsSeen: 6,
  },
  {
    state: 'VT',
    board: 'Derby School District',
    unitKey: 'census:118933',
    url: 'https://www.ncsuvt.org/47190_2',
    seatsSeen: 5,
    firstBlockOnly: true,
  },
  {
    state: 'VT',
    board: 'North Country Union High School District 22B',
    unitKey: 'census:183288',
    url: 'https://www.ncsuvt.org/47197_2',
    seatsSeen: 13,
    firstBlockOnly: true,
  },
  {
    state: 'VT',
    board: 'North Country Junior Uhsd 22A',
    unitKey: 'census:118938',
    url: 'https://www.ncsuvt.org/47198_2',
    seatsSeen: 9,
    firstBlockOnly: true,
  },
  {
    state: 'VT',
    board: 'Arlington School District',
    unitKey: 'census:183215',
    url: 'https://www.svsu.org/apps/pages/index.jsp?uREC_ID=1644900&type=d',
    seatsSeen: 5,
    multiBoardHeading: /\bArlington\b/iu,
    stopHeading:
      /\b(?:Mount Anthony|Southwest Vermont|North Bennington|Sandgate|Supervisory Union)\b/iu,
  },

  // Massachusetts (13 boards)
  {
    state: 'MA',
    board: 'Brimfield School District',
    unitKey: 'census:116797',
    url: 'https://www.tantasqua.org/apps/pages/index.jsp?uREC_ID=3615137&type=d&pREC_ID=2409146',
    seatsSeen: 5,
  },
  {
    state: 'MA',
    board: 'Brookfield School District',
    unitKey: 'census:160392',
    url: 'https://www.tantasqua.org/apps/pages/index.jsp?uREC_ID=3616718&type=d&pREC_ID=2409312',
    seatsSeen: 3,
  },
  {
    state: 'MA',
    board: 'Sturbridge School District',
    unitKey: 'census:120817',
    url: 'https://www.tantasqua.org/apps/pages/index.jsp?uREC_ID=3617255&type=d&pREC_ID=2409427',
    seatsSeen: 5,
  },
  {
    state: 'MA',
    board: 'Holland School District',
    unitKey: 'census:188289',
    url: 'https://www.tantasqua.org/apps/pages/index.jsp?uREC_ID=3616998&type=d&pREC_ID=2409391',
    seatsSeen: 5,
  },
  {
    state: 'MA',
    board: 'Deerfield School District',
    unitKey: 'census:106113',
    url: 'https://www.frsu38.org/deerfield-school-committee-2/',
    seatsSeen: 5,
  },
  {
    state: 'MA',
    board: 'Auburn School District',
    unitKey: 'census:106163',
    url: 'https://www.auburn.k12.ma.us/members-and-contact',
    seatsSeen: 5,
  },
  {
    state: 'MA',
    board: 'Grafton School District',
    unitKey: 'census:160393',
    url: 'https://www.graftonps.org/apps/pages/index.jsp?uREC_ID=4364489&type=d',
    seatsSeen: 5,
  },
  {
    state: 'MA',
    board: 'Gloucester School District',
    unitKey: 'census:106053',
    url: 'https://schoolcommittee.gloucesterschools.com/',
    seatsSeen: 6,
  },
  {
    state: 'MA',
    board: 'Lee School District',
    unitKey: 'census:116773',
    url: 'https://leepublicschools.net/en-US/pages/f029fb77-db7e-4cd9-973b-c8dacbb8cb51',
    seatsSeen: 7,
  },
  {
    state: 'MA',
    board: 'Erving School District',
    unitKey: 'census:116788',
    url: 'https://www.union28.org/joint_supervisory_committee',
    seatsSeen: 4,
    multiBoardHeading: /\bErving\b/iu,
    stopHeading: /\b(?:Leverett|New Salem|Shutesbury|Wendell)\b/iu,
  },
  {
    state: 'MA',
    board: 'Shutesbury School District',
    unitKey: 'census:116794',
    url: 'https://www.union28.org/joint_supervisory_committee',
    seatsSeen: 5,
    multiBoardHeading: /\bShutesbury\b/iu,
    stopHeading: /\b(?:Erving|Leverett|New Salem|Wendell)\b/iu,
  },
  {
    state: 'MA',
    board: 'New Salem-Wendell School District',
    unitKey: 'census:210408',
    url: 'https://www.union28.org/joint_supervisory_committee',
    seatsSeen: 8,
    multiBoardHeading: /\b(?:New Salem|Wendell)\b/iu,
    stopHeading: /\b(?:Erving|Leverett|Shutesbury)\b/iu,
  },
  {
    state: 'MA',
    board: 'Northborough-Southborough School District',
    unitKey: 'census:179788',
    url: 'https://www.nsboro.k12.ma.us/regional',
    seatsSeen: 10,
  },
];

/** Confirmed Maine member town pages listing regional RSU/SAD school directors. */
export const MAINE_TOWN_DIRECTOR_PAGES: readonly MaineTownDirectorPageSpec[] = [
  {
    board: 'Regional School Unit 22',
    unitKey: 'census:188285',
    town: 'Newburgh',
    directorsExpected: 2,
    url: 'https://www.townofnewburghmaine.com/team-4',
  },
  {
    board: 'Regional School Unit 39',
    unitKey: 'census:224189',
    town: 'Caribou',
    directorsExpected: 4,
    url: 'https://www.cariboumaine.org/government/boards-and-commissions/',
  },
  {
    board: 'Regional School Unit 89',
    unitKey: 'census:249527',
    town: 'Patten',
    directorsExpected: 2,
    url: 'https://www.pattenmaine.org/boards-and-committees',
  },
  {
    board: 'School Administrative District 11',
    unitKey: 'census:179722',
    town: 'Randolph',
    directorsExpected: 2,
    url: 'https://www.randolphmaine.org/index.asp?SEC=CFBB442E-737A-46F6-9F8C-E7E0B5A83E0F',
  },
  {
    board: 'School Administrative District 17',
    unitKey: 'census:201885',
    town: 'Norway',
    directorsExpected: 4,
    url: 'https://norwaymaine.com/pages/boards-committees',
  },
  {
    board: 'School Administrative District 64',
    unitKey: 'census:203239',
    town: 'Stetson',
    directorsExpected: 3,
    url: 'http://www.stetsonmaine.net/officials.html',
  },
];

function hostsForState(state: NeSchoolState): readonly string[] {
  const urls = [
    ...NE_UNION_SCHOOL_BOARDS.filter((b) => b.state === state).map((b) => b.url),
    ...(state === 'ME' ? MAINE_TOWN_DIRECTOR_PAGES.map((p) => p.url) : []),
  ];
  return [...new Set(urls.map((u) => new URL(u).hostname))].sort();
}

export function neUnionSchoolBoardsSource(state: NeSchoolState): DirectorySource {
  const lower = state.toLowerCase();
  const first = NE_UNION_SCHOOL_BOARDS.find((b) => b.state === state);
  return {
    key: `ne-union-school-boards-${lower}`,
    state,
    name: `${state} Supervisory Union & Regional School Board Pages`,
    publisher: `${state} Public School Supervisory Unions & Districts`,
    url: first?.url ?? 'https://www.sau7.org/',
    hosts: hostsForState(state),
    form: 'html',
    cadence: 'weekly',
    terms: {
      decision: 'no_terms_found',
      url: null,
      sentence: null,
      readOn: '2026-12-30',
    },
    fields: ['officeTitle', 'holder', 'role', 'termEnd', 'selection'],
    notes: `Reads official supervisory union and regional school board member pages in ${state}, isolating per-board headings, dropping prior-year blocks, student reps, ex-officio mayors, expired terms, and personal contact fields in memory.`,
  };
}

export const NE_UNION_SCHOOL_BOARDS_ME = neUnionSchoolBoardsSource('ME');
export const NE_UNION_SCHOOL_BOARDS_NH = neUnionSchoolBoardsSource('NH');
export const NE_UNION_SCHOOL_BOARDS_VT = neUnionSchoolBoardsSource('VT');
export const NE_UNION_SCHOOL_BOARDS_MA = neUnionSchoolBoardsSource('MA');

const MAX_BYTES = 2_000_000;
const IsoDateSchema = z.iso.date();

const PRIOR_YEAR_HEADING_RE =
  /\b(?:201\d[-–—/]20[12]\d|202[0-4][-–—/]202[1-5]|past\s+boards?|previous\s+boards?|former\s+members?|archived?\s+boards?)\b/iu;
const EXCLUDED_MEMBER_RE =
  /\b(?:student\s+(?:reps?|representatives?|members?)|superintendent|assistant\s+superintendent|business\s+administrator|recording\s+secretary|ex[- ]?officio|mayor\b|vacant|vacancy|open\s+seat|tbd)\b/iu;
const STREET_ADDR_RE =
  /\b\d{1,5}\s+[A-Za-z0-9 .'-]+\s+(?:St(?:reet)?|Rd|Road|Ave(?:nue)?|Ln|Lane|Dr(?:ive)?|Way|Ct|Court|Blvd|Hwy|Route|Rte|Circle|Cir|Hill|Pond|Loop)\b.*$/iu;

const EXTRA_SCHOOL_BOARD_REJECT_WORDS: ReadonlySet<string> = new Set([
  'card',
  'negotiations',
  'reference',
  'session',
]);

/**
 * Checks that a parsed school board candidate looks like a real person name rather than a website
 * navigation or policy line, without requiring strict given+surname co-occurrence.
 */
function passesNeSchoolBoardNameRule(fullName: string): boolean {
  const rawTokens = fullName
    .split(/\s+/u)
    .map((part) => normalizeNameToken(part))
    .filter((token) => token.length > 0);
  if (rawTokens.length < 2) return false;

  let end = rawTokens.length - 1;
  while (end > 0 && NAME_SUFFIXES.has(rawTokens[end] ?? '')) {
    end -= 1;
  }
  const tokens = rawTokens.slice(0, end + 1);
  if (tokens.length < 2) return false;

  let nonPersonCount = 0;
  for (const token of tokens) {
    if (PERSON_REJECT_WORDS.has(token) || EXTRA_SCHOOL_BOARD_REJECT_WORDS.has(token)) {
      return false;
    }
    if (NON_PERSON_WORDS.has(token)) {
      nonPersonCount += 1;
    }
  }
  if (nonPersonCount >= 2) return false;

  const first = tokens[0] ?? '';
  const second = tokens[1] ?? '';
  const last = tokens.at(-1) ?? '';
  return (
    DEFAULT_NAME_LEXICON.givenNames.has(first) ||
    (tokens.length >= 3 && DEFAULT_NAME_LEXICON.givenNames.has(second)) ||
    first.length <= 2 ||
    DEFAULT_NAME_LEXICON.surnames.has(last)
  );
}

/** Removes invisible soft hyphens/zero-width characters and repairs split years like `202 8`. */
export function cleanNeSchoolText(raw: string): string {
  return words(
    raw
      .replace(/[\u00ad\u200b-\u200d\ufeff]/gu, '')
      .replace(/\b(202)\s+([5-9])\b/gu, '$1$2')
      .replace(/\b(203)\s+([0-5])\b/gu, '$1$2'),
  );
}

function stripPii(line: string): string {
  return cleanNeSchoolText(
    line
      .replace(/\S+@\S+/gu, '')
      .replace(/\(?\d{3}\)?[-.\s]\d{3}[-.\s]\d{4}.*$/u, '')
      .replace(/\bP\.?\s*O\.?\s*Box\s+\d+.*$/iu, '')
      .replace(STREET_ADDR_RE, ''),
  );
}

function extractTermEndYear(line: string): string | null {
  const m = /\b(202[5-9]|203[0-5])\b/u.exec(line);
  return m?.[1] ?? null;
}

function isTermYearExpired(year: string | null, readOn: string): boolean {
  if (year === null) return false;
  const currentYear = Number(readOn.slice(0, 4));
  return Number(year) < currentYear;
}

function parseCandidateNameAndRole(raw: string): {
  readonly name: string;
  readonly role: string | null;
  readonly termEnd: string | null;
} {
  const safe = stripPii(raw);
  const termEnd = extractTermEndYear(safe);
  const roleMatch =
    /\b((?:Vice[- ]?|Co[- ]?)?Chair(?:man|person|woman)?|President|Vice[- ]?President|Secretary|Clerk|Treasurer|Member)\b/iu.exec(
      safe,
    );
  const role = roleMatch?.[1] ? words(roleMatch[1]) : null;
  const stripped = words(
    safe
      // Leading year (Tantasqua Edlio format: `2028 Ada Example`)
      .replace(/^(?:202[5-9]|203[0-5])\s*[-–—:,|]?\s*/u, '')
      // Leading role (`Chair Ada Example`, `Vice Chair: Bo Sample`)
      .replace(
        /^(?:(?:Vice[- ]?|Co[- ]?)?Chair(?:man|person|woman)?|President|Vice[- ]?President|Secretary|Clerk|Treasurer|Member)\s*[-–—,:]?\s*/iu,
        '',
      )
      // Trailing role / term / town parentheticals
      .replace(
        /[-–—,|]\s*(?:(?:Vice[- ]?|Co[- ]?)?Chair(?:man|person|woman)?|President|Vice[- ]?President|Secretary|Clerk|Treasurer|Member|Term(?:\s+Ends?)?|Expires?).*$/iu,
        '',
      )
      .replace(/\([^)]*\)/gu, '')
      .replace(/\b(?:Term(?:\s+Ends?)?|Expires?)\s*:?\s*(?:[A-Za-z]+\s+)?20\d{2}\b.*$/iu, '')
      .replace(/\b(?:202[5-9]|203[0-5])\b/gu, '')
      .replace(/[-–—,|:\s.]+$/u, ''),
  );
  return { name: stripped, role, termEnd };
}

/**
 * Parses one New England supervisory union / school board HTML page for a specific board spec,
 * handling multi-board headings, prior-year cutoffs, sentence lists, soft hyphens, split years,
 * and strict zero-PII stripping.
 */
export function parseNeUnionSchoolBoardHtml(
  html: string,
  spec: NeUnionSchoolBoardSpec,
  source: { readonly sourceUrl: string; readonly readOn: string },
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } {
  if (!IsoDateSchema.safeParse(source.readOn).success) return { rows: [], unread: [] };
  const $ = load(html);
  $('script, style, nav, footer').remove();
  $('br').replaceWith('\n');
  $('h1, h2, h3, h4, h5, p, li, tr, div').before('\n').after('\n');

  const rawLines = $.root()
    .text()
    .split(/\r?\n/u)
    .map(cleanNeSchoolText)
    .filter((l) => l !== '');

  // Slice to the board's own heading section when a shared union page holds multiple boards.
  let lines = rawLines;
  if (spec.multiBoardHeading !== undefined) {
    const startIdx = rawLines.findIndex(
      (l) => l.length <= 120 && spec.multiBoardHeading?.test(l) === true,
    );
    if (startIdx < 0) return { rows: [], unread: [] };
    const scoped: string[] = [];
    for (let i = startIdx + 1; i < rawLines.length; i += 1) {
      const line = rawLines[i] ?? '';
      if (
        spec.stopHeading !== undefined &&
        line.length <= 120 &&
        spec.stopHeading.test(line) &&
        !spec.multiBoardHeading.test(line)
      ) {
        break;
      }
      scoped.push(line);
    }
    lines = scoped;
  }

  const directory = `ne-union-school-boards-${spec.state.toLowerCase()}`;
  const officeTitle = spec.state === 'MA' ? 'School Committee Member' : 'School Board Member';
  const bodyName = spec.state === 'MA' ? 'School Committee' : 'School Board';

  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const seen = new Set<string>();

  const pushName = (chunk: string): void => {
    if (EXCLUDED_MEMBER_RE.test(chunk)) return;
    const parsed = parseCandidateNameAndRole(chunk);
    if (isTermYearExpired(parsed.termEnd, source.readOn)) return;
    const holder = holderName(parsed.name);
    if (holder === null) {
      if (parsed.name !== '' && parsed.name.split(' ').length <= 5) {
        unread.push(`${spec.board} | ${parsed.name}`);
      }
      return;
    }
    if (!passesNeSchoolBoardNameRule(holder.full)) {
      return;
    }
    const key = holder.full.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);

    rows.push(
      directoryRow({
        directory,
        unit: {
          state: spec.state,
          name: spec.board,
          kind: 'school_district',
          county: null,
        },
        officeTitle,
        bodyName,
        holder,
        role: parsed.role,
        termEnd: parsed.termEnd,
        selection: 'elected',
        sourceUrl: source.sourceUrl,
        quote: `${spec.board} | ${holder.full}${parsed.termEnd !== null ? ` | ${parsed.termEnd}` : ''}`,
        readOn: source.readOn,
      }),
    );
  };

  for (const line of lines) {
    if (spec.firstBlockOnly && rows.length > 0 && PRIOR_YEAR_HEADING_RE.test(line)) {
      break;
    }
    if (PRIOR_YEAR_HEADING_RE.test(line) && rows.length > 0) {
      break;
    }
    if (EXCLUDED_MEMBER_RE.test(line)) {
      if (spec.sentenceList) {
        // Cut sentence before student representatives (`Student representatives are ...`).
        const beforeStudent =
          line.split(/\bstudent\s+(?:reps?|representatives?|members?)/iu)[0] ?? '';
        const body = beforeStudent.includes(':')
          ? beforeStudent.split(':').slice(1).join(':')
          : beforeStudent;
        for (const piece of body.split(/,|;|\band\b/iu)) {
          const clean = words(piece);
          if (clean !== '') pushName(clean);
        }
      }
      continue;
    }

    if (spec.sentenceList && /,|;\s*/u.test(line) && /\b(?:chair|members?|board)\b/iu.test(line)) {
      const afterColon = line.includes(':') ? line.split(':').slice(1).join(':') : line;
      for (const piece of afterColon.split(/,|;|\band\b/iu)) {
        const clean = words(piece);
        if (clean !== '') pushName(clean);
      }
      continue;
    }

    pushName(line);
  }

  if (spec.seatsSeen !== null && rows.length > spec.seatsSeen) {
    return { rows: [], unread };
  }

  return { rows, unread };
}

/**
 * Parses a Maine member town page's School Board / RSU / SAD Director section into `DirectoryRow`
 * entries attributed to the regional school district (`RSU` / `SAD`).
 */
export function parseMaineTownSchoolDirectorsHtml(
  html: string,
  spec: MaineTownDirectorPageSpec,
  source: { readonly sourceUrl: string; readonly readOn: string },
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } {
  if (!IsoDateSchema.safeParse(source.readOn).success) return { rows: [], unread: [] };
  const $ = load(html);
  $('script, style, nav, footer').remove();
  $('br').replaceWith('\n');
  $('h1, h2, h3, h4, h5, p, li, tr, div').before('\n').after('\n');

  const rawLines = $.root()
    .text()
    .split(/\r?\n/u)
    .map(cleanNeSchoolText)
    .filter((l) => l !== '');

  const sectionStartRe = /\b(?:rsu|msad|sad|school\s+(?:board|committee|directors?))\b/iu;
  const stopRe =
    /\b(?:select\s?board|board\s+of\s+selectmen|planning\s+board|budget\s+committee|zoning\s+board|appeals\s+board|cemetery|library\s+trustees?|road\s+commissioner|town\s+clerk|tax\s+collector)\b/iu;

  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const seen = new Set<string>();
  let inSchoolSection = false;

  for (const line of rawLines) {
    if (sectionStartRe.test(line) && line.length <= 120) {
      inSchoolSection = true;
      // Handle inline `RSU 22 Director: Ada Example` on the same line.
      if (line.includes(':')) {
        const after = words(line.split(':').slice(1).join(':'));
        if (after !== '' && !EXCLUDED_MEMBER_RE.test(after)) {
          const parsed = parseCandidateNameAndRole(after);
          const holder = holderName(parsed.name);
          if (holder !== null && !isTermYearExpired(parsed.termEnd, source.readOn)) {
            const key = holder.full.toLowerCase();
            if (!seen.has(key)) {
              seen.add(key);
              rows.push(
                directoryRow({
                  directory: NE_UNION_SCHOOL_BOARDS_ME.key,
                  unit: { state: 'ME', name: spec.board, kind: 'school_district', county: null },
                  officeTitle: 'School Board Member',
                  bodyName: 'Board of Directors',
                  seat: spec.town,
                  holder,
                  role: parsed.role,
                  termEnd: parsed.termEnd,
                  selection: 'elected',
                  sourceUrl: source.sourceUrl,
                  quote: `${spec.board} (${spec.town}) | ${holder.full}`,
                  readOn: source.readOn,
                }),
              );
            }
          }
        }
      }
      continue;
    }
    if (inSchoolSection && stopRe.test(line) && !sectionStartRe.test(line) && line.length <= 100) {
      inSchoolSection = false;
      continue;
    }
    if (!inSchoolSection || EXCLUDED_MEMBER_RE.test(line)) continue;
    const parsed = parseCandidateNameAndRole(line);
    if (isTermYearExpired(parsed.termEnd, source.readOn)) continue;
    const holder = holderName(parsed.name);
    if (holder === null) continue;
    const key = holder.full.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);

    rows.push(
      directoryRow({
        directory: NE_UNION_SCHOOL_BOARDS_ME.key,
        unit: { state: 'ME', name: spec.board, kind: 'school_district', county: null },
        officeTitle: 'School Board Member',
        bodyName: 'Board of Directors',
        seat: spec.town,
        holder,
        role: parsed.role,
        termEnd: parsed.termEnd,
        selection: 'elected',
        sourceUrl: source.sourceUrl,
        quote: `${spec.board} (${spec.town}) | ${holder.full}`,
        readOn: source.readOn,
      }),
    );
  }

  return { rows, unread };
}

/** Reads all supervisory union school board pages (and Maine town director pages) for one NE state. */
export async function readNeUnionSchoolBoards(
  ctx: RunContext,
  state: NeSchoolState,
): Promise<DirectoryRead> {
  const directory = `ne-union-school-boards-${state.toLowerCase()}`;
  const specs = NE_UNION_SCHOOL_BOARDS.filter((b) => b.state === state);
  const pageCache = new Map<string, { readonly html: string; readonly finalUrl: string }>();
  const allRows: DirectoryRow[] = [];
  const unread: string[] = [];
  const refused: string[] = [];
  const failed: string[] = [];
  let documents = 0;

  const fetchHtml = async (
    url: string,
  ): Promise<{ readonly html: string; readonly finalUrl: string } | null> => {
    const cached = pageCache.get(url);
    if (cached !== undefined) return cached;
    const file = await fetchBody(ctx, url, { class: 'adapter', maxBytes: MAX_BYTES, state });
    if (file.kind !== 'ok') {
      const outcome = readFailure(directory, file);
      if (outcome.kind === 'refused') refused.push(url);
      else failed.push(url);
      return null;
    }
    documents += 1;
    const entry = { html: new TextDecoder('utf-8').decode(file.bytes), finalUrl: file.finalUrl };
    pageCache.set(url, entry);
    return entry;
  };

  for (const spec of specs) {
    const page = await fetchHtml(spec.url);
    if (page === null) continue;
    const parsed = parseNeUnionSchoolBoardHtml(page.html, spec, {
      sourceUrl: page.finalUrl,
      readOn: ctx.today,
    });
    allRows.push(...parsed.rows);
    unread.push(...parsed.unread);
  }

  if (state === 'ME') {
    for (const townSpec of MAINE_TOWN_DIRECTOR_PAGES) {
      const page = await fetchHtml(townSpec.url);
      if (page === null) continue;
      const parsed = parseMaineTownSchoolDirectorsHtml(page.html, townSpec, {
        sourceUrl: page.finalUrl,
        readOn: ctx.today,
      });
      allRows.push(...parsed.rows);
      unread.push(...parsed.unread);
    }
  }

  if (documents === 0) {
    if (refused.length > 0) {
      return { kind: 'refused', directory, url: specs[0]?.url ?? '', status: null };
    }
    return { kind: 'fetch_error', directory, url: specs[0]?.url ?? '' };
  }

  const clean = cleanRows(allRows);
  return {
    kind: 'ok',
    directory,
    rows: clean.rows,
    counts: countsOf(clean.rows, documents, clean.droppedContact, unread.length),
    refused,
    failed,
    unreadLines: unread,
  };
}
