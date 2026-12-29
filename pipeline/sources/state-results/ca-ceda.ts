// California Elections Data Archive, city and school reports, table 2.1. These annual compilations establish
// which elected offices were on the ballot. They are not the Secretary of State's Statement of Vote.
// Only the office columns before the first candidate column enter the inventory.
import { getDocumentProxy } from 'unpdf';
import { downloadExport } from './store.ts';
import { ResultsFormatError } from './types.ts';
import type { ContestTally, StateResultsSource, StoredExport } from './types.ts';
import { matchesHash } from './verified-saves.ts';

export const SOURCE_IDS = ['ca-ceda-city-results', 'ca-ceda-school-results'] as const;
const [CITY, SCHOOL] = SOURCE_IDS;
type Archive = (typeof SOURCE_IDS)[number];

export type CedaBook = 'school' | 'county' | 'city';

export type CedaCell = { readonly x: number; readonly y: number; readonly text: string };

export type CedaWinner = {
  readonly book: CedaBook;
  readonly county: string;
  readonly electionDate: string;
  readonly city: string | null;
  readonly office: string;
  readonly seat: string | null;
  readonly term: 'Full' | 'Short';
  readonly firstName: string;
  readonly lastName: string;
  readonly fullName: string;
  readonly ballotDesignation: string | null;
  readonly termEnd: string;
  readonly isCountyBoardOfEducation: boolean;
  readonly isCommunityServicesDistrict: boolean;
};

export type CedaReportSpec = {
  readonly book: CedaBook;
  readonly url: string;
  readonly sha: string;
  readonly first: number;
  readonly last: number;
  readonly pages: number;
};

const ROOT = 'https://elections.cdn.sos.ca.gov/county-city-school-district-election-results';

/** Reviewed 2024 California Elections Data Archive Table 2.1 workbooks (city, school, county). */
export const CEDA_2024_REPORTS: Readonly<Record<CedaBook, CedaReportSpec>> = {
  school: {
    book: 'school',
    url: ROOT + '/2024/school-district.pdf',
    sha: '9f2ad694dd4cfef120596b2933af1ba207acbcf66deeccc6f4f415c52bd509e4',
    first: 90,
    last: 160,
    pages: 161,
  },
  county: {
    book: 'county',
    url: ROOT + '/2024/county.pdf',
    sha: '4a535919ba93e5ffed9cc7c9be07b20cfac10ecc3c66e49825a29834ce86b4f5',
    first: 58,
    last: 87,
    pages: 88,
  },
  city: {
    book: 'city',
    url: ROOT + '/2024/city.pdf',
    sha: '7d70621ef91b106f657f9746477bf5ceb9ecf2f5354afab75a7c4ba3ab1854f1',
    first: 94,
    last: 177,
    pages: 178,
  },
};

// Only the reviewed annual editions and the general dates listed in the Secretary's statewide
// election archive. An altered edition needs a new layout, scope and continuation check first.
const cities = new Map([
  [
    '2022-11-08',
    {
      date: '11/8/2022',
      url: ROOT + '/2022/city.pdf',
      sha: '3aa90528c06e9da8307667142b383a31e1161fadc067d1eeac11847d11f268f4',
      first: 87,
      last: 174,
      pages: 175,
      contests: 600,
      shift: 3,
    },
  ],
  [
    '2024-11-05',
    {
      date: '11/5/2024',
      url: ROOT + '/2024/city.pdf',
      sha: '7d70621ef91b106f657f9746477bf5ceb9ecf2f5354afab75a7c4ba3ab1854f1',
      first: 94,
      last: 177,
      pages: 178,
      contests: 657,
      shift: 0,
    },
  ],
]);

const schools = new Map([
  [
    '2022-11-08',
    {
      date: '11/8/2022',
      url: ROOT + '/2022/school-district.pdf',
      sha: 'd14555d6c793df4bee9f22ce4d6961596c594f4d0bd8cef65879db517ed5abb8',
      first: 63,
      last: 152,
      pages: 153,
      contests: 158,
      shift: -2,
    },
  ],
  [
    '2024-11-05',
    {
      date: '11/5/2024',
      url: ROOT + '/2024/school-district.pdf',
      sha: '9f2ad694dd4cfef120596b2933af1ba207acbcf66deeccc6f4f415c52bd509e4',
      first: 90,
      last: 160,
      pages: 161,
      contests: 151,
      shift: 0,
    },
  ],
]);
function editions(id: Archive) {
  return id === CITY ? cities : schools;
}

export function reviewedCedaReport(id: Archive, file: StoredExport): boolean {
  const report = editions(id).get(file.date);
  return report !== undefined && file.url === report.url && file.sha256 === report.sha;
}

type Cell = { readonly x: number; readonly y: number; readonly text: string };
const placeName = /^[A-Za-zÀ-ÿ][A-Za-zÀ-ÿ.' -]{0,79}$/u;
const numbered = /^[1-9]\d?$/u;

const ELECTED_CITY_OFFICER_ROLES: ReadonlySet<string> = new Set([
  'CITY CLERK',
  'CITY TREASURER',
  'CITY ATTORNEY',
  'CITY AUDITOR',
  'CITY CONTROLLER',
]);

// City offices transitioned from elected to appointive by passed 2022/2024 ballot measures
// reported in the same CEDA city election result editions (never recreate as elected offices).
const APPOINTIVE_CITY_OFFICERS: ReadonlySet<string> = new Set([
  'Corning|TEHAMA|CITY CLERK', // 2024 Measure O (Pass)
  'Corning|TEHAMA|CITY TREASURER', // 2024 Measure O (Pass)
  'Firebaugh|FRESNO|CITY CLERK', // 2024 Measure V (Pass)
  'Pleasant Hill|CONTRA COSTA|CITY TREASURER', // 2022 Measure M (Pass)
  'Plymouth|AMADOR|CITY CLERK', // 2024 Measure O (Pass)
  'San Carlos|SAN MATEO|CITY TREASURER', // 2024 Measure L (Pass)
  'Tehama|TEHAMA|CITY CLERK', // 2024 Measure N (Pass)
  'Wasco|KERN|CITY CLERK', // 2022 Measure T (Pass)
  'Wasco|KERN|CITY TREASURER', // 2022 Measure U (Pass)
]);

/** One self-contained table page. A new parent column clears the subordinate carry fields so a city
 * name never carries across a date or county boundary. Do not infer an at-large council's seat
 * count. Elected municipal officers (clerk, treasurer, attorney, auditor, controller) are included
 * with distinct role-keyed inventory entries, excluding offices made appointive by passed measures. */
export function cedaPage(id: Archive, cells: readonly Cell[], date: string): ContestTally[] {
  const report = editions(id).get(date);
  if (!report) throw new ResultsFormatError(id, 'unreviewed archive date');
  const { shift } = report;
  const school = id === SCHOOL;
  const header: readonly (readonly [string, number, number])[] = school
    ? [
        [
          'TABLE 2.1 VOTE TOTALS FOR SCHOOL DISTRICT BOARD CANDIDATES BY COUNTY AND ELECTION DATE, ' +
            date.slice(0, 4),
          30 + shift,
          551 + shift,
        ],
        ['COUNTY', 30 + shift, 516],
        ['DATE', 95 + shift, 516],
        ['OFFICE', 131 + shift, 516],
        ['DISTRICT/', 274 + shift, 524],
        ['SEAT', 280 + shift, 516],
        ['TERM', 304 + shift, 533],
      ]
    : [
        [
          'TABLE 2.1 VOTE TOTALS FOR CITY OFFICE CANDIDATES BY COUNTY AND ELECTION DATE, ' +
            date.slice(0, 4),
          38,
          542,
        ],
        ['COUNTY', 38, 516],
        ['DATE', 103, 516],
        ['CITY', 139 + shift, 516],
        ['OFFICE', 209 + shift, 516],
        ['DISTRICT/', 296 + shift, 525],
        ['SEAT', 301 + shift, 516],
        ['TERM', 328, 533],
      ];
  if (
    !header.every(([label, x, y]) =>
      cells.some((c) => c.text === label && Math.abs(c.x - x) < 1.6 && Math.abs(c.y - y) < 1.6),
    )
  ) {
    throw new ResultsFormatError(id, 'unrecognised archive table header');
  }
  // The six right edges are county, date, city, office, seat, term. In the
  // school table the city column is absent, so it has zero width.
  const rightEdges = school
    ? [88, 125, 125, 270, 300, 320]
    : [102, 138 + shift, 208 + shift, 290 + shift, 324, 348];
  const lines = new Map<number, Map<number, string>>();
  for (const { x, y, text } of cells) {
    if (y >= 513 || y < 30 || !text) continue;
    const column = rightEdges.findIndex((edge) => x < edge);
    if (column < 0) continue;
    const key = Math.round(y);
    const line = lines.get(key) ?? new Map<number, string>();
    // Two fragments in a cell make its value ambiguous. Never concatenate across boundaries.
    line.set(column, line.has(column) ? '?' : text);
    lines.set(key, line);
  }
  const rows: ContestTally[] = [];
  let county = '',
    day = '',
    city = '',
    office = '';
  for (const [, line] of [...lines].sort(([a], [b]) => b - a)) {
    const c = line.get(0),
      d = line.get(1),
      name = line.get(2),
      role = line.get(3),
      seat = line.get(4);
    if (c !== undefined && !/^\(continued\)$/iu.test(c)) {
      county = c;
      day = '';
      city = '';
      office = '';
    }
    if (d !== undefined) {
      day = d;
      city = '';
      office = '';
    }
    if (name !== undefined) {
      city = name;
      office = '';
    }
    if (role !== undefined) office = role;
    if (day !== report.date || line.get(5) !== 'Full' || !placeName.test(county)) continue;
    if (school) {
      // Community college districts and K-12 districts have separate office types.
      // County Offices of Education can coincide with both a county and a school unit.
      if (
        !placeName.test(office) ||
        !/(?: Elementary| Union| Community College)$/u.test(office) ||
        seat === undefined ||
        !numbered.test(seat)
      )
        continue;
    } else if (!placeName.test(city)) continue;
    else if (office === 'CITY COUNCIL') {
      if (seat === undefined || !numbered.test(seat)) continue;
    } else if (role === 'MAYOR') {
      if (seat !== undefined) continue;
    } else if (
      role !== undefined &&
      ELECTED_CITY_OFFICER_ROLES.has(role) &&
      seat === undefined &&
      !APPOINTIVE_CITY_OFFICERS.has(`${city}|${county}|${role}`)
    ) {
      // Single-seat elected municipal officer (clerk, treasurer, attorney, auditor, controller).
    } else continue;
    rows.push({
      contestName: office,
      jurisdictionText: school ? county : city + ', ' + county,
      districtText: seat ?? null,
      electionLabel: null,
      partyText: null,
      magnitude: null,
      candidates: [],
      writeInTotal: 0,
    });
  }
  return rows;
}

async function parseReport(
  id: Archive,
  bytes: Uint8Array,
  date: string,
): Promise<readonly ContestTally[]> {
  const report = editions(id).get(date);
  if (!report || !matchesHash(bytes, report.sha))
    throw new ResultsFormatError(id, 'unreviewed archive');
  try {
    const doc = await getDocumentProxy(new Uint8Array(bytes), { verbosity: 0 });
    if (doc.numPages !== report.pages) throw new ResultsFormatError(id, 'incomplete archive');
    const found = new Map<string, ContestTally>();
    for (let n = report.first; n <= report.last; n++) {
      const page = await doc.getPage(n);
      const cells: Cell[] = [];
      for (const item of (await page.getTextContent()).items) {
        if (!('str' in item)) continue;
        const x: unknown = item.transform[4],
          y: unknown = item.transform[5];
        if (
          typeof x === 'number' &&
          typeof y === 'number' &&
          x < (id === SCHOOL ? 320 : 348) &&
          item.str.trim() !== ''
        ) {
          cells.push({ x, y, text: item.str.trim() });
        }
      }
      for (const row of cedaPage(id, cells, date)) {
        found.set(JSON.stringify([row.jurisdictionText, row.contestName, row.districtText]), row);
      }
      page.cleanup();
    }
    // The editions are immutable. Fail closed if a PDF reader change loses or adds a heading.
    if (found.size !== report.contests)
      throw new ResultsFormatError(id, 'unexpected archive contest count');
    return [...found.values()];
  } catch (error) {
    if (error instanceof ResultsFormatError) throw error;
    throw new ResultsFormatError(id, 'unreadable archive');
  }
}

function archive(id: Archive): StateResultsSource {
  const reports = editions(id);
  return {
    id,
    state: 'CA',
    status: 'export',
    resolver: 'inventory',
    certifiedLabel: null,
    parserVersion: id === CITY ? 2 : 1,
    inventoryOnly: true,
    listDates: () => Promise.resolve([...reports.keys()]),
    async fetchDate(ctx, date, previous) {
      const report = reports.get(date);
      if (
        !report ||
        date >= ctx.today ||
        (previous && reviewedCedaReport(id, previous) && previous.date === date)
      )
        return null;
      return downloadExport(
        ctx,
        { id, state: 'CA' },
        {
          date,
          url: report.url,
          fileName: id === CITY ? 'city.pdf' : 'school-district.pdf',
          previous: null,
        },
      );
    },
    parse: (raw, date) => parseReport(id, raw, date),
    async parseStored(stored, raw) {
      if (!reviewedCedaReport(id, stored))
        throw new ResultsFormatError(id, 'unreviewed archive location');
      return parseReport(id, raw, stored.date);
    },
  };
}
export const SOURCE = archive(CITY);
export const SCHOOL_SOURCE = archive(SCHOOL);

// ---- 2024 Table 2.1 winner extraction (directory route, not certified results) ----

const CEDA_2024_SCHOOL_TERM_END = '2028-12-08';
const CEDA_2024_LOCAL_TERM_END = '2028-12-01';
const CEDA_2024_SHORT_TERM_END = '2026-12-04';

const COUNTY_BOARD_OF_EDUCATION_RE = /\bcounty\s+(?:office|board)\s+of\s+education\b/iu;
const COMMUNITY_SERVICES_DISTRICT_RE =
  /^DIRECTOR,\s+.+\s+(?:CSD|Community\s+Services\s+District|San\s+Ramon\s+SD)$/iu;
const PURE_RULE_RE = /^[─—–-]+$/u;
const FOOTNOTE_DIGITS_RE = /^\d{1,3}$/u;

function collapseSpaces(value: string): string {
  return value.replace(/\s+/gu, ' ').trim();
}

function parseCedaDate(raw: string): string | null {
  const match = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/u.exec(raw.trim());
  if (match === null) return null;
  const month = match[1]?.padStart(2, '0');
  const day = match[2]?.padStart(2, '0');
  const year = match[3];
  if (month === undefined || day === undefined || year === undefined) return null;
  return `${year}-${month}-${day}`;
}

type WinnerLayout = {
  readonly sourceId: string;
  readonly header: readonly (readonly [string, number, number])[];
  readonly yMax: number;
  readonly hasCity: boolean;
  readonly cols: {
    readonly county: readonly [number, number];
    readonly date: readonly [number, number];
    readonly city: readonly [number, number];
    readonly office: readonly [number, number];
    readonly seat: readonly [number, number];
    readonly term: readonly [number, number];
    readonly lastName: readonly [number, number];
    readonly firstName: readonly [number, number];
    readonly designation: readonly [number, number];
    readonly elected: readonly [number, number];
  };
};

const WINNER_LAYOUTS: Readonly<Record<CedaBook, WinnerLayout>> = {
  school: {
    sourceId: 'ca-ceda-school-results',
    header: [
      [
        'TABLE 2.1 VOTE TOTALS FOR SCHOOL DISTRICT BOARD CANDIDATES BY COUNTY AND ELECTION DATE, 2024',
        30.6,
        550.9,
      ],
      ['COUNTY', 29.9, 515.5],
      ['DATE', 94.7, 515.5],
      ['OFFICE', 130.7, 515.5],
      ['SEAT', 280.1, 515.5],
      ['LAST NAME', 324.4, 515.5],
      ['FIRST NAME', 388.4, 515.5],
      ['TED', 753.7, 515.5],
    ],
    yMax: 513,
    hasCity: false,
    cols: {
      county: [25, 92],
      date: [92, 128],
      city: [0, 0],
      office: [128, 272],
      seat: [272, 302],
      term: [302, 323],
      lastName: [323, 387],
      firstName: [387, 451],
      designation: [451, 606],
      elected: [748, 795],
    },
  },
  county: {
    sourceId: 'ca-ceda-county-results',
    header: [
      [
        'TABLE 2.1 VOTE TOTALS FOR COUNTY OFFICE CANDIDATES BY COUNTY AND ELECTION DATE, 2024',
        45.4,
        527.9,
      ],
      ['COUNTY', 45.4, 502.1],
      ['DATE', 110.2, 502.1],
      ['OFFICE', 146.2, 502.1],
      ['SEAT', 281.6, 502.1],
      ['LAST NAME', 330.5, 502.1],
      ['FIRST NAME', 386.6, 502.1],
      ['TED', 753.7, 502.1],
    ],
    yMax: 498,
    hasCity: false,
    cols: {
      county: [30, 100],
      date: [100, 138],
      city: [0, 0],
      office: [138, 274],
      seat: [274, 304],
      term: [304, 329],
      lastName: [329, 385],
      firstName: [385, 455],
      designation: [455, 598],
      elected: [745, 795],
    },
  },
  city: {
    sourceId: 'ca-ceda-city-results',
    header: [
      [
        'TABLE 2.1 VOTE TOTALS FOR CITY OFFICE CANDIDATES BY COUNTY AND ELECTION DATE, 2024',
        38.2,
        542.3,
      ],
      ['COUNTY', 38.2, 516.5],
      ['DATE', 103, 516.5],
      ['CITY', 139, 516.5],
      ['OFFICE', 208.8, 516.5],
      ['SEAT', 301.1, 516.5],
      ['LAST NAME', 349.9, 516.5],
      ['FIRST NAME', 413.3, 516.5],
      ['ELECTED', 739.8, 516.5],
    ],
    yMax: 513,
    hasCity: true,
    cols: {
      county: [30, 102],
      date: [102, 138],
      city: [138, 208],
      office: [208, 294],
      seat: [294, 324],
      term: [324, 348],
      lastName: [348, 412],
      firstName: [412, 477],
      designation: [477, 606],
      elected: [738, 795],
    },
  },
};

function clusterRows(cells: readonly CedaCell[], yMax: number): { y: number; items: CedaCell[] }[] {
  const sorted = cells
    .filter((c) => c.y < yMax && c.y >= 35 && c.text.trim() !== '')
    .map((c) => ({ x: c.x, y: c.y, text: c.text.trim() }))
    .sort((a, b) => b.y - a.y || a.x - b.x);
  const rows: { y: number; items: CedaCell[] }[] = [];
  for (const item of sorted) {
    const last = rows.at(-1);
    if (last !== undefined && Math.abs(last.y - item.y) <= 3.0) {
      last.items.push(item);
    } else {
      rows.push({ y: item.y, items: [item] });
    }
  }
  return rows;
}

function columnText(
  items: readonly CedaCell[],
  [lo, hi]: readonly [number, number],
  dropFootnoteDigits = false,
): string {
  if (hi <= lo) return '';
  const selected = items
    .filter((c) => c.x >= lo && c.x < hi)
    .sort((a, b) => a.x - b.x)
    .filter((c) => !dropFootnoteDigits || !FOOTNOTE_DIGITS_RE.test(c.text));
  return collapseSpaces(selected.map((c) => c.text).join(' '));
}

function winnerDedupKey(winner: CedaWinner): string {
  const norm = (s: string | null) =>
    (s ?? '')
      .normalize('NFKD')
      .replace(/\p{M}/gu, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/gu, ' ')
      .trim();
  const scope = winner.isCountyBoardOfEducation ? norm(winner.county) : '';
  return [
    winner.book,
    scope,
    norm(winner.city),
    norm(winner.office),
    norm(winner.seat),
    norm(winner.fullName),
    winner.electionDate,
  ].join('|');
}

/**
 * Extracts 2024 `Elected = Yes` candidate winners from Table 2.1 pages of a CEDA workbook.
 *
 * - Resets subordinate carry fields on every county, date, city, or office change so County Board
 *   of Education winners never attach to the school district printed above them.
 * - Drops short/2-year terms by default because 2024 short terms ended in December 2026.
 * - Deduplicates cross-county districts by default so each winner is counted once.
 */
export function extractCeda2024WinnersFromPages(
  book: CedaBook,
  pages: readonly (readonly CedaCell[])[],
  opts: { readonly includeShortTerms?: boolean; readonly deduplicate?: boolean } = {},
): CedaWinner[] {
  const layout = WINNER_LAYOUTS[book];
  const includeShortTerms = opts.includeShortTerms ?? false;
  const deduplicate = opts.deduplicate ?? true;
  const winners: CedaWinner[] = [];
  const seen = new Set<string>();

  let county = '';
  let dateIso = '';
  let city = '';
  let office = '';
  let seat = '';
  let term = '';

  for (const cells of pages) {
    const headerOk = layout.header.every(([label, x, y]) =>
      cells.some((c) => c.text === label && Math.abs(c.x - x) < 2.5 && Math.abs(c.y - y) < 2.5),
    );
    if (!headerOk) {
      throw new ResultsFormatError(layout.sourceId, 'unrecognised 2024 archive table header');
    }

    const rows = clusterRows(cells, layout.yMax);
    for (const row of rows) {
      const c = columnText(row.items, layout.cols.county);
      const d = columnText(row.items, layout.cols.date);
      const ct = layout.hasCity ? columnText(row.items, layout.cols.city) : '';
      const o = columnText(row.items, layout.cols.office, true);
      const st = columnText(row.items, layout.cols.seat);
      const tm = columnText(row.items, layout.cols.term);
      const ln = columnText(row.items, layout.cols.lastName);
      const fn = columnText(row.items, layout.cols.firstName);
      const desig = columnText(row.items, layout.cols.designation);
      const el = columnText(row.items, layout.cols.elected);

      if (c !== '' && !/^\(continued\)$/iu.test(c)) {
        county = c;
        dateIso = '';
        city = '';
        office = '';
        seat = '';
        term = '';
      }
      if (d !== '') {
        const parsedDate = parseCedaDate(d);
        dateIso = parsedDate ?? '';
        city = '';
        office = '';
        seat = '';
        term = '';
      }
      if (layout.hasCity && ct !== '') {
        city = ct;
        office = '';
        seat = '';
        term = '';
      }
      // Every new office heading (including County Office/Board of Education) clears the previous
      // body, seat, and term so no winner can bleed into an adjacent district.
      if (o !== '' && !PURE_RULE_RE.test(o) && !FOOTNOTE_DIGITS_RE.test(o)) {
        office = o;
        seat = '';
        term = '';
      }
      if (st !== '') seat = st;
      if (tm === 'Full' || tm === 'Short') term = tm;

      if (el !== 'Yes') continue;
      if (term !== 'Full' && term !== 'Short') continue;
      if (!includeShortTerms && term !== 'Full') continue;
      if (county === '' || dateIso === '' || office === '' || ln === '' || fn === '') continue;
      if (layout.hasCity && city === '') continue;

      const isCountyBoardOfEducation = COUNTY_BOARD_OF_EDUCATION_RE.test(office);
      const isCommunityServicesDistrict =
        book === 'county' && COMMUNITY_SERVICES_DISTRICT_RE.test(office);
      const fullName = collapseSpaces(`${fn} ${ln}`);
      const termEnd =
        term === 'Short'
          ? CEDA_2024_SHORT_TERM_END
          : book === 'school'
            ? CEDA_2024_SCHOOL_TERM_END
            : CEDA_2024_LOCAL_TERM_END;

      const record: CedaWinner = {
        book,
        county,
        electionDate: dateIso,
        city: layout.hasCity ? city : null,
        office,
        seat: seat === '' ? null : seat,
        term,
        firstName: fn,
        lastName: ln,
        fullName,
        ballotDesignation: desig === '' ? null : desig,
        termEnd,
        isCountyBoardOfEducation,
        isCommunityServicesDistrict,
      };

      if (deduplicate) {
        const key = winnerDedupKey(record);
        if (seen.has(key)) continue;
        seen.add(key);
      }
      winners.push(record);
    }
  }

  return winners;
}

/**
 * Verifies the immutable SHA-256 and page count of a reviewed 2024 CEDA workbook PDF and extracts
 * its `Elected = Yes` Table 2.1 winners.
 */
export async function parseCeda2024Winners(
  book: CedaBook,
  bytes: Uint8Array,
  opts: { readonly includeShortTerms?: boolean; readonly deduplicate?: boolean } = {},
): Promise<CedaWinner[]> {
  const spec = CEDA_2024_REPORTS[book];
  const layout = WINNER_LAYOUTS[book];
  if (!matchesHash(bytes, spec.sha)) {
    throw new ResultsFormatError(layout.sourceId, 'unreviewed 2024 archive');
  }
  try {
    const doc = await getDocumentProxy(new Uint8Array(bytes), { verbosity: 0 });
    if (doc.numPages !== spec.pages) {
      throw new ResultsFormatError(layout.sourceId, 'incomplete 2024 archive');
    }
    const pages: CedaCell[][] = [];
    for (let n = spec.first; n <= spec.last; n++) {
      const page = await doc.getPage(n);
      const cells: CedaCell[] = [];
      for (const item of (await page.getTextContent()).items) {
        if (!('str' in item)) continue;
        const x: unknown = item.transform[4];
        const y: unknown = item.transform[5];
        if (typeof x === 'number' && typeof y === 'number' && item.str.trim() !== '') {
          cells.push({ x, y, text: item.str.trim() });
        }
      }
      pages.push(cells);
      page.cleanup();
    }
    return extractCeda2024WinnersFromPages(book, pages, opts);
  } catch (error) {
    if (error instanceof ResultsFormatError) throw error;
    throw new ResultsFormatError(layout.sourceId, 'unreadable 2024 archive');
  }
}
