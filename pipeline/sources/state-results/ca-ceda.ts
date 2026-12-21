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

const ROOT = 'https://elections.cdn.sos.ca.gov/county-city-school-district-election-results';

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
      contests: 536,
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
      contests: 549,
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

/** One self-contained table page. A new parent column clears the subordinate carry fields.
 * Do not infer an at-large council's seat count. Clerk, attorney and treasurer share a single
 * city-officer inventory key, so keep those offices out until the key can distinguish them. */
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
    } else if (role !== 'MAYOR' || seat !== undefined) continue;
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
    parserVersion: 1,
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
