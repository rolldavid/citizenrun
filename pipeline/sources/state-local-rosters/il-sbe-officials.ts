// Illinois State Board of Elections (ISBE) official PDF roster reader.
// Streams public ISBE publications strictly in memory (`transientStream: true`):
// 1. Party Officials (`partyofficials.pdf`): county party officers and precinct, ward, and
//    township committeepersons across all 102 counties (10 ILCS 5/7-9).
// 2. County Officers (`coofficers.pdf`): elected county officers across all 102 counties,
//    applying edition-date guards for offices that turned over in December 2026.
// 3. Judicial Officers (`judicialofficers.pdf`): currently held (emits zero rows) until
//    circuit headings for circuits 21-24 and Cook County and retired/deceased status tags
//    are parsed safely.
// Home addresses, courthouse street addresses, phone numbers, and emails are discarded at parse.
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import { parseJudgeName } from './judicial-helpers-batch2.ts';
import {
  byteOrder,
  groupPdfLines,
  parseRosterPerson,
  streamPdfPages,
  titleCasePlace,
} from './pdf-roster-helpers.ts';
import { cleanRows, countsOf, directoryRow, readFailure, words } from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';
import type { PdfItem } from './va.ts';

export const SOURCE_IDS = ['il-sbe-officials'] as const;

export const IL_SBE_PARTY_PDF_URL =
  'https://www.elections.il.gov/Downloads/ElectionOperations/PDF/partyofficials.pdf';
export const IL_SBE_COUNTY_PDF_URL =
  'https://www.elections.il.gov/Downloads/ElectionOperations/PDF/coofficers.pdf';
export const IL_SBE_JUDICIAL_PDF_URL =
  'https://www.elections.il.gov/Downloads/ElectionOperations/PDF/judicialofficers.pdf';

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
    'termEnd',
    'selection',
    'asOf',
  ],
  notes:
    'Streams official ISBE Party Officials, County Officers, and Judicial Officers PDF books in memory without persisting raw files containing home addresses or phones. Preserves county, precinct, ward, and township labels; applies edition-date turnover rules and judicial replacement notes.',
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

const JUDICIAL_CIRCUIT_RE =
  /^([A-Z0-9]+(?:[- ][A-Z0-9]+)*(?:ST|ND|RD|TH)?)\s+JUDICIAL\s+CIRCUIT\b/iu;
const COOK_CIRCUIT_RE = /^(?:CIRCUIT\s+COURT\s+OF\s+)?COOK\s+COUNTY(?:\s+JUDICIAL\s+CIRCUIT)?$/iu;
const APPELLATE_DIST_RE =
  /^([A-Z0-9]+(?:[- ][A-Z0-9]+)*(?:ST|ND|RD|TH)?)\s+APPELLATE\s+DISTRICT\b/iu;
const SUPREME_COURT_RE = /^SUPREME\s+COURT\b/iu;
const RESIDENT_COUNTY_RE =
  /^(?:Resident\s+Judge\s*[-–—:]\s*)?([A-Z][A-Za-z.' -]{1,28})\s+County$/iu;
const TERM_ENDS_RE = /Term\s+Ends\s*:?\s*(20\d\d)\b/iu;
const REPLACED_BY_RE =
  /\bReplaced\s+by\s+([^;(,]+?)(?:\s*\(([DR])\))?(?=\s+Term\s+Ends\b|\s*[;,.]|$)/iu;
const INACTIVE_JUDGE_NOTE_RE =
  /\b(?:retired|deceased|resigned|appointed\s+to|elevated\s+to|recalled|removed)\b/iu;
const LAST_FIRST_JUDGE_RE = /^([A-Z][^,]+),\s+(?:(II|III|IV|V|Jr\.?|Sr\.?),\s*)?([A-Z][^,]*)$/u;

function flipLastFirstJudgeName(raw: string): string {
  const trimmed = raw.trim();
  if (/Term|COUNTY|CIRCUIT/iu.test(trimmed)) return trimmed;
  const match = LAST_FIRST_JUDGE_RE.exec(trimmed);
  if (!match?.[1] || !match[3]) return trimmed;
  if (/^(?:II|III|IV|V|VI|Jr\.?|Sr\.?)$/iu.test(match[3].trim())) return trimmed;
  return words(match[2] ? `${match[3]} ${match[1]}, ${match[2]}` : `${match[3]} ${match[1]}`);
}

/**
 * Parser for ISBE `judicialofficers.pdf`. Held by default (`allowHeld !== true`) so misassigned
 * courts or departed judges are never seated automatically; when `allowHeld: true` is passed,
 * parses Supreme, Appellate, 1st-25th Judicial Circuit, and Cook County judges, applying
 * "Replaced by" amendments, flipping Last-First names, and dropping retired/deceased/moved rows.
 */
export function parseIlSbeJudicialPages(
  pages: readonly (readonly PdfItem[])[],
  source: {
    readonly sourceUrl: string;
    readonly readOn: string;
    readonly allowHeld?: boolean;
  },
): IlBookParseResult {
  if (!IsoDateSchema.safeParse(source.readOn).success || pages.length === 0) {
    return { rows: [], asOf: null, vacant: 0, unread: [] };
  }

  let asOf: string | null = null;
  for (const page of pages.slice(0, 3)) {
    for (const line of pageLinesText(page)) {
      if (/\b(?:amended|updated|as\s+of|revised)\b/iu.test(line)) {
        asOf = parseWrittenDate(line);
        if (asOf !== null) break;
      }
    }
    if (asOf !== null) break;
  }

  if (source.allowHeld !== true) {
    return {
      rows: [],
      asOf,
      vacant: 0,
      unread: [
        'IL ISBE judicialofficers.pdf held pending circuit-heading and departed-judge status repair',
      ],
    };
  }

  const rows: DirectoryRow[] = [];
  const seen = new Set<string>();
  const unread: string[] = [];
  let vacant = 0;
  let courtScope: {
    readonly kind: 'supreme' | 'appellate' | 'circuit';
    readonly label: string;
  } | null = null;
  let residentCounty: string | null = null;

  for (const page of pages) {
    for (const line of pageLinesText(page)) {
      if (isContactOrAddressLine(line)) continue;

      if (SUPREME_COURT_RE.test(line)) {
        courtScope = { kind: 'supreme', label: 'Supreme Court of Illinois' };
        residentCounty = null;
        continue;
      }
      const appMatch = APPELLATE_DIST_RE.exec(line);
      if (appMatch?.[1]) {
        courtScope = {
          kind: 'appellate',
          label: `${titleCasePlace(appMatch[1])} Appellate District`,
        };
        residentCounty = null;
        continue;
      }
      if (COOK_CIRCUIT_RE.test(line) && !TERM_ENDS_RE.test(line)) {
        courtScope = { kind: 'circuit', label: 'Circuit Court of Cook County' };
        residentCounty = 'Cook County';
        continue;
      }
      const circMatch = JUDICIAL_CIRCUIT_RE.exec(line);
      if (circMatch?.[1]) {
        courtScope = { kind: 'circuit', label: `${titleCasePlace(circMatch[1])} Judicial Circuit` };
        residentCounty = null;
        continue;
      }
      if (courtScope === null) continue;

      if (/^At\s+Large\b/iu.test(line)) {
        residentCounty = courtScope.label === 'Circuit Court of Cook County' ? 'Cook County' : null;
        continue;
      }
      const resMatch = RESIDENT_COUNTY_RE.exec(line);
      if (resMatch?.[1] && !TERM_ENDS_RE.test(line)) {
        residentCounty = `${titleCasePlace(resMatch[1])} County`;
        continue;
      }

      // A standalone "Replaced by <Name>" line amends the most recently added judge row.
      if (/^Replaced\s+by\s+/iu.test(line) && rows.length > 0) {
        const rep = REPLACED_BY_RE.exec(line);
        const replacement = rep?.[1] ? parseJudgeName(flipLastFirstJudgeName(words(rep[1]))) : null;
        if (replacement !== null && !INACTIVE_JUDGE_NOTE_RE.test(line)) {
          const prev = rows[rows.length - 1];
          if (prev !== undefined) {
            rows[rows.length - 1] = {
              ...prev,
              holder: replacement,
              party: rep?.[2] ? normalizeParty(rep[2]) : prev.party,
              quote:
                `${prev.officeTitle ?? ''} | ${replacement.full} (Term Ends ${prev.termEnd?.slice(0, 4) ?? ''})`.trim(),
            };
          }
        }
        continue;
      }

      const termMatch = TERM_ENDS_RE.exec(line);
      if (!termMatch?.[1]) continue;

      const endYear = Number.parseInt(termMatch[1], 10);
      // Illinois judicial terms expire on the first Monday of December of the term-end year.
      const termEndIso = `${String(endYear)}-12-07`;
      if (termEndIso <= source.readOn) continue;

      const beforeTerm = words(line.slice(0, termMatch.index).replace(/[-–—,:;]+$/u, ''));
      const inlineReplacement = REPLACED_BY_RE.exec(beforeTerm);
      if (inlineReplacement === null && INACTIVE_JUDGE_NOTE_RE.test(beforeTerm)) {
        vacant += 1;
        continue;
      }
      if (inlineReplacement !== null && INACTIVE_JUDGE_NOTE_RE.test(inlineReplacement[1] ?? '')) {
        vacant += 1;
        continue;
      }
      const partyFromLine = /\(([DR])\)/u.exec(beforeTerm)?.[1];
      const rawJudge = inlineReplacement?.[1]
        ? words(inlineReplacement[1])
        : words(beforeTerm.replace(/\s*\([A-Za-z]+\)\s*/gu, ' '));
      const party = normalizeParty(inlineReplacement?.[2] ?? partyFromLine ?? '');

      if (VACANCY_RE.test(rawJudge)) {
        vacant += 1;
        continue;
      }

      const holder = parseJudgeName(flipLastFirstJudgeName(rawJudge));
      if (holder === null) {
        unread.push(`${courtScope.label} | ${rawJudge}`);
        continue;
      }

      const officeTitle =
        courtScope.kind === 'supreme'
          ? 'Justice, Supreme Court of Illinois'
          : courtScope.kind === 'appellate'
            ? `Appellate Judge, ${courtScope.label}`
            : residentCounty !== null
              ? `Resident Circuit Judge, ${courtScope.label}, ${residentCounty}`
              : `Circuit Judge, ${courtScope.label}`;
      const unit =
        courtScope.kind === 'circuit' && residentCounty !== null
          ? { state: 'IL', name: residentCounty, kind: 'county' as const, county: null }
          : { state: 'IL', name: 'Illinois', kind: null, county: null };

      const dedupeKey = `${unit.name}|${officeTitle}|${holder.full.toLowerCase()}`;
      if (seen.has(dedupeKey)) continue;
      seen.add(dedupeKey);

      rows.push(
        directoryRow({
          directory: IL_SBE_OFFICIALS.key,
          unit,
          officeTitle,
          bodyName: courtScope.label,
          holder,
          party,
          termEnd: String(endYear),
          selection: 'elected',
          sourceUrl: source.sourceUrl,
          quote: `${officeTitle} | ${holder.full} (Term Ends ${String(endYear)})`,
          readOn: source.readOn,
          asOf,
        }),
      );
    }
  }

  return { rows, asOf, vacant, unread };
}

export type IlSbeBookKind = 'party' | 'county' | 'judicial';

const BOOK_URLS: Readonly<Record<IlSbeBookKind, string>> = {
  party: IL_SBE_PARTY_PDF_URL,
  county: IL_SBE_COUNTY_PDF_URL,
  judicial: IL_SBE_JUDICIAL_PDF_URL,
};

/**
 * Reads the official Illinois State Board of Elections PDF books (party, county, and judicial
 * officers) strictly in memory and returns merged, contact-stripped `DirectoryRow` records.
 */
export async function readIlSbeOfficials(
  ctx: RunContext,
  opts?: {
    readonly books?: readonly IlSbeBookKind[];
    readonly readPages?: (url: string) => Promise<
      | {
          readonly kind: 'ok';
          readonly finalUrl: string;
          readonly pages: readonly (readonly PdfItem[])[];
        }
      | {
          readonly kind: 'error';
          readonly failure: {
            readonly kind: 'refused' | 'deferred' | 'fetch_error';
            readonly url?: string;
            readonly status?: number | null;
          };
        }
    >;
  },
): Promise<DirectoryRead> {
  const directory = IL_SBE_OFFICIALS.key;
  const books = opts?.books ?? (['party', 'county'] as const);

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
    const parsed =
      kind === 'party'
        ? parseIlSbePartyPages(fetched.pages, source)
        : kind === 'county'
          ? parseIlSbeCountyPages(fetched.pages, source)
          : parseIlSbeJudicialPages(fetched.pages, source);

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
