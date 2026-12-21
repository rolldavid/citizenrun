// California Elections Data Archive, city reports, table 2.1. These annual compilations establish
// which elected offices were on the ballot. They are not the Secretary of State's Statement of Vote.
// Only the six columns before the first candidate column enter the inventory.
import { getDocumentProxy } from 'unpdf';
import { downloadExport } from './store.ts';
import { ResultsFormatError } from './types.ts';
import type { ContestTally, StateResultsSource, StoredExport } from './types.ts';
import { matchesHash } from './verified-saves.ts';

export const SOURCE_IDS = ['ca-ceda-city-results'] as const;
const ID = SOURCE_IDS[0];
const ROOT = 'https://elections.cdn.sos.ca.gov/county-city-school-district-election-results';

// Only the reviewed annual editions and the general dates listed in the Secretary's statewide
// election archive. An altered edition needs a new layout, scope and continuation check first.
const reports = new Map([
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

export function reviewedCityReport(file: StoredExport): boolean {
  const report = reports.get(file.date);
  return report !== undefined && file.url === report.url && file.sha256 === report.sha;
}

type Cell = { readonly x: number; readonly y: number; readonly text: string };
const cityName = /^[A-Za-zÀ-ÿ][A-Za-zÀ-ÿ.' -]{0,79}$/u;
const numbered = /^[1-9]\d?$/u;

/** One self-contained table page. A new parent column clears the subordinate carry fields.
 * Do not infer an at-large council's seat count. Clerk, attorney and treasurer share a single
 * city-officer inventory key, so keep those offices out until the key can distinguish them. */
export function cityPage(cells: readonly Cell[], date: string): ContestTally[] {
  const report = reports.get(date);
  if (!report) throw new ResultsFormatError(ID, 'unreviewed city report date');
  const { shift } = report;
  const header = [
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
  ] as const;
  if (
    !header.every(([label, x, y]) =>
      cells.some((c) => c.text === label && Math.abs(c.x - x) < 1.6 && Math.abs(c.y - y) < 1.6),
    )
  ) {
    throw new ResultsFormatError(ID, 'unrecognised city report table header');
  }
  const lines = new Map<number, Map<number, string>>();
  for (const { x, y, text } of cells) {
    if (y >= 513 || y < 30 || x >= 348 || !text) continue;
    const column =
      x < 102
        ? 0
        : x < 138 + shift
          ? 1
          : x < 208 + shift
            ? 2
            : x < 290 + shift
              ? 3
              : x < 324
                ? 4
                : 5;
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
    if (
      day !== report.date ||
      line.get(5) !== 'Full' ||
      !cityName.test(city) ||
      !cityName.test(county)
    )
      continue;
    if (office === 'CITY COUNCIL') {
      if (seat === undefined || !numbered.test(seat)) continue;
    } else if (role !== 'MAYOR' || seat !== undefined) continue;
    rows.push({
      contestName: office,
      jurisdictionText: city + ', ' + county,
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

async function parseReport(bytes: Uint8Array, date: string): Promise<readonly ContestTally[]> {
  const report = reports.get(date);
  if (!report || !matchesHash(bytes, report.sha))
    throw new ResultsFormatError(ID, 'unreviewed city report');
  try {
    const doc = await getDocumentProxy(new Uint8Array(bytes), { verbosity: 0 });
    if (doc.numPages !== report.pages) throw new ResultsFormatError(ID, 'incomplete city report');
    const found = new Map<string, ContestTally>();
    for (let n = report.first; n <= report.last; n++) {
      const page = await doc.getPage(n);
      const cells: Cell[] = [];
      for (const item of (await page.getTextContent()).items) {
        if (!('str' in item)) continue;
        const x: unknown = item.transform[4],
          y: unknown = item.transform[5];
        if (typeof x === 'number' && typeof y === 'number' && x < 348 && item.str.trim() !== '') {
          cells.push({ x, y, text: item.str.trim() });
        }
      }
      for (const row of cityPage(cells, date)) {
        found.set(JSON.stringify([row.jurisdictionText, row.contestName, row.districtText]), row);
      }
      page.cleanup();
    }
    // The editions are immutable. Fail closed if a PDF reader change loses or adds a heading.
    if (found.size !== report.contests)
      throw new ResultsFormatError(ID, 'unexpected city contest count');
    return [...found.values()];
  } catch (error) {
    if (error instanceof ResultsFormatError) throw error;
    throw new ResultsFormatError(ID, 'unreadable city report');
  }
}

export const SOURCE: StateResultsSource = {
  id: ID,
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
      (previous && reviewedCityReport(previous) && previous.date === date)
    )
      return null;
    return downloadExport(ctx, SOURCE, {
      date,
      url: report.url,
      fileName: 'city.pdf',
      previous: null,
    });
  },
  parse: parseReport,
  async parseStored(stored, raw) {
    if (!reviewedCityReport(stored))
      throw new ResultsFormatError(ID, 'unreviewed city report location');
    return parseReport(raw, stored.date);
  },
};
