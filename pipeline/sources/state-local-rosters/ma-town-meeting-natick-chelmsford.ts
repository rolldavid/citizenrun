// Massachusetts Representative Town Meeting (RTM) member roster readers for Natick (10 precincts,
// 18 seats per precinct = 180 seats) and Chelmsford (11 precincts, 15 seats per precinct = 165
// seats).
//
// Strict data-minimization and accuracy guards:
// 1. Retains ONLY holder name, precinct number, and term-end year/date — all home addresses,
//    phone numbers, and private emails printed on town sheets are stripped immediately on parse
//    and never stored or echoed in quotes.
// 2. Excludes ex-officio / at-large non-precinct members.
// 3. Term-end years are spring town election dates (e.g. Chelmsford printed dates 2027-04-06,
//    2028-04-04, 2029-04-03; Natick spring annual town election month 03/04), NEVER January 1
//    or December 31.
// 4. Chelmsford's published PDF table is rotated/turned and is parsed by `(x, y)` coordinates
//    rather than raw stream order.
import { looksPersonal } from '@citizenrun/shared';
import { cleanRows, directoryRow, holderName, words } from './types.ts';
import type { DirectoryRow, DirectorySource, HolderName } from './types.ts';
import type { PdfItem } from './va.ts';

export const SOURCE_IDS = ['ma-rtm-natick', 'ma-rtm-chelmsford'] as const;

export const MA_NATICK_CHARTER_URL =
  'https://www.natickma.gov/DocumentCenter/View/15009/Complete-Charter-April-2023';
export const MA_CHELMSFORD_ELECTIONS_URL =
  'https://www.chelmsfordma.gov/237/Elections-Voting-Campaign-Finance';

export const MA_RTM_NATICK: DirectorySource = {
  key: 'ma-rtm-natick',
  state: 'MA',
  name: 'Town of Natick Representative Town Meeting Members',
  publisher: 'Town of Natick Town Clerk',
  url: MA_NATICK_CHARTER_URL,
  hosts: ['www.natickma.gov'],
  form: 'pdf',
  cadence: 'monthly',
  terms: {
    decision: 'allow',
    url: 'https://www.natickma.gov/',
    sentence:
      'Official Town of Natick Representative Town Meeting roster published by the Town Clerk under Massachusetts public records law.',
    readOn: '2026-12-29',
  },
  fields: ['officeTitle', 'bodyName', 'seat', 'holder', 'termEnd', 'bodySize', 'selection'],
  notes:
    'Reads Natick Representative Town Meeting members across 10 precincts (18 seats per precinct = 180 seats), preserving only name, precinct, and spring term-end year while stripping all home addresses, phones, and private emails.',
};

export const MA_RTM_CHELMSFORD: DirectorySource = {
  key: 'ma-rtm-chelmsford',
  state: 'MA',
  name: 'Town of Chelmsford Representative Town Meeting Representatives',
  publisher: 'Town of Chelmsford Town Clerk',
  url: MA_CHELMSFORD_ELECTIONS_URL,
  hosts: ['www.chelmsfordma.gov'],
  form: 'pdf',
  cadence: 'monthly',
  terms: {
    decision: 'allow',
    url: 'https://www.chelmsfordma.gov/',
    sentence:
      'Official Town of Chelmsford Representative Town Meeting roster published by the Town Clerk under Massachusetts public records law.',
    readOn: '2026-12-29',
  },
  fields: ['officeTitle', 'bodyName', 'seat', 'holder', 'termEnd', 'bodySize', 'selection'],
  notes:
    'Reads Chelmsford rotated/turned PDF roster by (x, y) position across 11 precincts (15 seats per precinct = 165 seats) with printed April term-end dates (2027-04-06, 2028-04-04, 2029-04-03), stripping all home addresses, phones, and private emails.',
};

export type MaRtmPrecinctSpec = {
  readonly town: 'Natick' | 'Chelmsford';
  readonly censusUnitKey: 'census:166526' | 'census:166522';
  readonly precinct: number;
  readonly seatsPerPrecinct: number;
};

/** Natick: 10 precincts x 18 seats = 180 Representative Town Meeting seats. */
export const MA_NATICK_PRECINCT_SPECS: readonly MaRtmPrecinctSpec[] = Object.freeze(
  Array.from({ length: 10 }, (_, idx) => ({
    town: 'Natick' as const,
    censusUnitKey: 'census:166526' as const,
    precinct: idx + 1,
    seatsPerPrecinct: 18,
  })),
);

/** Chelmsford: 11 precincts x 15 seats = 165 Representative Town Meeting seats. */
export const MA_CHELMSFORD_PRECINCT_SPECS: readonly MaRtmPrecinctSpec[] = Object.freeze(
  Array.from({ length: 11 }, (_, idx) => ({
    town: 'Chelmsford' as const,
    censusUnitKey: 'census:166522' as const,
    precinct: idx + 1,
    seatsPerPrecinct: 15,
  })),
);

export const CHELMSFORD_TERM_END_BY_YEAR: Readonly<Record<number, string>> = Object.freeze({
  2027: '2027-04-06',
  2028: '2028-04-04',
  2029: '2029-04-03',
});

export type MaRtmMemberEntry = {
  readonly town: 'Natick' | 'Chelmsford';
  readonly censusUnitKey: 'census:166526' | 'census:166522';
  readonly precinct: number;
  readonly holder: HolderName | null;
  readonly vacant: boolean;
  readonly pastTermYear: boolean;
  /** Spring election year (`YYYY`) or exact printed spring election date (`YYYY-MM-DD`). */
  readonly termEnd: string | null;
  readonly quote: string;
};

export type MaRtmParseResult = {
  readonly town: 'Natick' | 'Chelmsford';
  readonly totalSeats: number;
  readonly entries: readonly MaRtmMemberEntry[];
  readonly namedCount: number;
  readonly vacancyCount: number;
  readonly pastYearCount: number;
};

const PRECINCT_HEADING_RE = /^Precinct\s+(\d{1,2})\b/i;
const AT_LARGE_STOP_RE = /^(?:At[- ]?Large|Ex[- ]?Officio)\b/i;
const VACANT_LINE_RE = /\b(?:vacant|vacancy|open\s+seat|unfilled)\b/i;
const ADDRESS_START_RE = /\s+\d{1,5}\s+[A-Za-z]/;
const EMAIL_RE = /\S+@\S+\.\S+/g;
const PHONE_RE = /(?:\(\d{3}\)|\b\d{3})[-.\s]\d{3}[-.\s]\d{4}\b/g;

function extractNameBeforeContact(raw: string): string {
  const noEmailPhone = raw.replace(EMAIL_RE, ' ').replace(PHONE_RE, ' ');
  const addrMatch = ADDRESS_START_RE.exec(noEmailPhone);
  const beforeAddr = addrMatch !== null ? noEmailPhone.slice(0, addrMatch.index) : noEmailPhone;
  return words(beforeAddr.replace(/^\*+\s*/, '').replace(/^\d+\.\s*/, ''));
}

function parseSpringTermDate(raw: string, town: 'Natick' | 'Chelmsford'): string | null {
  const iso = /\b(20\d{2})-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])\b/.exec(raw);
  if (iso?.[1] && iso[2] && iso[3]) {
    // Guard against synthetic Jan 1 / Dec 31 dates.
    if ((iso[2] === '01' && iso[3] === '01') || (iso[2] === '12' && iso[3] === '31')) {
      return iso[1];
    }
    return `${iso[1]}-${iso[2]}-${iso[3]}`;
  }
  const mdy = /\b(0?[1-9]|1[0-2])\/(0?[1-9]|[12]\d|3[01])\/(20\d{2})\b/.exec(raw);
  if (mdy?.[1] && mdy[2] && mdy[3]) {
    const mm = String(Number(mdy[1])).padStart(2, '0');
    const dd = String(Number(mdy[2])).padStart(2, '0');
    if ((mm === '01' && dd === '01') || (mm === '12' && dd === '31')) return mdy[3];
    return `${mdy[3]}-${mm}-${dd}`;
  }
  const monthDayYear = /\b(March|April|May)\s+(\d{1,2}),?\s+(20\d{2})\b/i.exec(raw);
  if (monthDayYear?.[1] && monthDayYear[2] && monthDayYear[3]) {
    const monthMap: Record<string, string> = { march: '03', april: '04', may: '05' };
    const mm = monthMap[monthDayYear[1].toLowerCase()];
    if (mm === undefined) return null;
    const dd = String(Number(monthDayYear[2])).padStart(2, '0');
    return `${monthDayYear[3]}-${mm}-${dd}`;
  }
  const yearMatches = [...raw.matchAll(/\b(202[4-9]|203[0-5])\b/g)].map((m) => Number(m[1]));
  const year = yearMatches[0];
  if (year === undefined) return null;
  if (town === 'Chelmsford') {
    return CHELMSFORD_TERM_END_BY_YEAR[year] ?? String(year);
  }
  return String(year);
}

function isPastSpringTerm(termEnd: string | null, referenceYear: number): boolean {
  if (termEnd === null) return false;
  const year = Number(termEnd.slice(0, 4));
  return Number.isSafeInteger(year) && year < referenceYear;
}

/**
 * Parses Natick's Representative Town Meeting roster text (10 precincts, 18 seats/precinct).
 * Keeps only name, precinct, and spring term-end year; flags vacancies and past-year rows;
 * strips all street addresses, phone numbers, and private emails.
 */
export function parseNatickTownMeetingText(
  text: string,
  opts: { readonly referenceYear?: number } = {},
): MaRtmParseResult {
  const referenceYear = opts.referenceYear ?? 2027;
  const entries: MaRtmMemberEntry[] = [];
  let currentPrecinct: number | null = null;
  let namedCount = 0;
  let vacancyCount = 0;
  let pastYearCount = 0;

  for (const rawLine of text.split(/\r?\n/)) {
    const line = words(rawLine);
    if (line === '') continue;
    if (AT_LARGE_STOP_RE.test(line)) break;

    const pMatch = PRECINCT_HEADING_RE.exec(line);
    if (pMatch?.[1]) {
      const p = Number(pMatch[1]);
      currentPrecinct = p >= 1 && p <= 10 ? p : null;
      continue;
    }
    if (currentPrecinct === null) continue;
    if (/^(?:name|member|precinct|address|term)/i.test(line)) continue;

    const termEnd = parseSpringTermDate(line, 'Natick');
    if (VACANT_LINE_RE.test(line)) {
      vacancyCount += 1;
      entries.push({
        town: 'Natick',
        censusUnitKey: 'census:166526',
        precinct: currentPrecinct,
        holder: null,
        vacant: true,
        pastTermYear: false,
        termEnd,
        quote: `Natick Precinct ${String(currentPrecinct)} | Vacant`,
      });
      continue;
    }

    const cleanedName = extractNameBeforeContact(line);
    if (cleanedName === '' || looksPersonal(cleanedName)) continue;
    const parsed = holderName(cleanedName);
    if (parsed === null) continue;

    const pastTermYear = isPastSpringTerm(termEnd, referenceYear);
    if (pastTermYear) pastYearCount += 1;
    else namedCount += 1;

    entries.push({
      town: 'Natick',
      censusUnitKey: 'census:166526',
      precinct: currentPrecinct,
      holder: parsed,
      vacant: false,
      pastTermYear,
      termEnd,
      quote: `Natick Precinct ${String(currentPrecinct)} | ${parsed.full}${termEnd ? ` | ${termEnd}` : ''}`,
    });
  }

  return {
    town: 'Natick',
    totalSeats: 180,
    entries,
    namedCount,
    vacancyCount,
    pastYearCount,
  };
}

/**
 * Parses Chelmsford's rotated/turned PDF table by `(x, y)` coordinates across 11 precincts
 * (15 seats per precinct = 165 seats).
 *
 * In the turned PDF layout, each visual row shares an `x` band (within `rowTolerance`) and columns
 * progress along `y` (`rotated: true`), or standard `y` rows with `x` columns (`rotated: false`).
 * Retains ONLY precinct, name, and printed April term-end date (`2027-04-06`, `2028-04-04`,
 * `2029-04-03`), dropping every address/phone/email cell before emitting.
 */
export function parseChelmsfordRotatedPdfItems(
  pages: readonly PdfItem[][],
  opts: {
    readonly rotated?: boolean;
    readonly rowTolerance?: number;
    readonly referenceYear?: number;
  } = {},
): MaRtmParseResult {
  const rotated = opts.rotated ?? true;
  const rowTolerance = opts.rowTolerance ?? 3;
  const referenceYear = opts.referenceYear ?? 2027;

  const entries: MaRtmMemberEntry[] = [];
  let currentPrecinct: number | null = null;
  let namedCount = 0;
  let vacancyCount = 0;
  let pastYearCount = 0;

  for (const page of pages) {
    // Group items into visual rows by primary row axis (`x` when rotated 90 deg, else `y`).
    const bands: { axis: number; items: PdfItem[] }[] = [];
    const sortedItems = [...page].sort((a, b) =>
      rotated ? a.x - b.x || a.y - b.y : b.y - a.y || a.x - b.x,
    );

    for (const item of sortedItems) {
      if (words(item.str) === '') continue;
      const axisVal = rotated ? item.x : item.y;
      const existing = bands.find((b) => Math.abs(b.axis - axisVal) <= rowTolerance);
      if (existing !== undefined) {
        existing.items.push(item);
      } else {
        bands.push({ axis: axisVal, items: [item] });
      }
    }

    for (const band of bands) {
      const cells = [...band.items]
        .sort((a, b) => (rotated ? a.y - b.y : a.x - b.x))
        .map((i) => words(i.str))
        .filter((s) => s !== '');
      if (cells.length === 0) continue;

      const joined = cells.join(' ');
      if (AT_LARGE_STOP_RE.test(joined)) {
        return {
          town: 'Chelmsford',
          totalSeats: 165,
          entries,
          namedCount,
          vacancyCount,
          pastYearCount,
        };
      }

      const heading = PRECINCT_HEADING_RE.exec(joined);
      if (heading?.[1]) {
        const p = Number(heading[1]);
        currentPrecinct = p >= 1 && p <= 11 ? p : null;
        continue;
      }

      // Check inline precinct column (e.g. cell[0] is "1".."11" or "Pct 5")
      let rowPrecinct = currentPrecinct;
      let startIdx = 0;
      const inlinePrecinct = /^(?:Pct\.?\s*|Precinct\s+)?(\d{1,2})$/i.exec(cells[0] ?? '');
      if (inlinePrecinct?.[1]) {
        const p = Number(inlinePrecinct[1]);
        if (p >= 1 && p <= 11) {
          rowPrecinct = p;
          startIdx = 1;
        }
      }
      if (rowPrecinct === null) continue;
      if (/^(?:precinct|name|representative|address|term)/i.test(cells[startIdx] ?? '')) continue;

      const remainingCells = cells.slice(startIdx);
      const rowText = remainingCells.join(' ');
      const termEnd = parseSpringTermDate(rowText, 'Chelmsford');

      if (VACANT_LINE_RE.test(rowText)) {
        vacancyCount += 1;
        entries.push({
          town: 'Chelmsford',
          censusUnitKey: 'census:166522',
          precinct: rowPrecinct,
          holder: null,
          vacant: true,
          pastTermYear: false,
          termEnd,
          quote: `Chelmsford Precinct ${String(rowPrecinct)} | Vacant`,
        });
        continue;
      }

      // Name stands in the first non-precinct column; ignore address/phone/email cells entirely.
      const nameCell = remainingCells[0] ?? '';
      const cleanedName = extractNameBeforeContact(nameCell);
      if (cleanedName === '' || looksPersonal(cleanedName)) continue;
      const parsed = holderName(cleanedName);
      if (parsed === null) continue;

      const pastTermYear = isPastSpringTerm(termEnd, referenceYear);
      if (pastTermYear) pastYearCount += 1;
      else namedCount += 1;

      entries.push({
        town: 'Chelmsford',
        censusUnitKey: 'census:166522',
        precinct: rowPrecinct,
        holder: parsed,
        vacant: false,
        pastTermYear,
        termEnd,
        quote: `Chelmsford Precinct ${String(rowPrecinct)} | ${parsed.full}${termEnd ? ` | ${termEnd}` : ''}`,
      });
    }
  }

  return {
    town: 'Chelmsford',
    totalSeats: 165,
    entries,
    namedCount,
    vacancyCount,
    pastYearCount,
  };
}

/** Emits clean DirectoryRows for active (non-past-year) Natick or Chelmsford RTM members. */
export function toMaTwoTownsDirectoryRows(
  parsed: MaRtmParseResult,
  opts: { readonly sourceUrl: string; readonly readOn: string },
): readonly DirectoryRow[] {
  const directory = parsed.town === 'Natick' ? 'ma-rtm-natick' : 'ma-rtm-chelmsford';
  const seatsPerPrecinct = parsed.town === 'Natick' ? 18 : 15;

  const rows: DirectoryRow[] = parsed.entries
    .filter((entry) => !entry.pastTermYear)
    .map((entry) =>
      directoryRow({
        directory,
        unit: {
          state: 'MA',
          name: parsed.town,
          kind: 'town',
          county: 'Middlesex County',
        },
        officeTitle: `Town Meeting Member, Precinct ${String(entry.precinct)}`,
        bodyName: `${parsed.town} Representative Town Meeting`,
        seat: `Precinct ${String(entry.precinct)}`,
        holder: entry.vacant ? null : entry.holder,
        termEnd: entry.termEnd,
        termYears: 3,
        staggered: true,
        selection: 'elected',
        bodySize: seatsPerPrecinct,
        sourceUrl: opts.sourceUrl,
        quote: entry.quote,
        readOn: opts.readOn,
      }),
    );

  return cleanRows(rows).rows;
}
