import { Readable } from 'node:stream';
import { BJurisdictionSchema } from '@citizenrun/shared';
import ExcelJS from 'exceljs';
import { describe, expect, it } from 'vitest';
import { jurisdiction, office, officeRef } from '../../bundle/testing/rows.ts';
import type { Fetcher } from '../../lib/fetch/types.ts';
import type { RunContext } from '../../lib/runner.ts';
import { directoryHolderOf, placeDirectoryRows } from '../../stages/s09-local.ts';
import { vtJusticeHoldings } from '../../stages/local/vt-justices.ts';
import type { RosterRead, StoredDirectories } from '../../stages/local/state.ts';
import { fakeFetcher, fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import { ctBooks, readCtTown, type CtBook } from './ct-towns.ts';
import { readIllinoisRegister, rockIsland } from './il-register.ts';
import { NJ_DCA, readNjMayors } from './nj-mayors.ts';
import { readScDirectory, SC_DIRECTORY, scCounties } from './sc-county.ts';
import { readSouthDakotaManual, readSouthDakotaPages, SD_MANUAL } from './sd.ts';
import { readTexasCountyCourts, TX_COURTS } from './tx-courts.ts';
import { acceptEdition, directoryRow, type DirectoryRead } from './types.ts';
import type { PdfItem } from './va.ts';
import { readVtJustices, VT_JP, VT_JP_URL, vtJusticeTermEndForQuote } from './vt-justices.ts';
import { readVtTown, vtBooks } from './vt-towns.ts';
import { readWisconsinCircuitClerks, WI_CIRCUIT_CLERKS } from './wi-circuit.ts';

const cell = (x: number, y: number, str: string): PdfItem => ({ x, y, str, width: 20 });

function streamCtx(
  day: string,
  responder: (url: string) => Buffer | Uint8Array | string,
): RunContext {
  const bucket = createMemoryBucket();
  const fetcher: Fetcher = {
    ...fakeFetcher(bucket, {}),
    async stream(req, consume) {
      const raw = responder(req.url);
      const payload = typeof raw === 'string' ? Buffer.from(raw, 'utf8') : Buffer.from(raw);
      const done = await consume(Readable.from([payload]), {
        status: 200,
        contentType: 'application/octet-stream',
        etag: null,
        lastModified: null,
        contentRange: null,
        contentLength: payload.length,
      });
      return {
        kind: 'streamed',
        bytes: payload.length,
        finalUrl: req.url,
        status: 200,
        aborted: done === 'abort',
      };
    },
  };
  return fixtureContext({ bucket, fetcher, now: new Date(`${day}T09:00:00Z`) });
}

function buildTxFixture(editionBanner: string | null) {
  const countyNames = Array.from({ length: 254 }, (_, i) => {
    const a = String.fromCharCode(65 + Math.floor(i / 26));
    const b = String.fromCharCode(65 + (i % 26));
    return `Sample${a}${b}`;
  });
  const banner = editionBanner ? [cell(100, 760, editionBanner)] : [];
  const personnelPages: PdfItem[][] = [
    [
      ...banner,
      ...countyNames.flatMap((c, i) => {
        const baseY = 10000 - i * 35;
        return [
          cell(220, baseY + 22, c),
          cell(220, baseY, `County Seat: ${c}`),
          cell(35, baseY - 10, 'County Court'),
          cell(184, baseY - 10, 'Alex Sample'),
          cell(35, baseY - 20, 'County Clerk'),
          cell(184, baseY - 20, 'Avery Example'),
          cell(35, baseY - 30, 'District Clerk'),
          cell(184, baseY - 30, 'Riley Fixture'),
        ];
      }),
    ],
  ];
  const clerkPages: PdfItem[][] = [
    [
      ...banner,
      ...countyNames.flatMap((c, i) => [
        cell(54, 10000 - i * 10, 'Example, Avery'),
        cell(156, 10000 - i * 10, `Co Clk, ${c}`),
        cell(342, 10000 - i * 10, 'Fixture, Riley'),
        cell(444, 10000 - i * 10, `Dist Clk, ${c}`),
      ]),
    ],
  ];
  const sosHtml = (role: 'County Judge' | 'County Clerk', pageNum: number) => {
    const badge = role === 'County Judge' ? 'County judge' : 'County clerk';
    const slice = countyNames.slice(pageNum * 50, pageNum === 5 ? 254 : (pageNum + 1) * 50);
    const holder = role === 'County Judge' ? 'Alex Sample' : 'Avery Example';
    return (
      `<h1>Election Officials, Voter Registrars, and Office Holders</h1><select><option value="${badge}">${badge} (254)</option></select>` +
      slice
        .map(
          (c) =>
            `<div class="election-official-page"><div class="card"><div class="ctop"><span class="badge">${badge}</span></div><h3 class="official-county">${c} County</h3><p class="official-name">${holder}</p><div class="official-title">${role}</div></div></div>`,
        )
        .join('')
    );
  };
  return { personnelPages, clerkPages, sosHtml };
}

function buildWiHtml(updatedBanner: string) {
  const pairs = Array.from({ length: 72 }, (_, i): [string, string] => [
    ['Adams', 'Kewaunee', 'Monroe'][i] ??
      'Sample' + String.fromCharCode(65 + Math.floor(i / 26), 65 + (i % 26)),
    'Sample, Taylor',
  ]);
  return (
    `<h1>Circuit courts</h1><h2>Clerk contact information</h2><p>${updatedBanner}</p>` +
    '<table><thead><tr><th>County</th><th>Clerk</th><th>Contact</th></tr></thead><tbody>' +
    pairs
      .map(([county, name]) => `<tr><td>${county}</td><td>${name}</td><td>Office Contact</td></tr>`)
      .join('') +
    '</tbody></table>'
  );
}

function buildCtPages(book: CtBook, stamp: string): PdfItem[][] {
  const all: PdfItem[][] = Array.from({ length: book.pages }, () => []);
  all[0] = [cell(20, 713, 'State of Connecticut'), cell(20, 569, book.header), cell(20, 54, stamp)];
  for (let i = 0; i < 169; i++) {
    const town = 'Sample ' + String.fromCharCode(65 + Math.floor(i / 13), 65 + (i % 13));
    const body = all[1 + (i % (book.pages - 1))];
    body?.push(cell(32, 501, 'Avery Example'), cell(32, 491, `${town} (D) ${book.title} Re-e`));
    if (book.size === 2) {
      body?.push(
        cell(331, 501, 'Parker Fixture'),
        cell(331, 490, `${town} (R) Registrar Of Voters Appo`),
      );
    }
  }
  return all;
}

function buildVtSelectboardPages(updateLine: string): PdfItem[][] {
  const persons = ['Avery Sample', 'Parker Fixture', 'Casey Example'];
  const data: PdfItem[][] = Array.from({ length: 12 }, (_, index) => {
    const y = index === 0 ? 552 : 587;
    return [
      cell(44, y, 'Town/City'),
      cell(107, y, 'Legislative Body'),
      cell(238, y, 'Position'),
      cell(322, y, 'First Name'),
      cell(372, y, 'Last Name'),
    ];
  });
  data[0]?.unshift(
    cell(44, 585, 'Vermont Selectboard Members'),
    cell(44, 578, 'Vermont Secretary of State - Elections Division'),
    cell(44, 572, updateLine),
  );
  for (let i = 0; i < 792; i++) {
    const [first, last] = (persons[i % 3] ?? '').split(' ');
    const y = 516 - (i % 66) * 7;
    data[Math.floor(i / 66)]?.push(
      cell(44, y, i < 3 ? 'Example' : 'Other'),
      cell(107, y, 'Selectboard'),
      cell(238, y, i % 3 === 0 ? 'Chair' : 'Member'),
      cell(322, y, first ?? ''),
      cell(372, y, last ?? ''),
    );
  }
  return data;
}

async function buildVtOfficerWorkbook(
  role: 'Town Clerk' | 'Treasurer',
  updateLine: string,
): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Roster');
  const title =
    role === 'Town Clerk'
      ? "Vermont Town Clerks' Contact Information"
      : "Vermont Town Treasurers' Contact Information";
  ws.addRow([title]);
  ws.addRow(['Vermont Secretary of State - Elections Division']);
  ws.addRow([updateLine]);
  ws.addRow([]);
  ws.addRow(['County', 'Town Name', 'Title', 'First Name', 'Last Name']);
  ws.addRow(['Addison', 'Example', role, 'River', 'Test']);
  for (let i = 0; i < 246; i++) {
    ws.addRow(['Addison', `City ${String(i)}`, 'City Clerk', 'Taylor', 'Sample']);
  }
  const arrayBuffer = await wb.xlsx.writeBuffer();
  return Buffer.from(arrayBuffer);
}

function buildVtJusticePages(opts: {
  readonly updated: string;
  readonly heading: string;
  readonly shorehamNames?: readonly string[];
}): PdfItem[][] {
  const header = [
    cell(22, 579, 'Last Updated:'),
    cell(60, 579, opts.updated),
    cell(261, 558, opts.heading),
    cell(24, 542, 'COUNTY'),
    cell(60, 542, 'TOWN'),
    cell(125, 542, 'NAME'),
  ];
  const shoreham = opts.shorehamNames ?? ['Avery Sample', 'Robin Example'];
  const fullPages: PdfItem[][] = Array.from({ length: 43 }, () => [...header]);
  fullPages[0]?.push(cell(23, 533, 'Addison'), cell(60, 533, 'Shoreham'));
  shoreham.forEach((name, idx) => {
    fullPages[0]?.push(cell(125, 533 - idx * 12, name));
  });
  for (let t = 0; t < 247; t++) {
    const targetPage = fullPages[1 + (t % 42)];
    const namesForTown = t < 167 ? 8 : 7;
    const startY = 530 - Math.floor(t / 42) * 80;
    for (let k = 0; k < namesForTown; k++) {
      const y = startY - k * 8;
      if (k === 0) {
        targetPage?.push(cell(23, y, 'Orange'), cell(60, y, `SampleTown${String(t)}`));
      }
      targetPage?.push(cell(125, y, `Alex Person${String(k)}`));
    }
  }
  return fullPages;
}

function buildSdPages(opts: {
  readonly editionTitle: string;
  readonly totalPages?: number;
  readonly startPageIndex?: number;
}): PdfItem[][] {
  const totalPages = opts.totalPages ?? 388;
  const start = opts.startPageIndex ?? 324;
  const doc: PdfItem[][] = Array.from({ length: totalPages }, () => []);
  doc[0] = [cell(100, 600, opts.editionTitle)];
  doc[start] = [
    cell(153, 566, 'County Officials'),
    cell(87, 544, 'Aurora County'),
    cell(36, 488, 'Auditor:'),
    cell(70, 488, 'Alex Example'),
    cell(284, 544, 'Fixture County'),
    cell(234, 488, 'Sheriff:'),
    cell(266, 488, 'Jordan Example, Jr.'),
    cell(87, 423, 'Todd County'),
    cell(36, 368, 'Auditor:'),
    cell(70, 368, 'Taylor Example'),
  ];
  for (let i = 0; i < 62; i++) {
    const left = i % 8 < 4 ? 36 : 234;
    const county =
      'Sample' + String.fromCharCode(65 + Math.floor(i / 26), 65 + (i % 26)) + ' County';
    const y = 575 - 120 * (i % 4);
    doc[start + 1 + Math.floor(i / 8)]?.push(
      cell(left + 45, y, county),
      cell(left, y - 45, 'Coroner:'),
      cell(left + 37, y - 45, 'Alex Sample'),
    );
  }
  doc[start + 8]?.push(
    cell(285, 333, 'Ziebach County'),
    cell(234, 288, 'Treasurer:'),
    cell(275, 288, 'Robin Sample'),
  );
  return doc;
}

function buildScFixture(coverBanner: string) {
  const pages: PdfItem[][] = [[cell(100, 650, coverBanner)]];
  const htmlByUrl = new Map<string, string>();
  scCounties.forEach((area, i) => {
    const first = 'Sample' + String.fromCharCode(65 + Math.floor(i / 26), 65 + (i % 26));
    const person = `${first} Example`;
    pages.push([cell(60, 761, area), cell(60, 600, person), cell(168, 600, 'Auditor')]);
    const url =
      'https://www.sccounties.org/county/' + area.toLowerCase().replace(' ', '-') + '/directory';
    htmlByUrl.set(
      url,
      `<link rel="canonical" href="${url}"><main><h1>${area}</h1><table><tr><th>Name</th><th>Position</th><th>Phone</th><th>Address</th></tr><tr><td>${person}</td><td>Auditor</td><td>n/a</td><td>n/a</td></tr></table></main>`,
    );
  });
  return { pages, htmlByUrl };
}

function buildIlPages(printedDate: string): PdfItem[][] {
  const frame = [
    cell(30, 19, 'ROCK ISLAND COUNTY - ELECTED OFFICIALS BY JURISDICTION'),
    cell(591, 19, printedDate),
  ];
  const people = ['Taylor Sample', 'River Example', 'Terry Fixture', 'Quinn Test'];
  const columns = [325, 389, 453, 517];
  const panel = [
    cell(55, 19, 'Example Twp'),
    cell(325, 32, 'Trustee'),
    ...columns.flatMap((x, i) => [
      cell(x + 12, 45, people[i] ?? ''),
      cell(x + 31, 286, 'Elected'),
      cell(x + 49, 286, 'Term Up:'),
      cell(x + 31, 314, '04/01/2025'),
      cell(x + 50, 314, '2029'),
    ]),
  ];
  return Array.from({ length: 49 }, (_, idx) => (idx === 0 ? [...frame, ...panel] : [...frame]));
}

function buildNjPayloads(rowsUpdatedAt: number) {
  const meta = JSON.stringify({
    id: 'gkt3-i954',
    attribution: 'NJ Department of Community Affairs',
    rowsUpdatedAt,
  });
  const rows: Record<string, unknown>[] = [
    {
      dlgs_muni_code: '432',
      muni_name: 'Stratford Borough',
      county: 'Camden',
      state: 'NJ',
      mayor_name: 'Avery Sample',
      term_start: '2023-01-01T00:00:00.000',
      term_end: '2026-12-31T00:00:00.000',
      form: 'Borough',
    },
  ];
  let next = 101;
  while (rows.length < 564) {
    const code = String(next);
    next += 1;
    if (code === '432') continue;
    const countyIdx = Math.floor(Number(code) / 100);
    if (countyIdx < 1 || countyIdx > 21) {
      next = (countyIdx + 1) * 100 + 1;
      continue;
    }
    rows.push({
      dlgs_muni_code: code,
      muni_name: `Filler ${code} Township`,
      county: 'Atlantic',
      state: 'NJ',
      mayor_name: 'Placeholder Name',
      term_start: '2026-01-01T00:00:00.000',
      term_end: '2026-12-31T00:00:00.000',
    });
  }
  return { meta, data: JSON.stringify(rows) };
}

describe('acceptEdition shared shape-and-date helper', () => {
  const sampleRow = (unitName: string, title: string, full: string) =>
    directoryRow({
      directory: 'sample-book',
      unit: { state: 'SD', kind: 'county', name: unitName, county: null },
      officeTitle: title,
      holder: {
        full,
        first: full.split(' ')[0] ?? null,
        middle: null,
        last: full.split(' ')[1] ?? null,
        suffix: null,
        nickname: null,
      },
      sourceUrl: 'https://example.gov/book.pdf',
      quote: `${unitName} ${title} ${full}`,
      readOn: '2027-01-10',
    });

  it('accepts forward-moving editions within shape bounds and refuses stale, future, or malformed editions', () => {
    const rows = [
      sampleRow('Alpha County', 'Auditor', 'Avery Sample'),
      sampleRow('Beta County', 'Auditor', 'Robin Example'),
    ];
    expect(
      acceptEdition({
        today: '2027-01-10',
        editionDate: '2027-01-05',
        minEditionDate: '2026-06-01',
        requireEditionDate: true,
        rows,
        rowCount: 95,
        expectedRowCount: 100,
        requiredUnits: ['Alpha County', 'Beta County'],
        knownOfficeTitles: new Set(['Auditor']),
      }),
    ).toEqual({ ok: true, editionDate: '2027-01-05', rowCount: 95 });

    // Refuses older edition
    expect(
      acceptEdition({
        today: '2027-01-10',
        editionDate: '2026-05-31',
        minEditionDate: '2026-06-01',
        requireEditionDate: true,
        rows,
      }),
    ).toMatchObject({ ok: false, reason: 'stale_edition' });

    // Refuses future edition
    expect(
      acceptEdition({
        today: '2027-01-10',
        editionDate: '2027-01-11',
        minEditionDate: '2026-06-01',
      }),
    ).toMatchObject({ ok: false, reason: 'future_edition' });

    // Refuses row count outside ±10%
    expect(
      acceptEdition({
        today: '2027-01-10',
        rowCount: 89,
        expectedRowCount: 100,
      }),
    ).toMatchObject({ ok: false, reason: 'row_count_out_of_range' });

    // Refuses missing required unit and unknown office title
    expect(
      acceptEdition({
        today: '2027-01-10',
        rows,
        requiredUnits: ['Gamma County'],
      }),
    ).toMatchObject({ ok: false, reason: 'missing_units' });
    expect(
      acceptEdition({
        today: '2027-01-10',
        rows,
        knownOfficeTitles: new Set(['Sheriff']),
      }),
    ).toMatchObject({ ok: false, reason: 'unknown_office_title' });

    // Refuses duplicate person on the same bench
    expect(
      acceptEdition({
        today: '2027-01-10',
        rows: [
          sampleRow('Alpha County', 'Auditor', 'Avery Sample'),
          sampleRow('Alpha County', 'Auditor', 'Avery Sample'),
        ],
      }),
    ).toMatchObject({ ok: false, reason: 'duplicate_bench_name' });

    // Guards >40% name swing outside a turnover month unless confirmed by a second read
    const previous = new Set([
      'Alpha County|Auditor|avery|sample',
      'Beta County|Auditor|robin|example',
    ]);
    const swapped = [
      sampleRow('Alpha County', 'Auditor', 'Casey New'),
      sampleRow('Beta County', 'Auditor', 'Jordan New'),
    ];
    expect(
      acceptEdition({
        today: '2027-05-10',
        rows: swapped,
        previousHolders: previous,
        inTurnoverMonth: false,
      }),
    ).toMatchObject({ ok: false, reason: 'awaiting_second_read' });
    expect(
      acceptEdition({
        today: '2027-01-10',
        rows: swapped,
        previousHolders: previous,
        inTurnoverMonth: true,
      }),
    ).toMatchObject({ ok: true });
    expect(
      acceptEdition({
        today: '2027-05-11',
        rows: swapped,
        previousHolders: previous,
        inTurnoverMonth: false,
        confirmedSecondRead: true,
      }),
    ).toMatchObject({ ok: true });
  });
});

type DrillCase = {
  readonly name: string;
  readonly runBase: () => Promise<DirectoryRead>;
  readonly runOneByteChanged: () => Promise<DirectoryRead>;
  readonly runOlderEdition: () => Promise<DirectoryRead>;
};

const DRILL_CASES: readonly DrillCase[] = [
  {
    name: TX_COURTS,
    async runBase() {
      const fx = buildTxFixture('May 1, 2026');
      const ctx = streamCtx('2027-01-05', (url) => {
        if (url.endsWith('personnel-by-county.pdf')) return '%PDF-tx-personnel';
        if (url.endsWith('district-county-clerks.pdf')) return '%PDF-tx-clerks';
        const u = new URL(url);
        return fx.sosHtml(
          u.searchParams.get('role') === 'County judge' ? 'County Judge' : 'County Clerk',
          Number(u.searchParams.get('page')),
        );
      });
      return readTexasCountyCourts(ctx, (bytes) =>
        Promise.resolve(
          Buffer.from(bytes).toString('utf8').startsWith('%PDF-tx-clerks')
            ? fx.clerkPages
            : fx.personnelPages,
        ),
      );
    },
    async runOneByteChanged() {
      const fx = buildTxFixture('May 1, 2026');
      const ctx = streamCtx('2027-01-05', (url) => {
        if (url.endsWith('personnel-by-county.pdf')) return '%PDF-tx-personnel\n';
        if (url.endsWith('district-county-clerks.pdf')) return '%PDF-tx-clerks\n';
        const u = new URL(url);
        return fx.sosHtml(
          u.searchParams.get('role') === 'County judge' ? 'County Judge' : 'County Clerk',
          Number(u.searchParams.get('page')),
        );
      });
      return readTexasCountyCourts(ctx, (bytes) =>
        Promise.resolve(
          Buffer.from(bytes).toString('utf8').startsWith('%PDF-tx-clerks')
            ? fx.clerkPages
            : fx.personnelPages,
        ),
      );
    },
    async runOlderEdition() {
      const fx = buildTxFixture('May 1, 2025');
      const ctx = streamCtx('2027-01-05', (url) => {
        if (url.endsWith('personnel-by-county.pdf')) return '%PDF-tx-personnel';
        if (url.endsWith('district-county-clerks.pdf')) return '%PDF-tx-clerks';
        const u = new URL(url);
        return fx.sosHtml(
          u.searchParams.get('role') === 'County judge' ? 'County Judge' : 'County Clerk',
          Number(u.searchParams.get('page')),
        );
      });
      return readTexasCountyCourts(ctx, (bytes) =>
        Promise.resolve(
          Buffer.from(bytes).toString('utf8').startsWith('%PDF-tx-clerks')
            ? fx.clerkPages
            : fx.personnelPages,
        ),
      );
    },
  },
  {
    name: WI_CIRCUIT_CLERKS.key,
    async runBase() {
      const bucket = createMemoryBucket();
      const fetcher = fakeFetcher(bucket, {
        [WI_CIRCUIT_CLERKS.url]: {
          body: buildWiHtml('Last updated: November 16, 2026'),
          contentType: 'text/html',
        },
      });
      return readWisconsinCircuitClerks(
        fixtureContext({ bucket, fetcher, now: new Date('2027-01-05T12:00:00Z') }),
      );
    },
    async runOneByteChanged() {
      const bucket = createMemoryBucket();
      const fetcher = fakeFetcher(bucket, {
        [WI_CIRCUIT_CLERKS.url]: {
          body: buildWiHtml('Last updated: November 16, 2026') + '\n',
          contentType: 'text/html',
        },
      });
      return readWisconsinCircuitClerks(
        fixtureContext({ bucket, fetcher, now: new Date('2027-01-05T12:00:00Z') }),
      );
    },
    async runOlderEdition() {
      const bucket = createMemoryBucket();
      const fetcher = fakeFetcher(bucket, {
        [WI_CIRCUIT_CLERKS.url]: {
          body: buildWiHtml('Last updated: October 1, 2026'),
          contentType: 'text/html',
        },
      });
      return readWisconsinCircuitClerks(
        fixtureContext({ bucket, fetcher, now: new Date('2027-01-05T12:00:00Z') }),
      );
    },
  },
  ...ctBooks.map((book): DrillCase => ({
    name: book.key,
    runBase() {
      return readCtTown(
        streamCtx('2027-01-07', () => '%PDF-ct'),
        book,
        () => Promise.resolve(buildCtPages(book, book.stamp)),
      );
    },
    runOneByteChanged() {
      return readCtTown(
        streamCtx('2027-01-07', () => '%PDF-ct\n'),
        book,
        () => Promise.resolve(buildCtPages(book, book.stamp)),
      );
    },
    runOlderEdition() {
      return readCtTown(
        streamCtx('2027-01-07', () => '%PDF-ct-old'),
        book,
        () => Promise.resolve(buildCtPages(book, 'Monday, September 22, 2025 at 12:17:22 PM')),
      );
    },
  })),
  {
    name: vtBooks[0].key,
    runBase() {
      return readVtTown(
        streamCtx('2027-03-10', () => '%PDF-vt-sb'),
        vtBooks[0],
        () => Promise.resolve(buildVtSelectboardPages(vtBooks[0].update)),
      );
    },
    runOneByteChanged() {
      return readVtTown(
        streamCtx('2027-03-10', () => '%PDF-vt-sb\n'),
        vtBooks[0],
        () => Promise.resolve(buildVtSelectboardPages(vtBooks[0].update)),
      );
    },
    runOlderEdition() {
      return readVtTown(
        streamCtx('2027-03-10', () => '%PDF-vt-sb-old'),
        vtBooks[0],
        () => Promise.resolve(buildVtSelectboardPages('Last Updated: June 5, 2025')),
      );
    },
  },
  ...([vtBooks[1], vtBooks[2]] as const).map((book): DrillCase => ({
    name: book.key,
    async runBase() {
      const buf = await buildVtOfficerWorkbook(book.role, book.update);
      return readVtTown(
        streamCtx('2027-03-10', () => buf),
        book,
      );
    },
    async runOneByteChanged() {
      const buf = await buildVtOfficerWorkbook(book.role, book.update);
      // Append one harmless trailing byte to the ZIP/XLSX container to alter its SHA-256.
      const changed = Buffer.concat([buf, Buffer.from([0x0a])]);
      return readVtTown(
        streamCtx('2027-03-10', () => changed),
        book,
      );
    },
    async runOlderEdition() {
      const oldBuf = await buildVtOfficerWorkbook(book.role, 'Last Updated: January 1, 2026');
      return readVtTown(
        streamCtx('2027-03-10', () => oldBuf),
        book,
      );
    },
  })),
  {
    name: VT_JP,
    runBase() {
      return readVtJustices(
        streamCtx('2027-02-02', () => '%PDF-vt-jp'),
        () =>
          Promise.resolve(
            buildVtJusticePages({
              updated: '2/1/2027',
              heading: '2027 - 2028 VERMONT JUSTICES OF THE PEACE',
            }),
          ),
      );
    },
    runOneByteChanged() {
      return readVtJustices(
        streamCtx('2027-02-02', () => '%PDF-vt-jp\n'),
        () =>
          Promise.resolve(
            buildVtJusticePages({
              updated: '2/1/2027',
              heading: '2027 - 2028 VERMONT JUSTICES OF THE PEACE',
            }),
          ),
      );
    },
    runOlderEdition() {
      return readVtJustices(
        streamCtx('2027-02-02', () => '%PDF-vt-jp-old'),
        () =>
          Promise.resolve(
            buildVtJusticePages({
              updated: '12/4/2024',
              heading: '2023 - 2024 VERMONT JUSTICES OF THE PEACE',
            }),
          ),
      );
    },
  },
  {
    name: SD_MANUAL.key,
    runBase() {
      const pages = buildSdPages({ editionTitle: '2025 South Dakota Legislative Manual' });
      const ctx = {
        today: '2026-12-20',
        log: { info: () => undefined, warn: () => undefined },
        fetcher: {
          fetch: () =>
            Promise.resolve({ kind: 'ok', finalUrl: SD_MANUAL.url, cacheKey: 'fixture' }),
        },
        bucket: { getBytes: () => Promise.resolve(new TextEncoder().encode('%PDF-sd')) },
      } as unknown as RunContext;
      return readSouthDakotaManual(ctx, () => Promise.resolve(pages));
    },
    runOneByteChanged() {
      const pages = buildSdPages({ editionTitle: '2025 South Dakota Legislative Manual' });
      const ctx = {
        today: '2026-12-20',
        log: { info: () => undefined, warn: () => undefined },
        fetcher: {
          fetch: () =>
            Promise.resolve({ kind: 'ok', finalUrl: SD_MANUAL.url, cacheKey: 'fixture' }),
        },
        bucket: { getBytes: () => Promise.resolve(new TextEncoder().encode('%PDF-sd\n')) },
      } as unknown as RunContext;
      return readSouthDakotaManual(ctx, () => Promise.resolve(pages));
    },
    runOlderEdition() {
      const pages = buildSdPages({ editionTitle: '2023 South Dakota Legislative Manual' });
      const ctx = {
        today: '2026-12-20',
        log: { info: () => undefined, warn: () => undefined },
        fetcher: {
          fetch: () =>
            Promise.resolve({ kind: 'ok', finalUrl: SD_MANUAL.url, cacheKey: 'fixture' }),
        },
        bucket: { getBytes: () => Promise.resolve(new TextEncoder().encode('%PDF-sd-2023')) },
      } as unknown as RunContext;
      return readSouthDakotaManual(ctx, () => Promise.resolve(pages));
    },
  },
  {
    name: SC_DIRECTORY.key,
    runBase() {
      const fx = buildScFixture('2026 Directory of County Officials');
      const ctx = streamCtx('2026-12-20', (url) =>
        url === SC_DIRECTORY.pdf ? '%PDF-sc' : (fx.htmlByUrl.get(url) ?? ''),
      );
      return readScDirectory(ctx, () => Promise.resolve(fx.pages));
    },
    runOneByteChanged() {
      const fx = buildScFixture('2026 Directory of County Officials');
      const ctx = streamCtx('2026-12-20', (url) =>
        url === SC_DIRECTORY.pdf ? '%PDF-sc\n' : (fx.htmlByUrl.get(url) ?? ''),
      );
      return readScDirectory(ctx, () => Promise.resolve(fx.pages));
    },
    runOlderEdition() {
      const fx = buildScFixture('2024 Directory of County Officials');
      const ctx = streamCtx('2026-12-20', (url) =>
        url === SC_DIRECTORY.pdf ? '%PDF-sc-2024' : (fx.htmlByUrl.get(url) ?? ''),
      );
      return readScDirectory(ctx, () => Promise.resolve(fx.pages));
    },
  },
  {
    name: rockIsland.key,
    runBase() {
      const pages = buildIlPages('8/28/2026');
      return readIllinoisRegister(
        streamCtx('2026-12-21', () => '%PDF-il'),
        rockIsland,
        () => Promise.resolve(pages),
      );
    },
    runOneByteChanged() {
      const pages = buildIlPages('8/28/2026');
      return readIllinoisRegister(
        streamCtx('2026-12-21', () => '%PDF-il\n'),
        rockIsland,
        () => Promise.resolve(pages),
      );
    },
    runOlderEdition() {
      const pages = buildIlPages('8/28/2025');
      return readIllinoisRegister(
        streamCtx('2026-12-21', () => '%PDF-il-old'),
        rockIsland,
        () => Promise.resolve(pages),
      );
    },
  },
  {
    name: NJ_DCA,
    runBase() {
      const updated = Math.floor(Date.parse('2026-07-21T12:00:00Z') / 1000);
      const fx = buildNjPayloads(updated);
      const ctx = streamCtx('2026-12-20', (url) =>
        url.includes('/api/views/') ? fx.meta : fx.data,
      );
      return readNjMayors(ctx);
    },
    runOneByteChanged() {
      const updated = Math.floor(Date.parse('2026-07-21T12:00:00Z') / 1000);
      const fx = buildNjPayloads(updated);
      const ctx = streamCtx('2026-12-20', (url) =>
        url.includes('/api/views/') ? fx.meta : fx.data + '\n',
      );
      return readNjMayors(ctx);
    },
    runOlderEdition() {
      const older = Math.floor(Date.parse('2026-07-20T12:00:00Z') / 1000);
      const fx = buildNjPayloads(older);
      const ctx = streamCtx('2026-12-20', (url) =>
        url.includes('/api/views/') ? fx.meta : fx.data,
      );
      return readNjMayors(ctx);
    },
  },
];

describe('State-book edition drill: 1-byte change passes, older edition refused', () => {
  it.each(DRILL_CASES)(
    '$name passes with one byte changed and refuses an older edition',
    async (drill) => {
      const base = await drill.runBase();
      expect(base.kind).toBe('ok');
      const changed = await drill.runOneByteChanged();
      expect(changed.kind).toBe('ok');
      if (base.kind === 'ok' && changed.kind === 'ok') {
        expect(changed.rows.length).toBeGreaterThan(0);
        expect(changed.rows).toEqual(base.rows);
      }
      const older = await drill.runOlderEdition();
      expect(older.kind).toBe('format');
    },
  );
});

describe('Heading-based South Dakota parsing and Vermont Feb 2 justice turnover', () => {
  it('reads and places South Dakota county officials when page numbers shift outside 325-333', () => {
    const shiftedPages = buildSdPages({
      editionTitle: '2025 South Dakota Legislative Manual',
      totalPages: 410,
      startPageIndex: 339,
    });
    const read = readSouthDakotaPages(shiftedPages, '2026-12-20');
    expect(read.kind).toBe('ok');
    if (read.kind !== 'ok') return;
    const aurora = read.rows.find(
      (r) => r.unit.name === 'Aurora County' && r.officeTitle === 'Auditor',
    );
    expect(aurora?.sourceUrl).toBe(`${SD_MANUAL.url}#page=340`);
    const saved = aurora ? directoryHolderOf(aurora) : null;
    expect(saved).not.toBeNull();
    if (!saved) return;

    const unit = BJurisdictionSchema.parse({
      state: 'SD',
      kind: 'county',
      name: 'Aurora County',
      source_key: 'census:990001',
      census_id: '990001',
      parent_key: null,
      population: null,
      website: null,
      timezone: null,
      budget_cents: null,
      budget_year: null,
      census_active: true,
      label_lng: null,
      label_lat: null,
      field_meta: {},
    });
    const seat = {
      slug: 'sd-aurora-auditor',
      jurisdictionKey: unit.source_key,
      officeTypeId: 'county-row-other',
      seats: 1,
      label: null,
    };
    const placed = placeDirectoryRows({
      units: [unit],
      rows: [saved],
      offices: [seat],
      records: new Map([[seat.slug, { title: 'Aurora County Auditor', placeholder: false }]]),
      checkedAt: '2026-12-20T09:00:00Z',
      today: '2026-12-20',
    });
    expect(placed.holdings.map((h) => h.officeKey)).toEqual([seat.slug]);
  });

  it('shows Vermont justices of the new 2027-2028 term on 2 February 2027 and refuses expired 2025-2026 rows', async () => {
    const feb2 = '2027-02-02';
    const newNames = [
      'Avery Sample',
      'Robin Example',
      'Casey Fixture',
      'Parker Tester',
      'Quinn North',
    ];
    const newRead = await readVtJustices(
      streamCtx(feb2, () => '%PDF-vt-jp-2027'),
      () =>
        Promise.resolve(
          buildVtJusticePages({
            updated: '2/1/2027',
            heading: '2027 - 2028 VERMONT JUSTICES OF THE PEACE',
            shorehamNames: newNames,
          }),
        ),
    );
    expect(newRead.kind).toBe('ok');
    if (newRead.kind !== 'ok') return;
    expect(newRead.rows.map((r) => r.holder?.full)).toEqual(newNames);
    expect(newRead.rows[0]?.asOf).toBe('2027-02-01');
    expect(vtJusticeTermEndForQuote(newRead.rows[0]?.quote)).toBe('2029-01-31');

    // On 2 February 2027 (within the one-year reader floor), the 2025-2026 edition still reads with
    // its 2027-01-31 term end so derivation retires it; past the one-year floor it is refused.
    const expiredRead = await readVtJustices(
      streamCtx(feb2, () => '%PDF-vt-jp-2025'),
      () =>
        Promise.resolve(
          buildVtJusticePages({
            updated: '12/4/2025',
            heading: '2025 - 2026 VERMONT JUSTICES OF THE PEACE',
          }),
        ),
    );
    expect(expiredRead.kind).toBe('ok');
    if (expiredRead.kind === 'ok') {
      expect(vtJusticeTermEndForQuote(expiredRead.rows[0]?.quote)).toBe('2027-01-31');
    }
    const staleRead = await readVtJustices(
      streamCtx('2028-02-01', () => '%PDF-vt-jp-2025'),
      () =>
        Promise.resolve(
          buildVtJusticePages({
            updated: '12/4/2025',
            heading: '2025 - 2026 VERMONT JUSTICES OF THE PEACE',
          }),
        ),
    );
    expect(staleRead.kind).toBe('format');

    // Placement seats all 5 new-term Shoreham justices on 2 February 2027.
    const unit = jurisdiction('census:5000165050', {
      name: 'Shoreham town',
      kind: 'township',
      state: 'VT',
      population: 1260,
      census_active: true,
    });
    const shape = {
      jurisdiction_key: unit.source_key,
      district_key: 'tiger:cousub:5000165050',
      office_type_id: 'trial-judge',
      seats: 7,
      body_size: 7,
      partisan: true,
      term_years: 2,
    };
    const o = office('vt-justice', { ...shape, title: 'Justice of the peace, Shoreham town' });
    const ref = officeRef(o.slug, {
      ...shape,
      template_key: 'justices-of-the-peace-town-1000',
      jurisdiction_kind: 'township',
      county_geoid: '50001',
      schedule: 'vt_court_jp',
      track_set: 'vt_court_jp',
      population: 1260,
      template_seats: 7,
    });
    const rows = newRead.rows.map(directoryHolderOf).filter((r) => r !== null);
    const read: RosterRead<StoredDirectories> = {
      state: 'VT',
      source: 'directories',
      read_at: `${feb2}T09:00:00.000Z`,
      read_on: feb2,
      payload: { rows, outcomes: { [VT_JP]: 'ok' } },
    };
    const holdings = vtJusticeHoldings({
      read,
      units: [unit],
      refs: [ref],
      records: new Map([[o.slug, o]]),
      today: feb2,
      blocked: new Set<string>(),
    });
    expect(holdings.map((h) => h.name)).toEqual(newNames);
    expect(holdings.every((h) => h.proof.source_url === VT_JP_URL)).toBe(true);
  });

  it('lapses 2026 held Wisconsin counties once a post-turnover dated edition arrives', async () => {
    const bucket = createMemoryBucket();
    const fetcher = fakeFetcher(bucket, {
      [WI_CIRCUIT_CLERKS.url]: {
        body: buildWiHtml('Last updated: January 5, 2027'),
        contentType: 'text/html',
      },
    });
    const read = await readWisconsinCircuitClerks(
      fixtureContext({ bucket, fetcher, now: new Date('2027-01-05T12:00:00Z') }),
    );
    expect(read.kind).toBe('ok');
    if (read.kind !== 'ok') return;
    expect(read.rows).toHaveLength(72);
    expect(read.rows.some((r) => r.unit.name === 'Kewaunee County')).toBe(true);
    expect(read.rows.some((r) => r.unit.name === 'Monroe County')).toBe(true);
  });
});
