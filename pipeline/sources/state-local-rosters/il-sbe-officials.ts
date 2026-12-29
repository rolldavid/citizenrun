// Illinois State Board of Elections (ISBE) official PDF roster reader.
// Streams public ISBE publications strictly in memory (`transientStream: true`):
// 1. Party Officials (`partyofficials.pdf`): county party officers and precinct, ward, and
//    township committeepersons across all 102 counties (10 ILCS 5/7-9).
// 2. County Officers (`coofficers.pdf`): elected county officers across all 102 counties,
//    applying edition-date guards for offices that turned over in December 2026.
// 3. Judicial Officers (`judicialofficers.pdf`): joined with the certified ISBE General Election
//    Official Canvass (`<year>GEOfficialVote.pdf` from `DownloadVoteTotals.aspx`) so retained
//    judges advance to their new term, election winners replace departing judges, newly converted
//    associate judgeships are seated, open seats remain empty, and no judge with an ended term is
//    emitted. Held automatically (zero judicial rows) whenever a pre-turnover book lacks its
//    matching certified canvass.
// Home addresses, courthouse street addresses, phone numbers, and emails are discarded at parse.
import { MONDAY, nthWeekdayOfMonth } from '@citizenrun/rules';
import { load } from 'cheerio';
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import { IL_DOWNLOAD_TOTALS_URL, buildIlYearPostBody, parseIlYears } from '../state-results/il.ts';
import { parseJudgeName } from './judicial-helpers-batch2.ts';
import {
  byteOrder,
  groupPdfLines,
  parseRosterPerson,
  streamPdfPages,
  titleCasePlace,
} from './pdf-roster-helpers.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  failureOf,
  fetchBody,
  isTermEndBeyondReaderFloor,
  readFailure,
  words,
} from './types.ts';
import type {
  DirectoryRead,
  DirectoryRow,
  DirectorySource,
  FetchFailure,
  HolderName,
} from './types.ts';
import type { PdfItem } from './va.ts';

export const SOURCE_IDS = ['il-sbe-officials'] as const;

export const IL_SBE_PARTY_PDF_URL =
  'https://www.elections.il.gov/Downloads/ElectionOperations/PDF/partyofficials.pdf';
export const IL_SBE_COUNTY_PDF_URL =
  'https://www.elections.il.gov/Downloads/ElectionOperations/PDF/coofficers.pdf';
export const IL_SBE_JUDICIAL_PDF_URL =
  'https://www.elections.il.gov/Downloads/ElectionOperations/PDF/judicialofficers.pdf';
export const IL_SBE_VOTE_TOTALS_URL = IL_DOWNLOAD_TOTALS_URL;

export const IL_SBE_OFFICIALS: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'IL',
  name: 'Illinois State Board of Elections — Party, County, and Judicial Officers Books',
  publisher: 'Illinois State Board of Elections',
  url: IL_SBE_PARTY_PDF_URL,
  hosts: ['www.elections.il.gov', 'elections.il.gov'],
  form: 'pdf',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://www.elections.il.gov/abouttheboard/privacy.aspx',
    sentence:
      'Public records of the Illinois State Board of Elections; Privacy Notice places no restriction on reading official officer rosters.',
    readOn: '2026-12-24',
  },
  fields: [
    'officeTitle',
    'bodyName',
    'seat',
    'holder',
    'role',
    'party',
    'termStart',
    'termEnd',
    'selection',
    'asOf',
  ],
  notes:
    'Streams official ISBE Party Officials, County Officers, Judicial Officers, and certified General Election Official Canvass PDFs in memory without persisting raw files containing home addresses or phones. Joins the judicial book with the certified canvass so retained judges, vacancy winners, and converted seats are current and no ended terms are published.',
};

const MAX_PDF_BYTES = 12_000_000;
const IsoDateSchema = z.iso.date();

const MONTHS: Readonly<Record<string, string>> = {
  january: '01',
  february: '02',
  march: '03',
  april: '04',
  may: '05',
  june: '06',
  july: '07',
  august: '08',
  september: '09',
  october: '10',
  november: '11',
  december: '12',
};

function parseWrittenDate(text: string): string | null {
  const named =
    /\b(January|February|March|April|May|June|July|August|September|October|November|December)\s+(\d{1,2}),\s*(20\d\d)\b/iu.exec(
      text,
    );
  if (named?.[1] && named[2] && named[3]) {
    const month = MONTHS[named[1].toLowerCase()];
    if (month !== undefined) {
      const iso = `${named[3]}-${month}-${named[2].padStart(2, '0')}`;
      return IsoDateSchema.safeParse(iso).success ? iso : null;
    }
  }
  const slash = /\b(\d{1,2})\/(\d{1,2})\/(20\d\d)\b/u.exec(text);
  if (slash?.[1] && slash[2] && slash[3]) {
    const iso = `${slash[3]}-${slash[1].padStart(2, '0')}-${slash[2].padStart(2, '0')}`;
    return IsoDateSchema.safeParse(iso).success ? iso : null;
  }
  return null;
}

function pageLinesText(page: readonly PdfItem[]): string[] {
  return groupPdfLines(page, 2.5)
    .map((line) => words(line.map((item) => item.str).join(' ')))
    .filter((line) => line !== '');
}

function isContactOrAddressLine(line: string): boolean {
  return (
    /@/u.test(line) ||
    /\b\d{3}[-.)\s]+\d{3}[-\s]+\d{4}\b/u.test(line) ||
    /^\d{1,6}\s+[A-Z0-9]/u.test(line) ||
    /^P\.?\s*O\.?\s*Box\b/iu.test(line) ||
    /,\s*IL\s+\d{5}\b/iu.test(line) ||
    /^(?:Phone|Fax|Email|Website|https?:|www\.)/iu.test(line)
  );
}

function normalizeParty(raw: string): 'Democratic' | 'Republican' | null {
  if (/^(?:D|DEM|DEMOCRAT(?:IC)?)$/iu.test(raw.trim())) return 'Democratic';
  if (/^(?:R|REP|REPUBLICAN)$/iu.test(raw.trim())) return 'Republican';
  return null;
}

const VACANCY_RE = /^(?:vacant|no\s+information|none|unfilled|open)$/iu;

export type IlBookParseResult = {
  readonly rows: readonly DirectoryRow[];
  readonly asOf: string | null;
  readonly vacant: number;
  readonly unread: readonly string[];
};

const COUNTY_HEADING_RE = /^([A-Z][A-Za-z.' -]{1,28})\s+County$/iu;
const PARTY_SEAT_LINE_RE =
  /^(.+?)\s+(Precinct|Ward|Township)\s*:\s*([A-Za-z0-9][A-Za-z0-9 .#'/-]{0,60})$/iu;
const PARTY_OFFICER_LINE_RE =
  /^(County\s+Chair(?:man|person)?|Chair(?:man|person)?|Vice[\s-]+Chair(?:man|person)?|Secretary|Treasurer)\s*[:–—-]\s*(.+)$/iu;
const PARTY_OFFICER_TITLE_ONLY_RE =
  /^(?:(?:1st|2nd|3rd|First|Second|Third)\s+)?(County\s+Chair(?:man|person)?|Chair(?:man|person)?|Vice[\s-]+Chair(?:man|person)?|Secretary|Treasurer)$/iu;
const TOWN_STATE_ZIP_OR_COMMA_RE = /^(?:,|.+,\s*(?:IL|Il|Illinois)\s*\d{0,5}(?:-\d{4})?)$/iu;

function canonicalPartyOfficerTitle(rawTitle: string): string {
  const cleaned = words(rawTitle);
  if (/^(?:county\s+)?chair(?:man|woman|person)?$/iu.test(cleaned)) {
    return 'County Party Chair';
  }
  return titleCasePlace(cleaned);
}

/**
 * Parses pages from ISBE `partyofficials.pdf` into county party officers and precinct/ward/township
 * committeepersons across all 102 Illinois counties, dropping all contact and home address lines.
 * Supports both inline (`Title: Name`) and multi-line (`Title` / town-or-comma line / `Name`)
 * county party officer blocks, reads standalone or two-line footer dates, and refuses any
 * multi-county book that produces only a single party.
 */
export function parseIlSbePartyPages(
  pages: readonly (readonly PdfItem[])[],
  source: {
    readonly sourceUrl: string;
    readonly readOn: string;
    readonly requireBothParties?: boolean;
  },
): IlBookParseResult {
  if (!IsoDateSchema.safeParse(source.readOn).success || pages.length === 0) {
    return { rows: [], asOf: null, vacant: 0, unread: [] };
  }

  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const seen = new Set<string>();
  const countiesSeen = new Set<string>();
  const partiesEmitted = new Set<'Democratic' | 'Republican'>();
  let asOf: string | null = null;
  let county: string | null = null;
  let party: 'Democratic' | 'Republican' | null = null;
  let currentRole: string | null = null;
  let vacant = 0;

  for (const page of pages) {
    const lines = pageLinesText(page);
    let pendingOfficerTitle: string | null = null;
    let pendingOfficerSkip = 0;

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i] ?? '';
      if (asOf === null) {
        const directDate = parseWrittenDate(line);
        if (directDate !== null) {
          asOf = directDate;
        } else if (i + 1 < lines.length) {
          const joinedDate = parseWrittenDate(`${line} ${lines[i + 1] ?? ''}`);
          if (joinedDate !== null) asOf = joinedDate;
        }
      }

      if (/^Page\s+\d+/iu.test(line) || /^Illinois\s+State\s+Board\s+of\s+Elections/iu.test(line)) {
        continue;
      }

      const countyMatch = COUNTY_HEADING_RE.exec(line);
      if (
        countyMatch?.[1] &&
        !/\b(?:Democrat(?:ic)?|Republican|Party|Committee)\b/iu.test(countyMatch[1])
      ) {
        county = `${titleCasePlace(countyMatch[1])} County`;
        countiesSeen.add(county);
        currentRole = null;
        pendingOfficerTitle = null;
        pendingOfficerSkip = 0;
        continue;
      }

      if (
        /^Democrat(?:ic)?(?:\s+(?:Party|Central\s+Committee|County\s+Central\s+Committee))?$/iu.test(
          line,
        )
      ) {
        party = 'Democratic';
        currentRole = null;
        pendingOfficerTitle = null;
        pendingOfficerSkip = 0;
        continue;
      }
      if (
        /^Republican(?:\s+(?:Party|Central\s+Committee|County\s+Central\s+Committee))?$/iu.test(
          line,
        )
      ) {
        party = 'Republican';
        currentRole = null;
        pendingOfficerTitle = null;
        pendingOfficerSkip = 0;
        continue;
      }

      if (
        /^(?:Precinct|Ward|Township)\s+Committeepersons?$/iu.test(line) ||
        /^County\s+Central\s+Committee\s+Officers?$/iu.test(line)
      ) {
        currentRole = titleCasePlace(line.replace(/s$/iu, ''));
        pendingOfficerTitle = null;
        pendingOfficerSkip = 0;
        continue;
      }

      if (county === null || party === null) continue;
      const partyUnit = `${county} ${party} Party`;

      // Multi-line county party officer block: skip exactly one town/IL/ZIP or lone-comma line
      // after the title, then parse the officer name on the following line.
      if (pendingOfficerTitle !== null) {
        if (pendingOfficerSkip > 0) {
          pendingOfficerSkip -= 1;
          if (TOWN_STATE_ZIP_OR_COMMA_RE.test(line) || isContactOrAddressLine(line)) {
            continue;
          }
          // If the expected spacer line was skipped or absent, still consume this one slot safely.
          continue;
        }
        const officeTitle = pendingOfficerTitle;
        pendingOfficerTitle = null;
        if (!isContactOrAddressLine(line)) {
          const rawHolder = words(line.replace(/\s+Precinct\s*:.*$/iu, ''));
          if (VACANCY_RE.test(rawHolder)) {
            vacant += 1;
            continue;
          }
          const holder = parseRosterPerson(rawHolder);
          if (holder !== null) {
            const dedupeKey = `${partyUnit}|${officeTitle}|${holder.full.toLowerCase()}`;
            if (!seen.has(dedupeKey)) {
              seen.add(dedupeKey);
              partiesEmitted.add(party);
              rows.push(
                directoryRow({
                  directory: IL_SBE_OFFICIALS.key,
                  unit: { state: 'IL', name: partyUnit, kind: null, county },
                  officeTitle,
                  bodyName: `${party} County Central Committee`,
                  holder,
                  role: officeTitle,
                  party,
                  selection: 'elected',
                  sourceUrl: source.sourceUrl,
                  quote: `${partyUnit} | ${officeTitle} | ${holder.full}`,
                  readOn: source.readOn,
                  asOf,
                }),
              );
            }
            continue;
          }
          unread.push(`${partyUnit} | ${officeTitle} | ${rawHolder}`);
          continue;
        }
      }

      if (isContactOrAddressLine(line)) continue;

      if (PARTY_OFFICER_TITLE_ONLY_RE.test(line)) {
        pendingOfficerTitle = canonicalPartyOfficerTitle(line);
        pendingOfficerSkip = 1;
        continue;
      }

      const seatMatch = PARTY_SEAT_LINE_RE.exec(line);
      if (seatMatch?.[1] && seatMatch[2] && seatMatch[3]) {
        const rawHolder = words(seatMatch[1]);
        const unitType = titleCasePlace(seatMatch[2]);
        const rawLabel = words(seatMatch[3]);
        if (VACANCY_RE.test(rawHolder)) {
          vacant += 1;
          continue;
        }
        const holder = parseRosterPerson(rawHolder);
        if (holder === null) {
          unread.push(`${partyUnit} | ${unitType}: ${rawLabel} | ${rawHolder}`);
          continue;
        }

        const seat =
          unitType === 'Township'
            ? `${titleCasePlace(rawLabel.replace(/\s+Township$/iu, ''))} Township`
            : `${unitType} ${rawLabel}`;
        const officeTitle =
          unitType === 'Precinct'
            ? `Precinct Committeeperson, ${seat}`
            : unitType === 'Ward'
              ? `Ward Committeeperson, ${seat}`
              : `Township Committeeperson, ${seat}`;

        const dedupeKey = `${partyUnit}|${officeTitle}|${holder.full.toLowerCase()}`;
        if (seen.has(dedupeKey)) continue;
        seen.add(dedupeKey);
        partiesEmitted.add(party);

        rows.push(
          directoryRow({
            directory: IL_SBE_OFFICIALS.key,
            unit: { state: 'IL', name: partyUnit, kind: null, county },
            officeTitle,
            bodyName: `${party} County Central Committee`,
            seat,
            holder,
            role: currentRole,
            party,
            selection: 'elected',
            sourceUrl: source.sourceUrl,
            quote: `${partyUnit} | ${officeTitle} | ${holder.full}`,
            readOn: source.readOn,
            asOf,
          }),
        );
        continue;
      }

      const officerMatch = PARTY_OFFICER_LINE_RE.exec(line);
      if (officerMatch?.[1] && officerMatch[2]) {
        const rawTitle = words(officerMatch[1]);
        const rawHolder = words(officerMatch[2].replace(/\s+Precinct\s*:.*$/iu, ''));
        if (VACANCY_RE.test(rawHolder)) {
          vacant += 1;
          continue;
        }
        const holder = parseRosterPerson(rawHolder);
        if (holder === null) continue;
        const officeTitle = canonicalPartyOfficerTitle(rawTitle);
        const dedupeKey = `${partyUnit}|${officeTitle}|${holder.full.toLowerCase()}`;
        if (seen.has(dedupeKey)) continue;
        seen.add(dedupeKey);
        partiesEmitted.add(party);

        rows.push(
          directoryRow({
            directory: IL_SBE_OFFICIALS.key,
            unit: { state: 'IL', name: partyUnit, kind: null, county },
            officeTitle,
            bodyName: `${party} County Central Committee`,
            holder,
            role: officeTitle,
            party,
            selection: 'elected',
            sourceUrl: source.sourceUrl,
            quote: `${partyUnit} | ${officeTitle} | ${holder.full}`,
            readOn: source.readOn,
            asOf,
          }),
        );
      }
    }
  }

  // Refuse any multi-county (or explicitly guarded) party book that emits only one party,
  // preventing a heading-format change from silently mislabeling thousands of party members.
  const mustHaveBoth = source.requireBothParties === true || countiesSeen.size >= 2;
  if (mustHaveBoth && rows.length > 0 && partiesEmitted.size < 2) {
    return {
      rows: [],
      asOf,
      vacant,
      unread: [
        ...unread,
        `single_party_book_refused: only ${[...partiesEmitted].join(',')} found across ${String(countiesSeen.size)} counties`,
      ],
    };
  }

  return { rows, asOf, vacant, unread };
}

type CountyOfficeDef = {
  readonly canonical: string;
  readonly pattern: RegExp;
  readonly expiredInDec2026: boolean;
};

const IL_COUNTY_OFFICES: readonly CountyOfficeDef[] = [
  {
    canonical: 'County Clerk and Recorder',
    pattern: /^County\s+Clerk\s*(?:&|and)\s*Recorder\b/iu,
    expiredInDec2026: true,
  },
  { canonical: 'County Clerk', pattern: /^County\s+Clerk\b/iu, expiredInDec2026: true },
  {
    canonical: 'Circuit Clerk',
    pattern: /^(?:Circuit\s+Clerk|Clerk\s+of\s+the\s+Circuit\s+Court)\b/iu,
    expiredInDec2026: false,
  },
  {
    canonical: 'County Treasurer',
    pattern: /^(?:County\s+)?Treasurer\b/iu,
    expiredInDec2026: true,
  },
  { canonical: 'Sheriff', pattern: /^(?:County\s+)?Sheriff\b/iu, expiredInDec2026: true },
  {
    canonical: "State's Attorney",
    pattern: /^State['’]?s\s+Attorney\b/iu,
    expiredInDec2026: false,
  },
  { canonical: 'Coroner', pattern: /^(?:County\s+)?Coroner\b/iu, expiredInDec2026: false },
  { canonical: 'County Auditor', pattern: /^(?:County\s+)?Auditor\b/iu, expiredInDec2026: false },
  {
    canonical: 'Recorder of Deeds',
    pattern: /^(?:County\s+)?Recorder(?:\s+of\s+Deeds)?\b/iu,
    expiredInDec2026: false,
  },
  { canonical: 'County Assessor', pattern: /^(?:County\s+)?Assessor\b/iu, expiredInDec2026: true },
  {
    canonical: 'Regional Superintendent of Schools',
    pattern: /^Regional\s+Superintendent(?:\s+of\s+Schools)?\b/iu,
    expiredInDec2026: true,
  },
];

/**
 * Parses pages from ISBE `coofficers.pdf` into county officer rows. Enforces the December 2026
 * turnover guard: offices expiring in December 2026 are emitted only when `readOn < '2026-12-01'`
 * or when the PDF edition date (`asOf`) is on or after `2026-12-01`.
 */
export function parseIlSbeCountyPages(
  pages: readonly (readonly PdfItem[])[],
  source: { readonly sourceUrl: string; readonly readOn: string },
): IlBookParseResult {
  if (!IsoDateSchema.safeParse(source.readOn).success || pages.length === 0) {
    return { rows: [], asOf: null, vacant: 0, unread: [] };
  }

  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const seen = new Set<string>();
  let asOf: string | null = null;
  let county: string | null = null;
  let vacant = 0;

  // First scan for publication / edition date so turnover filtering is consistent from page 1.
  for (const page of pages.slice(0, 3)) {
    for (const line of pageLinesText(page)) {
      const parsedDate = parseWrittenDate(line);
      if (parsedDate !== null) {
        asOf = parsedDate;
        break;
      }
    }
    if (asOf !== null) break;
  }

  const dec2026TurnedOver = source.readOn >= '2026-12-01' && (asOf === null || asOf < '2026-12-01');

  for (const page of pages) {
    for (const line of pageLinesText(page)) {
      if (isContactOrAddressLine(line)) continue;
      const countyMatch = COUNTY_HEADING_RE.exec(line);
      if (
        countyMatch?.[1] &&
        !/\b(?:Clerk|Treasurer|Auditor|Assessor|Coroner|Recorder|Sheriff)\b/iu.test(countyMatch[1])
      ) {
        county = `${titleCasePlace(countyMatch[1])} County`;
        continue;
      }
      if (county === null) continue;

      const officeDef = IL_COUNTY_OFFICES.find((def) => def.pattern.test(line));
      if (officeDef === undefined) continue;
      if (officeDef.expiredInDec2026 && dec2026TurnedOver) continue;

      const rest = words(line.replace(officeDef.pattern, '').replace(/^[:–—\s-]+/u, ''));
      if (rest === '') continue;

      const partyMatch = /\(([DR]|DEM|REP|Democratic|Republican)\)\s*$/iu.exec(rest);
      const party = partyMatch?.[1] ? normalizeParty(partyMatch[1]) : null;
      const rawName = words(rest.replace(/\s*\([A-Za-z]+\)\s*$/u, ''));

      if (VACANCY_RE.test(rawName)) {
        vacant += 1;
        continue;
      }
      const holder = parseRosterPerson(rawName);
      if (holder === null) {
        unread.push(`${county} ${officeDef.canonical} | ${rawName}`);
        continue;
      }

      const dedupeKey = `${county}|${officeDef.canonical}|${holder.full.toLowerCase()}`;
      if (seen.has(dedupeKey)) continue;
      seen.add(dedupeKey);

      rows.push(
        directoryRow({
          directory: IL_SBE_OFFICIALS.key,
          unit: { state: 'IL', name: county, kind: 'county', county: null },
          officeTitle: officeDef.canonical,
          holder,
          party,
          selection: 'elected',
          sourceUrl: source.sourceUrl,
          quote: `${county} | ${officeDef.canonical} | ${holder.full}`,
          readOn: source.readOn,
          asOf,
        }),
      );
    }
  }

  return { rows, asOf, vacant, unread };
}

const IL_ALLOWED_CANVASS_HOSTS: ReadonlySet<string> = new Set([
  'www.elections.il.gov',
  'elections.il.gov',
]);

const ORDINAL_TO_NUM: Readonly<Record<string, number>> = {
  first: 1,
  '1st': 1,
  '1': 1,
  second: 2,
  '2nd': 2,
  '2': 2,
  third: 3,
  '3rd': 3,
  '3': 3,
  fourth: 4,
  '4th': 4,
  '4': 4,
  fifth: 5,
  '5th': 5,
  '5': 5,
  sixth: 6,
  '6th': 6,
  '6': 6,
  seventh: 7,
  '7th': 7,
  '7': 7,
  eighth: 8,
  '8th': 8,
  '8': 8,
  ninth: 9,
  '9th': 9,
  '9': 9,
  tenth: 10,
  '10th': 10,
  '10': 10,
  eleventh: 11,
  '11th': 11,
  '11': 11,
  twelfth: 12,
  '12th': 12,
  '12': 12,
  thirteenth: 13,
  '13th': 13,
  '13': 13,
  fourteenth: 14,
  '14th': 14,
  '14': 14,
  fifteenth: 15,
  '15th': 15,
  '15': 15,
  sixteenth: 16,
  '16th': 16,
  '16': 16,
  seventeenth: 17,
  '17th': 17,
  '17': 17,
  eighteenth: 18,
  '18th': 18,
  '18': 18,
  nineteenth: 19,
  '19th': 19,
  '19': 19,
  twentieth: 20,
  '20th': 20,
  '20': 20,
  'twenty-first': 21,
  'twenty first': 21,
  '21st': 21,
  '21': 21,
  'twenty-second': 22,
  'twenty second': 22,
  '22nd': 22,
  '22': 22,
  'twenty-third': 23,
  'twenty third': 23,
  '23rd': 23,
  '23': 23,
  'twenty-fourth': 24,
  'twenty fourth': 24,
  '24th': 24,
  '24': 24,
};

const NUM_TO_ORDINAL_TITLE: Readonly<Record<number, string>> = {
  1: 'First',
  2: 'Second',
  3: 'Third',
  4: 'Fourth',
  5: 'Fifth',
  6: 'Sixth',
  7: 'Seventh',
  8: 'Eighth',
  9: 'Ninth',
  10: 'Tenth',
  11: 'Eleventh',
  12: 'Twelfth',
  13: 'Thirteenth',
  14: 'Fourteenth',
  15: 'Fifteenth',
  16: 'Sixteenth',
  17: 'Seventeenth',
  18: 'Eighteenth',
  19: 'Nineteenth',
  20: 'Twentieth',
  21: 'Twenty-first',
  22: 'Twenty-second',
  23: 'Twenty-third',
  24: 'Twenty-fourth',
};

const IL_24TH_BARE_COUNTIES: ReadonlySet<string> = new Set([
  'MONROE',
  'PERRY',
  'RANDOLPH',
  'WASHINGTON',
]);

const IL_COUNTY_CANONICAL: Readonly<Record<string, string>> = {
  jodaviess: 'Jo Daviess County',
  'jo daviess': 'Jo Daviess County',
  dewitt: 'DeWitt County',
  'de witt': 'DeWitt County',
  dekalb: 'DeKalb County',
  'de kalb': 'DeKalb County',
  dupage: 'DuPage County',
  'du page': 'DuPage County',
  lasalle: 'LaSalle County',
  'la salle': 'LaSalle County',
  mcdonough: 'McDonough County',
  mchenry: 'McHenry County',
  mclean: 'McLean County',
  'st clair': 'St. Clair County',
};

const JUDICIAL_DISTRICT_RE = /^([A-Z0-9]+(?:[\s-]+[A-Z0-9]+)*)\s+JUDICIAL\s+DISTRICT$/iu;
const JUDICIAL_CIRCUIT_RE = /^([A-Z0-9]+(?:[\s-]+[A-Z0-9]+)*)\s+JUDICIAL\s+CIRCUIT\b/iu;
const COOK_CIRCUIT_RE = /^(?:CIRCUIT\s+COURT\s+OF\s+)?COOK\s+COUNTY(?:\s+JUDICIAL\s+CIRCUIT)?$/iu;
const APPELLATE_DIST_RE =
  /^([A-Z0-9]+(?:[\s-]+[A-Z0-9]+)*(?:ST|ND|RD|TH)?)\s+APPELLATE\s+DISTRICT\b/iu;
const SUPREME_COURT_RE = /^(?:THE\s+)?SUPREME\s+COURT\b/iu;
const APPELLATE_COURT_RE = /^(?:THE\s+)?APPELLATE\s+COURT\b/iu;
const CIRCUIT_COURT_RE = /^(?:THE\s+)?CIRCUIT\s+COURT\b/iu;
const SUBCIRCUIT_RE = /^([A-Z0-9]+(?:[\s-]+[A-Z0-9]+)*)\s+SUBCIRCUIT$/iu;
const RESIDENT_COUNTY_RE =
  /^(?:Resident\s+Judge\s*[-–—:]\s*)?([A-Z][A-Za-z.' -]{1,28})\s+COUN(?:TY|RY)$/iu;
const TERM_ENDS_RE = /Term\s+Ends\s*:?\s*(20\d\d)\b/iu;
const STANDALONE_TERM_ENDS_RE = /^Term\s+Ends\s*:?\s*(20\d\d)$/iu;
const REPLACED_BY_RE =
  /^\(?Replaced\s+by\s+([^;(,)]+?)(?:\s*\(([DR])\))?\)?(?=\s+Term\s+Ends\b|\s*[;,.]|$)/iu;
const INLINE_REPLACED_BY_RE =
  /\bReplaced\s+by\s+([^;(,)]+?)(?:\s*\(([DR])\))?(?=\s+Term\s+Ends\b|\s*[;,.]|$)/iu;
const DEPARTURE_NOTE_RE =
  /\b(?:retired|deceased|resigned|appointed\s+to|elected\s+(?:[\w\s]+\s+)?(?:appellate|supreme)|elevated\s+to|recalled|removed|not\s+retained|term\s+expired)\b/iu;
const LAST_FIRST_JUDGE_RE = /^([A-Za-z][^,]+),\s+(?:(II|III|IV|V|Jr\.?|Sr\.?),?\s+)?([A-Z][^,]*)$/u;

/**
 * Illinois judicial terms commence and expire on the first Monday in December of the even
 * election year (Ill. Const. art. VI, § 12(d)).
 */
export function ilJudicialTermBoundary(year: number): string {
  return nthWeekdayOfMonth(year, 12, MONDAY, 1);
}

/**
 * Returns the most recent even general-election year whose judicial term boundary
 * (first Monday in December) is on or before `readOn`.
 */
export function latestIlJudicialTurnoverYear(readOn: string): number {
  const year = Number.parseInt(readOn.slice(0, 4), 10);
  let candidate = year % 2 === 0 ? year : year - 1;
  if (ilJudicialTermBoundary(candidate) > readOn) {
    candidate -= 2;
  }
  return candidate;
}

function parseJudicialOrdinal(raw: string): number | null {
  const normalized = raw
    .toLowerCase()
    .replace(/\s*-\s*/gu, '-')
    .replace(/\s+/gu, ' ')
    .trim();
  return ORDINAL_TO_NUM[normalized] ?? null;
}

function canonicalIlCounty(raw: string): string {
  const stripped = words(raw)
    .replace(/\s+coun(?:ty|ry)$/iu, '')
    .trim();
  const key = stripped.toLowerCase().replace(/\./gu, '').replace(/\s+/gu, ' ');
  const mapped = IL_COUNTY_CANONICAL[key];
  if (mapped !== undefined) return mapped;
  return `${titleCasePlace(stripped)} County`;
}

function flipLastFirstJudgeName(raw: string): string {
  const trimmed = words(raw)
    .replace(/\s+\./gu, '.')
    .replace(/\.\s*,/gu, ',');
  if (/Term|COUNTY|CIRCUIT/iu.test(trimmed)) return trimmed;
  const match = LAST_FIRST_JUDGE_RE.exec(trimmed);
  if (!match?.[1] || !match[3]) return trimmed;
  if (/^(?:II|III|IV|V|VI|Jr\.?|Sr\.?)$/iu.test(match[3].trim())) return trimmed;
  return words(match[2] ? `${match[3]} ${match[1]}, ${match[2]}` : `${match[3]} ${match[1]}`);
}

function parseIlJudgeName(raw: string): HolderName | null {
  const normalized = words(raw)
    .replace(/\s+\./gu, '.')
    .replace(/\.\s*,/gu, ',')
    .replace(/[“”"][^“”"]+[“”"]/gu, ' ')
    .replace(/\bde([A-Z])/gu, 'de $1');
  const direct = parseJudgeName(normalized);
  if (direct !== null) return direct;
  const spaced = words(normalized.replace(/\b([A-Z])\.([A-Z])\./gu, '$1. $2.'));
  return parseJudgeName(spaced);
}

function judgeNameTokens(name: string): string[] {
  return name
    .replace(/[“”"][^“”"]+[“”"]/gu, ' ')
    .replace(/\([^)]+\)/gu, ' ')
    .replace(/[’']/gu, '')
    .replace(/\b(?:jr|sr|ii|iii|iv|v)\b\.?/giu, '')
    .replace(/[-.,]/gu, ' ')
    .toLowerCase()
    .split(/\s+/u)
    .filter((tok) => tok !== '');
}

function judgeNamesMatch(bookName: string, canvassName: string): boolean {
  const b = judgeNameTokens(bookName);
  const c = judgeNameTokens(canvassName);
  if (b.length === 0 || c.length === 0) return false;
  if (b.join(' ') === c.join(' ')) return true;

  const bLast = b[b.length - 1] ?? '';
  const cLast = c[c.length - 1] ?? '';
  const bLast2 = b.slice(-2).join(' ');
  const cLast2 = c.slice(-2).join(' ');
  const bPrev = b[b.length - 2] ?? '';
  const cPrev = c[c.length - 2] ?? '';
  const sameLast =
    bLast === cLast ||
    bLast2 === cLast2 ||
    (cPrev !== '' && bLast === cPrev) ||
    (bPrev !== '' && cLast === bPrev);
  if (!sameLast) return false;

  const bFirst = b[0] ?? '';
  const cFirst = c[0] ?? '';
  if (bFirst === cFirst) return true;
  if (bFirst.length === 1 && cFirst.startsWith(bFirst)) return true;
  if (cFirst.length === 1 && bFirst.startsWith(cFirst)) return true;

  const bGiven = b.slice(0, -1);
  const cGiven = c.slice(0, -1);
  if (bGiven.some((tok) => tok.length > 1 && cGiven.includes(tok))) return true;

  // Common nickname/shortening pairs within the same surname and circuit (e.g. Tad/Talmadge, Chris/Christ, Marie/Maire).
  if (
    bFirst.length >= 2 &&
    cFirst.length >= 2 &&
    bFirst[0] === cFirst[0] &&
    (bFirst.slice(0, 2) === cFirst.slice(0, 2) ||
      (bFirst.length <= 4 && cFirst.includes(bFirst.slice(0, 2))) ||
      (cFirst.length <= 4 && bFirst.includes(cFirst.slice(0, 2))))
  ) {
    return true;
  }

  return false;
}

function firstAndMiddleInitialMatch(bookName: string, canvassName: string): boolean {
  const b = judgeNameTokens(bookName);
  const c = judgeNameTokens(canvassName);
  if (b.length < 3 || c.length < 3) return false;
  const bFirst = b[0] ?? '';
  const cFirst = c[0] ?? '';
  const bMid = b[1] ?? '';
  const cMid = c[1] ?? '';
  return bFirst.length >= 3 && bFirst === cFirst && bMid[0] !== undefined && bMid[0] === cMid[0];
}

export type IlJudicialScope =
  | { readonly court: 'supreme'; readonly district: number }
  | { readonly court: 'appellate'; readonly district: number }
  | { readonly court: 'circuit'; readonly circuit: number | 'cook' };

export type IlJudicialArea =
  | { readonly kind: 'at_large' }
  | { readonly kind: 'inside_chicago' }
  | { readonly kind: 'county'; readonly county: string }
  | { readonly kind: 'subcircuit'; readonly subcircuit: number };

export type IlCanvassContestOutcome =
  | {
      readonly kind: 'vacancy';
      readonly scope: IlJudicialScope;
      readonly area: IlJudicialArea;
      readonly vacancyOf: string;
      readonly winnerName: string;
      readonly winnerParty: 'Democratic' | 'Republican' | null;
    }
  | {
      readonly kind: 'converted';
      readonly scope: IlJudicialScope;
      readonly area: IlJudicialArea;
      readonly convertedFrom: string;
      readonly winnerName: string;
      readonly winnerParty: 'Democratic' | 'Republican' | null;
    }
  | {
      readonly kind: 'retention';
      readonly scope: IlJudicialScope;
      readonly retainName: string;
      readonly retained: boolean;
      readonly yesPercent?: number | null;
    };

export type IlCanvassParseResult = {
  readonly electionYear: number | null;
  readonly electionDate: string | null;
  readonly contests: readonly IlCanvassContestOutcome[];
  readonly unread: readonly string[];
};

export type IlJudicialJoinCounts = {
  readonly totalBookSeats: number;
  readonly continuing: number;
  readonly retained: number;
  readonly replacedByWinner: number;
  readonly convertedNewSeats: number;
  readonly openEmpty: number;
};

export type IlJudicialBookParseResult = IlBookParseResult & {
  readonly held: boolean;
  readonly joinCounts: IlJudicialJoinCounts | null;
};

function scopeKey(scope: IlJudicialScope): string {
  return scope.court === 'circuit'
    ? `circuit:${String(scope.circuit)}`
    : `${scope.court}:${String(scope.district)}`;
}

function areaKey(area: IlJudicialArea): string {
  if (area.kind === 'county') return `county:${area.county}`;
  if (area.kind === 'subcircuit') return `subcircuit:${String(area.subcircuit)}`;
  return area.kind;
}

/**
 * Extracts the official `<year>GEOfficialVote.pdf` URL from a year-selected ISBE
 * `DownloadVoteTotals.aspx` HTML response.
 */
export function parseIlOfficialVotePdfLink(
  html: string,
  pageUrl: string,
  year: number,
): string | null {
  const $ = load(html);
  const expected = new RegExp(`^${String(year)}GEOfficialVote\\.pdf$`, 'iu');
  let found: string | null = null;

  $('#ContentPlaceHolder1_CanTot a[href], #ContentPlaceHolder1_CanTotCty a[href], a[href]').each(
    (_, anchor) => {
      if (found !== null) return;
      const text = words($(anchor).text());
      if (!expected.test(text)) return;
      const rawHref = ($(anchor).attr('href') ?? '').trim();
      if (rawHref === '') return;
      try {
        const resolved = new URL(rawHref, pageUrl);
        if (
          resolved.protocol === 'https:' &&
          IL_ALLOWED_CANVASS_HOSTS.has(resolved.hostname.toLowerCase())
        ) {
          found = resolved.toString();
        }
      } catch {
        // Ignore malformed links.
      }
    },
  );

  return found;
}

/** Minimum affirmative percentage required for Illinois judicial retention (Ill. Const. art. VI, § 12(d)). */
export const IL_RETENTION_THRESHOLD_PCT = 60;

const CANVASS_COURT_RE = /^JUDGE\s+OF\s+THE\s+(SUPREME|APPELLATE|CIRCUIT)\s+COURT$/iu;
const CANVASS_VACANCY_RE =
  /^\(To\s+fill\s+the\s+vacancy\s+of(?:\s+the)?\s+(?:Hon\.?\s*)?(.+?)\)?$/iu;
const CANVASS_CONVERTED_RE = /^\(Converted\s+from\s+Associate\s+Judgeship\s+of\s+(.+?)\)?$/iu;
const CANVASS_RETAIN_RE = /^RETAIN\s+(.+)$/iu;
const CANVASS_WON_RE = /^\(Won\)\s+(.+?)\s+(DEM|REP|IND|LIB|GRN|NP)\s+[\d,]+\s+[\d.]+\s*%$/iu;
const CANVASS_RTN_YES_RE = /^\(RTN\)\s+YES(?:\s+[\d,]+\s+([\d.]+)\s*%)?$/iu;
const CANVASS_PLAIN_YES_RE = /^YES\s+[\d,]+\s+([\d.]+)\s*%$/iu;
const CANVASS_NR_RE = /^\(NR\)\s+(?:YES\s+[\d,]+\s+([\d.]+)\s*%)?/iu;

/**
 * Parses judicial vacancy, retention, and converted-associate outcomes from the certified ISBE
 * General Election Official Canvass PDF (`<year>GEOfficialVote.pdf`). Deduplicates repeated
 * multi-page contest headers so every judicial contest is applied at most once and enforces the
 * three-fifths (`>= 60%`) retention threshold of Ill. Const. art. VI, § 12(d).
 */
export function parseIlSbeCanvassPages(
  pages: readonly (readonly PdfItem[])[],
): IlCanvassParseResult {
  if (pages.length === 0) {
    return { electionYear: null, electionDate: null, contests: [], unread: [] };
  }

  let electionDate: string | null = null;
  let electionYear: number | null = null;
  for (const page of pages.slice(0, 3)) {
    for (const line of pageLinesText(page)) {
      if (electionDate === null) {
        const parsed = parseWrittenDate(line);
        if (parsed !== null) {
          electionDate = parsed;
          electionYear = Number.parseInt(parsed.slice(0, 4), 10);
        }
      }
    }
    if (electionDate !== null) break;
  }

  type DraftContest = {
    court: 'supreme' | 'appellate' | 'circuit';
    scope: IlJudicialScope | null;
    area: IlJudicialArea;
    vacancyOf: string | null;
    convertedFrom: string | null;
    retainName: string | null;
    winnerName: string | null;
    winnerParty: 'Democratic' | 'Republican' | null;
    retained: boolean | null;
    yesPercent: number | null;
    sawYesNo: boolean;
  };

  const drafts: DraftContest[] = [];
  let current: DraftContest | null = null;
  const unread: string[] = [];

  for (const page of pages) {
    for (const line of pageLinesText(page)) {
      if (/^\d+$/u.test(line) || /\.{5,}/u.test(line)) continue;

      const courtMatch = CANVASS_COURT_RE.exec(line);
      if (courtMatch?.[1]) {
        if (current !== null) drafts.push(current);
        const courtLower = courtMatch[1].toLowerCase() as 'supreme' | 'appellate' | 'circuit';
        current = {
          court: courtLower,
          scope: null,
          area: { kind: 'at_large' },
          vacancyOf: null,
          convertedFrom: null,
          retainName: null,
          winnerName: null,
          winnerParty: null,
          retained: null,
          yesPercent: null,
          sawYesNo: false,
        };
        continue;
      }

      if (current === null) continue;

      const vacMatch = CANVASS_VACANCY_RE.exec(line);
      if (vacMatch?.[1]) {
        current.vacancyOf = words(vacMatch[1]);
        continue;
      }

      const convMatch = CANVASS_CONVERTED_RE.exec(line);
      if (convMatch?.[1]) {
        current.convertedFrom = words(convMatch[1]);
        continue;
      }

      const retMatch = CANVASS_RETAIN_RE.exec(line);
      if (retMatch?.[1]) {
        current.retainName = words(retMatch[1]);
        continue;
      }

      const wonMatch = CANVASS_WON_RE.exec(line);
      if (wonMatch?.[1] && wonMatch[2]) {
        current.winnerName = words(wonMatch[1]);
        current.winnerParty = normalizeParty(wonMatch[2]);
        continue;
      }

      const rtnMatch = CANVASS_RTN_YES_RE.exec(line);
      if (rtnMatch !== null) {
        const pct = rtnMatch[1] !== undefined ? Number.parseFloat(rtnMatch[1]) : null;
        const validPct = pct !== null && Number.isFinite(pct) ? pct : null;
        current.yesPercent = validPct;
        current.retained = validPct === null ? true : validPct >= IL_RETENTION_THRESHOLD_PCT;
        current.sawYesNo = true;
        continue;
      }

      const nrMatch = CANVASS_NR_RE.exec(line);
      if (nrMatch !== null) {
        const pct = nrMatch[1] !== undefined ? Number.parseFloat(nrMatch[1]) : null;
        if (pct !== null && Number.isFinite(pct)) current.yesPercent = pct;
        current.retained = false;
        current.sawYesNo = true;
        continue;
      }

      const plainYesMatch = CANVASS_PLAIN_YES_RE.exec(line);
      if (plainYesMatch?.[1]) {
        const pct = Number.parseFloat(plainYesMatch[1]);
        if (Number.isFinite(pct)) {
          current.yesPercent = pct;
          current.retained = pct >= IL_RETENTION_THRESHOLD_PCT;
        }
        current.sawYesNo = true;
        continue;
      }

      if (
        current.vacancyOf !== null ||
        current.convertedFrom !== null ||
        current.retainName !== null ||
        current.winnerName !== null ||
        current.retained !== null
      ) {
        continue;
      }

      if (COOK_CIRCUIT_RE.test(line) && current.court === 'circuit') {
        current.scope = { court: 'circuit', circuit: 'cook' };
        continue;
      }
      const distMatch = JUDICIAL_DISTRICT_RE.exec(line);
      if (distMatch?.[1] && (current.court === 'supreme' || current.court === 'appellate')) {
        const num = parseJudicialOrdinal(distMatch[1]);
        if (num !== null && num >= 1 && num <= 5) {
          current.scope = { court: current.court, district: num };
        }
        continue;
      }
      const circMatch = JUDICIAL_CIRCUIT_RE.exec(line);
      if (circMatch?.[1] && current.court === 'circuit') {
        const num = parseJudicialOrdinal(circMatch[1]);
        if (num !== null && num >= 1 && num <= 24) {
          current.scope = { court: 'circuit', circuit: num };
        }
        continue;
      }
      const subMatch = SUBCIRCUIT_RE.exec(line);
      if (subMatch?.[1] && current.court === 'circuit') {
        const num = parseJudicialOrdinal(subMatch[1]);
        if (num !== null && num >= 1 && num <= 20) {
          current.area = { kind: 'subcircuit', subcircuit: num };
        }
        continue;
      }
      const countyMatch = RESIDENT_COUNTY_RE.exec(line);
      if (countyMatch?.[1] && current.court === 'circuit') {
        current.area = { kind: 'county', county: canonicalIlCounty(countyMatch[1]) };
      }
    }
  }
  if (current !== null) drafts.push(current);

  const contests: IlCanvassContestOutcome[] = [];
  const seen = new Set<string>();

  for (const draft of drafts) {
    if (draft.scope === null) continue;

    if (draft.vacancyOf !== null && draft.winnerName !== null) {
      const dedupeKey = `vacancy|${scopeKey(draft.scope)}|${areaKey(draft.area)}|${draft.vacancyOf.toLowerCase()}`;
      if (seen.has(dedupeKey)) continue;
      seen.add(dedupeKey);
      contests.push({
        kind: 'vacancy',
        scope: draft.scope,
        area: draft.area,
        vacancyOf: draft.vacancyOf,
        winnerName: draft.winnerName,
        winnerParty: draft.winnerParty,
      });
      continue;
    }

    if (draft.convertedFrom !== null && draft.winnerName !== null) {
      const dedupeKey = `converted|${scopeKey(draft.scope)}|${areaKey(draft.area)}|${draft.convertedFrom.toLowerCase()}`;
      if (seen.has(dedupeKey)) continue;
      seen.add(dedupeKey);
      contests.push({
        kind: 'converted',
        scope: draft.scope,
        area: draft.area,
        convertedFrom: draft.convertedFrom,
        winnerName: draft.winnerName,
        winnerParty: draft.winnerParty,
      });
      continue;
    }

    if (draft.retainName !== null && (draft.retained !== null || draft.sawYesNo)) {
      const retained = draft.retained === true;
      const dedupeKey = `retention|${scopeKey(draft.scope)}|${draft.retainName.toLowerCase()}`;
      if (seen.has(dedupeKey)) continue;
      seen.add(dedupeKey);
      contests.push({
        kind: 'retention',
        scope: draft.scope,
        retainName: draft.retainName,
        retained,
        yesPercent: draft.yesPercent,
      });
      continue;
    }

    if (
      (draft.vacancyOf !== null || draft.convertedFrom !== null || draft.retainName !== null) &&
      draft.winnerName === null &&
      draft.retained === null &&
      !draft.sawYesNo
    ) {
      // Multi-page continuation header without results on the second page — safely ignored.
      continue;
    }
    if (draft.winnerName !== null || draft.retained !== null) {
      unread.push(`canvass_unclassified | ${scopeKey(draft.scope)}`);
    }
  }

  return { electionYear, electionDate, contests, unread };
}

type BookSeat = {
  readonly scope: IlJudicialScope;
  readonly area: IlJudicialArea;
  readonly rawName: string;
  readonly bookName: string;
  readonly party: 'Democratic' | 'Republican' | null;
  readonly termEndYear: number;
  readonly departure: boolean;
  replacedBy: string | null;
  replacedByParty: 'Democratic' | 'Republican' | null;
  replacedByInactive: boolean;
};

function parseJudicialBookSeats(pages: readonly (readonly PdfItem[])[]): {
  readonly asOf: string | null;
  readonly seats: readonly BookSeat[];
} {
  let asOf: string | null = null;
  for (const page of pages.slice(0, 4)) {
    for (const line of pageLinesText(page)) {
      if (/\b(?:amendment|amended|updated|as\s+of|revised)\b/iu.test(line)) {
        asOf = parseWrittenDate(line);
        if (asOf !== null) break;
      }
    }
    if (asOf !== null) break;
  }

  const seats: BookSeat[] = [];
  let section: 'supreme' | 'appellate' | 'circuit' | null = null;
  let scope: IlJudicialScope | null = null;
  let area: IlJudicialArea = { kind: 'at_large' };
  let pendingTermYear: number | null = null;
  let pendingNameLine: string | null = null;

  const pushSeat = (namePart: string, termEndYear: number): void => {
    if (scope === null) return;
    const inlineRep = INLINE_REPLACED_BY_RE.exec(namePart);
    const parens = [...namePart.matchAll(/\(([^)]+)\)/gu)].map((m) => words(m[1] ?? ''));
    const partyFromParens = parens.map((p) => normalizeParty(p)).find((p) => p !== null) ?? null;
    const departure = parens.some((p) => DEPARTURE_NOTE_RE.test(p));
    const withoutInlineRep = inlineRep ? words(namePart.slice(0, inlineRep.index)) : namePart;
    const cleaned = words(withoutInlineRep.replace(/\s*\([^)]*\)\s*/gu, ' '));
    const bookName = flipLastFirstJudgeName(cleaned);

    seats.push({
      scope,
      area,
      rawName: namePart,
      bookName,
      party: partyFromParens,
      termEndYear,
      departure,
      replacedBy: inlineRep?.[1] ? flipLastFirstJudgeName(words(inlineRep[1])) : null,
      replacedByParty: inlineRep?.[2] ? normalizeParty(inlineRep[2]) : null,
      replacedByInactive: inlineRep?.[1] ? DEPARTURE_NOTE_RE.test(inlineRep[1]) : false,
    });
  };

  for (const page of pages) {
    for (const line of pageLinesText(page)) {
      if (
        isContactOrAddressLine(line) ||
        /^\d+$/u.test(line) ||
        /^(?:ST|ND|RD|TH)$/iu.test(line) ||
        /^TABLE\s+OF\s+CONTENTS$/iu.test(line) ||
        /\.{5,}/u.test(line)
      ) {
        continue;
      }
      if (/^STATE\s+BOARD\s+OF\s+ELECTIONS$/iu.test(line)) {
        break;
      }

      if (SUPREME_COURT_RE.test(line) && !TERM_ENDS_RE.test(line)) {
        section = 'supreme';
        scope = null;
        area = { kind: 'at_large' };
        continue;
      }
      if (APPELLATE_COURT_RE.test(line) && !TERM_ENDS_RE.test(line)) {
        section = 'appellate';
        scope = null;
        area = { kind: 'at_large' };
        continue;
      }
      if (CIRCUIT_COURT_RE.test(line) && !TERM_ENDS_RE.test(line)) {
        section = 'circuit';
        scope = null;
        area = { kind: 'at_large' };
        continue;
      }

      const appDistMatch = APPELLATE_DIST_RE.exec(line);
      if (appDistMatch?.[1] && !TERM_ENDS_RE.test(line)) {
        const dist = parseJudicialOrdinal(appDistMatch[1]);
        if (dist !== null && dist >= 1 && dist <= 5) {
          section = 'appellate';
          scope = { court: 'appellate', district: dist };
          area = { kind: 'at_large' };
          continue;
        }
      }

      const judDistMatch = JUDICIAL_DISTRICT_RE.exec(line);
      if (judDistMatch?.[1] && (section === 'supreme' || section === 'appellate')) {
        const dist = parseJudicialOrdinal(judDistMatch[1]);
        if (dist !== null && dist >= 1 && dist <= 5) {
          scope = { court: section, district: dist };
          area = { kind: 'at_large' };
          continue;
        }
      }

      if (COOK_CIRCUIT_RE.test(line) && !TERM_ENDS_RE.test(line)) {
        section = 'circuit';
        scope = { court: 'circuit', circuit: 'cook' };
        area = { kind: 'at_large' };
        continue;
      }

      const circMatch = JUDICIAL_CIRCUIT_RE.exec(line);
      if (circMatch?.[1] && !TERM_ENDS_RE.test(line)) {
        const num = parseJudicialOrdinal(circMatch[1]);
        if (num !== null && num >= 1 && num <= 24) {
          section = 'circuit';
          scope = { court: 'circuit', circuit: num };
          area = { kind: 'at_large' };
          continue;
        }
      }

      if (scope === null) continue;
      if (
        /^(?:Court\s+meets\s+in\b|Seven\s+Justices\b|10\s+year\s+terms\b|Circuit\s+Judges\s+&)/iu.test(
          line,
        )
      ) {
        continue;
      }

      if (scope.court === 'circuit') {
        if (/^At\s+Large\b/iu.test(line)) {
          area = { kind: 'at_large' };
          continue;
        }
        if (/^RESIDENT\s*\(INSIDE\s+CHICAGO\)$/iu.test(line)) {
          area = { kind: 'inside_chicago' };
          continue;
        }
        const subMatch = SUBCIRCUIT_RE.exec(line);
        if (subMatch?.[1]) {
          const num = parseJudicialOrdinal(subMatch[1]);
          if (num !== null && num >= 1 && num <= 20) {
            area = { kind: 'subcircuit', subcircuit: num };
            continue;
          }
        }
        const countyMatch = RESIDENT_COUNTY_RE.exec(line);
        if (countyMatch?.[1] && !TERM_ENDS_RE.test(line)) {
          area = { kind: 'county', county: canonicalIlCounty(countyMatch[1]) };
          continue;
        }
        if (scope.circuit === 24 && IL_24TH_BARE_COUNTIES.has(line.toUpperCase())) {
          area = { kind: 'county', county: canonicalIlCounty(line) };
          continue;
        }
      }

      const repMatch = REPLACED_BY_RE.exec(line);
      if (repMatch?.[1] && seats.length > 0) {
        const prev = seats[seats.length - 1];
        if (prev !== undefined) {
          prev.replacedBy = flipLastFirstJudgeName(words(repMatch[1]));
          prev.replacedByParty = repMatch[2] ? normalizeParty(repMatch[2]) : prev.replacedByParty;
          prev.replacedByInactive = DEPARTURE_NOTE_RE.test(line);
        }
        continue;
      }

      const onlyTermMatch = STANDALONE_TERM_ENDS_RE.exec(line);
      if (onlyTermMatch?.[1]) {
        const year = Number.parseInt(onlyTermMatch[1], 10);
        if (pendingNameLine !== null) {
          pushSeat(pendingNameLine, year);
          pendingNameLine = null;
        } else {
          pendingTermYear = year;
        }
        continue;
      }

      const termMatch = TERM_ENDS_RE.exec(line);
      if (termMatch?.[1]) {
        const year = Number.parseInt(termMatch[1], 10);
        if (pendingNameLine !== null && pendingTermYear !== null) {
          pushSeat(pendingNameLine, pendingTermYear);
          pendingNameLine = null;
          pendingTermYear = null;
        }
        const beforeTerm = words(line.slice(0, termMatch.index).replace(/[-–—,:;]+$/u, ''));
        if (beforeTerm !== '') {
          pushSeat(beforeTerm, year);
        }
        continue;
      }

      if (line.includes(',')) {
        if (pendingTermYear !== null) {
          pushSeat(line, pendingTermYear);
          pendingTermYear = null;
        } else {
          pendingNameLine = line;
        }
      }
    }
  }

  return { asOf, seats };
}

function judicialOfficeMetadata(
  scope: IlJudicialScope,
  area: IlJudicialArea,
): {
  readonly officeTitle: string;
  readonly bodyName: string;
  readonly seat: string | null;
  readonly unit: DirectoryRow['unit'];
  readonly termYears: number;
} {
  if (scope.court === 'supreme') {
    const ord = NUM_TO_ORDINAL_TITLE[scope.district] ?? String(scope.district);
    return {
      officeTitle: `Illinois Supreme Court Justice, ${ord} District`,
      bodyName: 'Supreme Court of Illinois',
      seat: `${ord} District`,
      unit: { state: 'IL', name: 'Illinois', kind: null, county: null },
      termYears: 10,
    };
  }
  if (scope.court === 'appellate') {
    const ord = NUM_TO_ORDINAL_TITLE[scope.district] ?? String(scope.district);
    return {
      officeTitle: `Illinois Appellate Court Justice, ${ord} District`,
      bodyName: `${ord} Appellate District`,
      seat: `${ord} District`,
      unit: { state: 'IL', name: 'Illinois', kind: null, county: null },
      termYears: 10,
    };
  }
  if (scope.circuit === 'cook') {
    if (area.kind === 'subcircuit') {
      return {
        officeTitle: `Judge of the Circuit Court of Cook County, Subcircuit ${String(area.subcircuit)}`,
        bodyName: 'Circuit Court of Cook County',
        seat: `Subcircuit ${String(area.subcircuit)}`,
        unit: { state: 'IL', name: 'Illinois', kind: null, county: null },
        termYears: 6,
      };
    }
    if (area.kind === 'inside_chicago') {
      return {
        officeTitle: 'Judge of the Circuit Court of Cook County, Inside Chicago',
        bodyName: 'Circuit Court of Cook County',
        seat: 'Inside Chicago',
        unit: { state: 'IL', name: 'Illinois', kind: null, county: null },
        termYears: 6,
      };
    }
    return {
      officeTitle: 'Judge of the Circuit Court of Cook County',
      bodyName: 'Circuit Court of Cook County',
      seat: 'At Large',
      unit: { state: 'IL', name: 'Illinois', kind: null, county: null },
      termYears: 6,
    };
  }

  const ord = NUM_TO_ORDINAL_TITLE[scope.circuit] ?? String(scope.circuit);
  const bodyName = `${ord} Judicial Circuit`;
  if (area.kind === 'county') {
    return {
      officeTitle: `${area.county} Resident Circuit Judge, ${ord} Circuit`,
      bodyName,
      seat: area.county,
      unit: { state: 'IL', name: area.county, kind: 'county', county: null },
      termYears: 6,
    };
  }
  if (area.kind === 'subcircuit') {
    return {
      officeTitle: `Judge of the Circuit Court, ${ord} Circuit, Subcircuit ${String(area.subcircuit)}`,
      bodyName,
      seat: `Subcircuit ${String(area.subcircuit)}`,
      unit: { state: 'IL', name: 'Illinois', kind: null, county: null },
      termYears: 6,
    };
  }
  return {
    officeTitle: `Judge of the Circuit Court, ${ord} Circuit`,
    bodyName,
    seat: 'At Large',
    unit: { state: 'IL', name: 'Illinois', kind: null, county: null },
    termYears: 6,
  };
}

/**
 * Parses ISBE `judicialofficers.pdf` and joins it with the certified General Election Official
 * Canvass (`<year>GEOfficialVote.pdf`). Whenever the book predates the latest December judicial
 * turnover or contains seats whose terms ended in that cycle, the matching certified canvass is
 * mandatory; without it, the book is held and emits zero rows so expired terms are never shown.
 */
export function parseIlSbeJudicialPages(
  pages: readonly (readonly PdfItem[])[],
  source: {
    readonly sourceUrl: string;
    readonly readOn: string;
    readonly canvassPages?: readonly (readonly PdfItem[])[];
    readonly canvass?: IlCanvassParseResult;
    readonly canvassUrl?: string;
  },
): IlJudicialBookParseResult {
  if (!IsoDateSchema.safeParse(source.readOn).success || pages.length === 0) {
    return { rows: [], asOf: null, vacant: 0, unread: [], held: false, joinCounts: null };
  }

  const { asOf, seats } = parseJudicialBookSeats(pages);
  if (seats.length === 0) {
    return { rows: [], asOf, vacant: 0, unread: [], held: false, joinCounts: null };
  }

  const turnoverYear = latestIlJudicialTurnoverYear(source.readOn);
  const turnoverBoundary = ilJudicialTermBoundary(turnoverYear);
  const needsCanvass =
    asOf === null ||
    asOf < turnoverBoundary ||
    seats.some((seat) => seat.termEndYear <= turnoverYear);

  const canvass =
    source.canvass ??
    (source.canvassPages !== undefined ? parseIlSbeCanvassPages(source.canvassPages) : null);

  if (
    needsCanvass &&
    (canvass === null ||
      canvass.contests.length === 0 ||
      (canvass.electionYear !== null && canvass.electionYear !== turnoverYear))
  ) {
    return {
      rows: [],
      asOf,
      vacant: 0,
      unread: [
        `IL ISBE judicialofficers.pdf held: certified ${String(turnoverYear)} general election canvass required before releasing book`,
      ],
      held: true,
      joinCounts: null,
    };
  }

  const canvassYear = canvass?.electionYear ?? turnoverYear;
  const canvassTermStart = ilJudicialTermBoundary(canvassYear);
  const unread: string[] = [...(canvass?.unread ?? [])];

  // Track judges who won a Supreme or Appellate Court contest in this canvass so they are not
  // double-seated on their former Circuit Court seat.
  const promotedToHigherCourt = (canvass?.contests ?? [])
    .filter(
      (c): c is Extract<IlCanvassContestOutcome, { readonly kind: 'vacancy' }> =>
        c.kind === 'vacancy' && (c.scope.court === 'supreme' || c.scope.court === 'appellate'),
    )
    .map((c) => c.winnerName);

  const isPromotedOutOfCircuit = (scope: IlJudicialScope, name: string): boolean =>
    scope.court === 'circuit' &&
    promotedToHigherCourt.some((winner) => judgeNamesMatch(name, winner));

  type SeatOutcome =
    | {
        readonly kind: 'vacancy_winner';
        readonly contest: Extract<IlCanvassContestOutcome, { readonly kind: 'vacancy' }>;
      }
    | {
        readonly kind: 'retained';
        readonly contest: Extract<IlCanvassContestOutcome, { readonly kind: 'retention' }>;
      }
    | { readonly kind: 'not_retained' };

  const matchedSeats = new Map<number, SeatOutcome>();

  if (canvass !== null) {
    // Pass 1: Match each vacancy contest ("To fill the vacancy of Hon. X") at most once.
    for (const contest of canvass.contests) {
      if (contest.kind !== 'vacancy') continue;
      const targetScope = scopeKey(contest.scope);
      const candidates: number[] = [];
      for (let i = 0; i < seats.length; i += 1) {
        if (matchedSeats.has(i)) continue;
        const seat = seats[i];
        if (seat === undefined || scopeKey(seat.scope) !== targetScope) continue;
        if (
          judgeNamesMatch(seat.bookName, contest.vacancyOf) ||
          (seat.replacedBy !== null && judgeNamesMatch(seat.replacedBy, contest.vacancyOf))
        ) {
          candidates.push(i);
        }
      }
      if (candidates.length === 1 && candidates[0] !== undefined) {
        matchedSeats.set(candidates[0], { kind: 'vacancy_winner', contest });
      } else {
        unread.push(
          `unmatched_vacancy_contest | ${targetScope} | ${contest.vacancyOf} -> ${contest.winnerName}`,
        );
      }
    }

    // Pass 2a: Match each retention contest ("RETAIN X") at most once by name within court + scope.
    const unmatchedRetentions: Extract<IlCanvassContestOutcome, { readonly kind: 'retention' }>[] =
      [];
    for (const contest of canvass.contests) {
      if (contest.kind !== 'retention') continue;
      const targetScope = scopeKey(contest.scope);
      const expiringMatches: number[] = [];
      const anyMatches: number[] = [];
      for (let i = 0; i < seats.length; i += 1) {
        if (matchedSeats.has(i)) continue;
        const seat = seats[i];
        if (seat === undefined || scopeKey(seat.scope) !== targetScope) continue;
        if (judgeNamesMatch(seat.bookName, contest.retainName)) {
          anyMatches.push(i);
          if (seat.termEndYear === canvassYear) expiringMatches.push(i);
        }
      }
      const chosen = expiringMatches.length === 1 ? expiringMatches : anyMatches;
      if (chosen.length === 1 && chosen[0] !== undefined) {
        matchedSeats.set(
          chosen[0],
          contest.retained ? { kind: 'retained', contest } : { kind: 'not_retained' },
        );
      } else {
        unmatchedRetentions.push(contest);
      }
    }

    // Pass 2b: Conservative surname-change match for retention ballots when a unique unmatched
    // expiring seat in the exact same circuit matches both first name and middle initial.
    for (const contest of unmatchedRetentions) {
      const targetScope = scopeKey(contest.scope);
      const candidates: number[] = [];
      for (let i = 0; i < seats.length; i += 1) {
        if (matchedSeats.has(i)) continue;
        const seat = seats[i];
        if (
          seat === undefined ||
          scopeKey(seat.scope) !== targetScope ||
          seat.termEndYear !== canvassYear ||
          seat.departure
        ) {
          continue;
        }
        if (firstAndMiddleInitialMatch(seat.bookName, contest.retainName)) {
          candidates.push(i);
        }
      }
      if (candidates.length === 1 && candidates[0] !== undefined) {
        matchedSeats.set(
          candidates[0],
          contest.retained ? { kind: 'retained', contest } : { kind: 'not_retained' },
        );
      } else {
        unread.push(`unmatched_retention_contest | ${targetScope} | ${contest.retainName}`);
      }
    }
  }

  const rows: DirectoryRow[] = [];
  const seen = new Set<string>();
  let vacant = 0;
  let continuingCount = 0;
  let retainedCount = 0;
  let replacedByWinnerCount = 0;
  let convertedNewSeatsCount = 0;

  const emitRow = (params: {
    readonly scope: IlJudicialScope;
    readonly area: IlJudicialArea;
    readonly rawHolder: string;
    readonly party: 'Democratic' | 'Republican' | null;
    readonly termStart: string | null;
    readonly termEnd: string;
    readonly selection: 'elected' | 'appointed';
    readonly rowSourceUrl: string;
    readonly quoteNote: string;
  }): boolean => {
    // Drop terms older than the one-year reader floor; stage 9 handles recently ended terms.
    if (isTermEndBeyondReaderFloor(params.termEnd, source.readOn)) {
      vacant += 1;
      return false;
    }
    if (VACANCY_RE.test(params.rawHolder)) {
      vacant += 1;
      return false;
    }
    const holder = parseIlJudgeName(params.rawHolder);
    if (holder === null) {
      unread.push(`${scopeKey(params.scope)} | ${params.rawHolder}`);
      return false;
    }

    const meta = judicialOfficeMetadata(params.scope, params.area);
    const dedupeKey = `${meta.unit.name}|${meta.officeTitle}|${holder.full.toLowerCase()}`;
    if (seen.has(dedupeKey)) return false;
    seen.add(dedupeKey);

    rows.push(
      directoryRow({
        directory: IL_SBE_OFFICIALS.key,
        unit: meta.unit,
        officeTitle: meta.officeTitle,
        bodyName: meta.bodyName,
        seat: meta.seat,
        holder,
        party: params.party,
        termStart: params.termStart,
        termEnd: params.termEnd,
        termYears: meta.termYears,
        selection: params.selection,
        sourceUrl: params.rowSourceUrl,
        quote: `${meta.officeTitle} | ${holder.full} (${params.quoteNote})`,
        readOn: source.readOn,
        asOf:
          params.termStart !== null &&
          params.termStart <= source.readOn &&
          (asOf === null || params.termStart > asOf)
            ? params.termStart
            : asOf,
      }),
    );
    return true;
  };

  // Emit outcomes for every seat in the judicial book.
  for (let i = 0; i < seats.length; i += 1) {
    const seat = seats[i];
    if (seat === undefined) continue;
    const outcome = matchedSeats.get(i);
    const termYears = seat.scope.court === 'circuit' ? 6 : 10;

    if (outcome?.kind === 'vacancy_winner') {
      // Take the area from the certified canvass whenever the book and canvass differ.
      const effectiveArea = outcome.contest.area;
      const newTermEnd = ilJudicialTermBoundary(canvassYear + termYears);
      if (
        emitRow({
          scope: seat.scope,
          area: effectiveArea,
          rawHolder: outcome.contest.winnerName,
          party: outcome.contest.winnerParty,
          termStart: canvassTermStart,
          termEnd: newTermEnd,
          selection: 'elected',
          rowSourceUrl: source.canvassUrl ?? source.sourceUrl,
          quoteNote: `Elected ${String(canvassYear)}; Term Ends ${newTermEnd}`,
        })
      ) {
        replacedByWinnerCount += 1;
      }
      continue;
    }

    if (outcome?.kind === 'retained') {
      if (
        isPromotedOutOfCircuit(seat.scope, seat.bookName) ||
        isPromotedOutOfCircuit(seat.scope, outcome.contest.retainName)
      ) {
        vacant += 1;
        continue;
      }
      const newTermEnd = ilJudicialTermBoundary(canvassYear + termYears);
      // Use the canvass ballot name when the judge changed surname, otherwise keep the clean book name.
      const holderNameRaw = judgeNamesMatch(seat.bookName, outcome.contest.retainName)
        ? seat.bookName
        : outcome.contest.retainName;
      if (
        emitRow({
          scope: seat.scope,
          area: seat.area,
          rawHolder: holderNameRaw,
          party: seat.party,
          termStart: canvassTermStart,
          termEnd: newTermEnd,
          selection: 'elected',
          rowSourceUrl: source.canvassUrl ?? source.sourceUrl,
          quoteNote: `Retained ${String(canvassYear)}; Term Ends ${newTermEnd}`,
        })
      ) {
        retainedCount += 1;
      }
      continue;
    }

    if (outcome?.kind === 'not_retained') {
      vacant += 1;
      continue;
    }

    // Unmatched seat: if its term ended in or before the latest turnover year, leave it empty.
    if (seat.termEndYear <= turnoverYear) {
      vacant += 1;
      continue;
    }

    const continuingTermEnd = ilJudicialTermBoundary(seat.termEndYear);
    if (seat.departure) {
      if (seat.replacedBy !== null && !seat.replacedByInactive) {
        if (
          emitRow({
            scope: seat.scope,
            area: seat.area,
            rawHolder: seat.replacedBy,
            party: seat.replacedByParty ?? seat.party,
            termStart: null,
            termEnd: continuingTermEnd,
            selection: 'appointed',
            rowSourceUrl: source.sourceUrl,
            quoteNote: `Appointed replacement; Term Ends ${continuingTermEnd}`,
          })
        ) {
          continuingCount += 1;
        }
      } else {
        vacant += 1;
      }
      continue;
    }

    if (isPromotedOutOfCircuit(seat.scope, seat.bookName)) {
      vacant += 1;
      continue;
    }

    if (
      emitRow({
        scope: seat.scope,
        area: seat.area,
        rawHolder: seat.bookName,
        party: seat.party,
        termStart: null,
        termEnd: continuingTermEnd,
        selection: 'elected',
        rowSourceUrl: source.sourceUrl,
        quoteNote: `Term Ends ${continuingTermEnd}`,
      })
    ) {
      continuingCount += 1;
    }
  }

  // Pass 3: Emit newly created judgeships converted from associate judgeships in the canvass.
  if (canvass !== null) {
    for (const contest of canvass.contests) {
      if (contest.kind !== 'converted') continue;
      const termYears = contest.scope.court === 'circuit' ? 6 : 10;
      const newTermEnd = ilJudicialTermBoundary(canvassYear + termYears);
      if (
        emitRow({
          scope: contest.scope,
          area: contest.area,
          rawHolder: contest.winnerName,
          party: contest.winnerParty,
          termStart: canvassTermStart,
          termEnd: newTermEnd,
          selection: 'elected',
          rowSourceUrl: source.canvassUrl ?? source.sourceUrl,
          quoteNote: `Converted Associate Seat ${String(canvassYear)}; Term Ends ${newTermEnd}`,
        })
      ) {
        convertedNewSeatsCount += 1;
      }
    }
  }

  return {
    rows,
    asOf,
    vacant,
    unread,
    held: false,
    joinCounts: {
      totalBookSeats: seats.length,
      continuing: continuingCount,
      retained: retainedCount,
      replacedByWinner: replacedByWinnerCount,
      convertedNewSeats: convertedNewSeatsCount,
      openEmpty: vacant,
    },
  };
}

export type IlSbeBookKind = 'party' | 'county' | 'judicial';

const BOOK_URLS: Readonly<Record<IlSbeBookKind, string>> = {
  party: IL_SBE_PARTY_PDF_URL,
  county: IL_SBE_COUNTY_PDF_URL,
  judicial: IL_SBE_JUDICIAL_PDF_URL,
};

type PdfPagesFetchResult =
  | {
      readonly kind: 'ok';
      readonly finalUrl: string;
      readonly pages: readonly (readonly PdfItem[])[];
    }
  | {
      readonly kind: 'error';
      readonly failure: FetchFailure;
    };

async function fetchIlCanvassPdfPages(ctx: RunContext, year: number): Promise<PdfPagesFetchResult> {
  const landing = await fetchBody(ctx, IL_SBE_VOTE_TOTALS_URL, {
    class: 'adapter',
    maxBytes: 1_500_000,
    state: 'IL',
  });
  if (landing.kind !== 'ok') {
    return { kind: 'error', failure: landing };
  }
  const landingHtml = new TextDecoder('utf-8').decode(landing.bytes);
  if (!parseIlYears(landingHtml).includes(year)) {
    return { kind: 'error', failure: { kind: 'fetch_error', url: landing.finalUrl } };
  }

  const posted = await ctx.fetcher.fetch({
    url: IL_SBE_VOTE_TOTALS_URL,
    class: 'adapter',
    method: 'POST',
    body: buildIlYearPostBody(landingHtml, year),
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    state: 'IL',
  });
  if (posted.kind === 'not_modified') {
    return { kind: 'error', failure: { kind: 'fetch_error', url: IL_SBE_VOTE_TOTALS_URL } };
  }
  if (posted.kind !== 'ok') {
    return { kind: 'error', failure: failureOf(IL_SBE_VOTE_TOTALS_URL, posted) };
  }
  const postBytes = await ctx.bucket.getBytes(posted.cacheKey);
  if (postBytes === null) {
    return { kind: 'error', failure: { kind: 'fetch_error', url: posted.finalUrl } };
  }

  const pdfUrl = parseIlOfficialVotePdfLink(
    new TextDecoder('utf-8').decode(postBytes),
    posted.finalUrl,
    year,
  );
  if (pdfUrl === null) {
    return { kind: 'error', failure: { kind: 'fetch_error', url: posted.finalUrl } };
  }

  return streamPdfPages(ctx, { url: pdfUrl, state: 'IL', maxBytes: MAX_PDF_BYTES });
}

/**
 * Reads the official Illinois State Board of Elections PDF books (party, county, and judicial
 * officers joined with the certified general election canvass) strictly in memory and returns
 * merged, contact-stripped `DirectoryRow` records.
 */
export async function readIlSbeOfficials(
  ctx: RunContext,
  opts?: {
    readonly books?: readonly IlSbeBookKind[];
    readonly readPages?: (url: string) => Promise<PdfPagesFetchResult>;
    readonly readCanvassPages?: (year: number) => Promise<PdfPagesFetchResult>;
  },
): Promise<DirectoryRead> {
  const directory = IL_SBE_OFFICIALS.key;
  const books = opts?.books ?? (['party', 'county', 'judicial'] as const);

  const collected: DirectoryRow[] = [];
  const refused: string[] = [];
  const failed: string[] = [];
  const unreadLines: string[] = [];
  let documents = 0;

  for (const kind of books) {
    const url = BOOK_URLS[kind];
    const fetched = opts?.readPages
      ? await opts.readPages(url)
      : await streamPdfPages(ctx, { url, state: 'IL', maxBytes: MAX_PDF_BYTES });

    if (fetched.kind !== 'ok') {
      if (fetched.failure.kind === 'deferred') return { kind: 'deferred', directory };
      if (fetched.failure.kind === 'refused') refused.push(url);
      else failed.push(url);
      continue;
    }

    documents += 1;
    const source = { sourceUrl: fetched.finalUrl, readOn: ctx.today };

    if (kind === 'judicial') {
      const turnoverYear = latestIlJudicialTurnoverYear(ctx.today);
      const canvassFetch = opts?.readCanvassPages
        ? await opts.readCanvassPages(turnoverYear)
        : await fetchIlCanvassPdfPages(ctx, turnoverYear);

      if (canvassFetch.kind !== 'ok') {
        if (canvassFetch.failure.kind === 'deferred') return { kind: 'deferred', directory };
        const failUrl = canvassFetch.failure.url;
        if (canvassFetch.failure.kind === 'refused') refused.push(failUrl);
        else failed.push(failUrl);
        // Never release the judicial book without its certified canvass when turnover has occurred.
        const fallback = parseIlSbeJudicialPages(fetched.pages, source);
        collected.push(...fallback.rows);
        unreadLines.push(...fallback.unread);
        continue;
      }

      documents += 1;
      const parsed = parseIlSbeJudicialPages(fetched.pages, {
        ...source,
        canvassPages: canvassFetch.pages,
        canvassUrl: canvassFetch.finalUrl,
      });
      collected.push(...parsed.rows);
      unreadLines.push(...parsed.unread);
      continue;
    }

    const parsed =
      kind === 'party'
        ? parseIlSbePartyPages(fetched.pages, source)
        : parseIlSbeCountyPages(fetched.pages, source);

    collected.push(...parsed.rows);
    unreadLines.push(...parsed.unread);
  }

  if (documents === 0) {
    if (refused.length > 0 && failed.length === 0) {
      return readFailure(directory, {
        kind: 'refused',
        url: refused[0] ?? IL_SBE_OFFICIALS.url,
        status: null,
      });
    }
    return readFailure(directory, { kind: 'fetch_error', url: failed[0] ?? IL_SBE_OFFICIALS.url });
  }

  collected.sort(
    (a, b) =>
      byteOrder(a.unit.name, b.unit.name) ||
      byteOrder(a.officeTitle ?? '', b.officeTitle ?? '') ||
      byteOrder(a.holder?.full ?? '', b.holder?.full ?? ''),
  );
  const { rows, droppedContact } = cleanRows(collected);
  if (rows.length === 0) {
    return { kind: 'format', directory, url: IL_SBE_OFFICIALS.url };
  }

  return {
    kind: 'ok',
    directory,
    rows,
    counts: countsOf(rows, documents, droppedContact, unreadLines.length),
    refused,
    failed,
    unreadLines,
  };
}
