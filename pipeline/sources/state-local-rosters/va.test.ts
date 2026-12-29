import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { fakeFetcher, fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import { readSavedSample } from '../../testing/saved-sample.ts';
import {
  VA_SCHEDULES_PAGE,
  VA_SCHEDULE_KINDS,
  findSchedules,
  pdfItems,
  readVirginiaSchedules,
  scheduleFacts,
  scheduleRows,
} from './va.ts';
import type { PdfItem, ScheduleKind } from './va.ts';
import type { DirectoryRow } from './types.ts';

const DIR = join(import.meta.dirname, '..', '__fixtures__', 'state-local-rosters', 'va');
const NOW = new Date('2026-12-14T16:00:00.000Z');
const BASE = 'https://www.elections.virginia.gov/media/boardpapers/calendar/';
const SOURCE = { sourceUrl: `${BASE}x.pdf`, readOn: '2026-12-14' };

async function saved(name: string): Promise<Uint8Array> {
  return (await readSavedSample(join(DIR, name))).bytes;
}

function kind(link: string): ScheduleKind {
  const found = VA_SCHEDULE_KINDS.find((k) => k.link === link);
  if (found === undefined) throw new Error(`no schedule kind ${link}`);
  return found;
}

/** The saved text pieces of a schedule whose PDF is kept only as an excerpt. */
async function savedItems(name: string): Promise<PdfItem[][]> {
  const json = Buffer.from(await saved(`${name}.items.json`)).toString('utf8');
  return (JSON.parse(json) as { pages: PdfItem[][] }).pages;
}

function rowsOf(pages: readonly PdfItem[][], link: string): DirectoryRow[] {
  const { facts, month } = scheduleFacts(pages);
  return scheduleRows(facts, kind(link), month, SOURCE);
}

function find(
  rows: readonly DirectoryRow[],
  unit: string,
  office: string,
  seat: string | null = null,
) {
  return rows.find(
    (row) => row.unit.name === unit && row.officeTitle === office && row.seat === seat,
  );
}

describe('findSchedules', () => {
  it('finds every local schedule the page links, and nothing else', async () => {
    const html = Buffer.from(await saved('calendars-schedules.html')).toString('utf8');
    const found = findSchedules(html);
    expect(found.map((s) => [s.kind.link, s.url])).toEqual([
      ['Board of Supervisors', `${BASE}2027_2031CountyBOS.pdf`],
      ['City Council', `${BASE}CityCncl26-31-November.pdf`],
      ['Town Council', `${BASE}TC26_31_November.pdf`],
      ['County School Board', `${BASE}2027_2031CountySchoolBoard.pdf`],
      ['City School Board', `${BASE}CITY-SCHOOL-BOARD-ELECTIONS.pdf`],
      ['Town School Board Schedule', `${BASE}Skl_sb-twn26-30.pdf`],
      ['Soil and Water Directors', `${BASE}SWCD_27_39.pdf`],
    ]);
  });
});

describe('the city council schedule', () => {
  let parsed: Promise<DirectoryRow[]> | null = null;
  const rows = (): Promise<DirectoryRow[]> => {
    parsed ??= saved('CityCncl26-31-November.pdf')
      .then(pdfItems)
      .then((pages) => rowsOf(pages, 'City Council'));
    return parsed;
  };

  it('reads the council and the mayor of a city elected at large', async () => {
    const all = await rows();
    expect(find(all, 'Bristol', 'City Council')).toMatchObject({
      directory: 'va-elect-local-schedules',
      unit: { state: 'VA', name: 'Bristol', kind: 'city', county: null },
      bodyName: 'City Council',
      selection: 'elected',
      termYears: 4,
      electionMonth: 11,
      electionYears: [2026, 2028, 2030],
      seatsByYear: { '2026': 3, '2028': 2, '2030': 3 },
      quote: 'Bristol 3 4 2 4 3 4',
    });
    expect(find(all, 'Chesapeake', 'Mayor')).toMatchObject({
      bodyName: null,
      termYears: 4,
      electionYears: [2028],
      seatsByYear: null,
    });
  });

  it('reads each ward or district of a city elected by district', async () => {
    const all = await rows();
    expect(find(all, 'Emporia', 'City Council', 'District 2')).toMatchObject({
      termYears: 4,
      electionYears: [2028],
      seatsByYear: { '2028': 1 },
    });
    expect(find(all, 'Newport News', 'City Council', 'North – Seat B')).toMatchObject({
      electionYears: [2026, 2030],
    });
    expect(find(all, 'Emporia', 'Mayor')).toMatchObject({ termYears: 4, electionYears: [2028] });
  });

  it('reads the odd-year table on the same pages under its own years', async () => {
    const all = await rows();
    expect(find(all, 'Fredericksburg', 'City Council', 'At Large')).toMatchObject({
      electionYears: [2027, 2031],
      seatsByYear: { '2027': 2, '2031': 2 },
    });
    expect(find(all, 'Alexandria', 'Mayor')).toMatchObject({
      termYears: 3,
      electionYears: [2027, 2030],
    });
  });

  it("keeps the Department of Elections' own address and phone out of every row", async () => {
    const all = await rows();
    expect(all.length).toBeGreaterThan(100);
    expect(JSON.stringify(all)).not.toMatch(/Bank Street|\(804\)|\(800\)|TTY/u);
  });
});

describe('the board of supervisors schedule', () => {
  it("reads each district's seats by year, and no footnote as a seat", async () => {
    const all = rowsOf(await savedItems('2027_2031CountyBOS.pdf'), 'Board of Supervisors');
    expect(find(all, 'Accomack', 'Board of Supervisors', 'District 1')).toMatchObject({
      unit: { name: 'Accomack', kind: 'county' },
      termYears: null,
      electionMonth: null,
      electionYears: [2027, 2031],
      seatsByYear: { '2027': 1, '2031': 1 },
    });
    expect(find(all, 'Albemarle', 'Board of Supervisors', 'Jack Jouett')).toMatchObject({
      electionYears: [2029],
    });
    expect(find(all, 'York', 'Board of Supervisors', 'District 5')).toMatchObject({
      electionYears: [2027, 2031],
    });
    expect(all.every((row) => row.seat === null || row.seat.length < 40)).toBe(true);
    expect(JSON.stringify(all)).not.toMatch(/Elects each year|Bank Street|\(804\)/u);
  });

  it('keeps a county at the top of a page with a footnote superscript under its own name, not the previous county', () => {
    const pages: PdfItem[][] = [
      [
        { str: 'County', x: 42, y: 733, width: 33 },
        { str: 'District Name', x: 180, y: 733, width: 63 },
        { str: '2027', x: 377, y: 733, width: 22 },
        { str: '# of Seats', x: 366, y: 719, width: 44 },
        { str: '2029', x: 451, y: 733, width: 22 },
        { str: '# of Seats', x: 441, y: 719, width: 44 },
        { str: '2031', x: 526, y: 733, width: 22 },
        { str: '# of Seats', x: 515, y: 719, width: 44 },
        { str: 'Roanoke', x: 42, y: 704, width: 40 },
        { str: 'Catawba', x: 180, y: 704, width: 40 },
        { str: '1', x: 385, y: 704, width: 6 },
        { str: '1', x: 535, y: 704, width: 6 },
      ],
      [
        { str: 'County', x: 42, y: 733, width: 33 },
        { str: 'District Name', x: 180, y: 733, width: 63 },
        { str: '2027', x: 377, y: 733, width: 22 },
        { str: '# of Seats', x: 366, y: 719, width: 44 },
        { str: '2029', x: 451, y: 733, width: 22 },
        { str: '# of Seats', x: 441, y: 719, width: 44 },
        { str: '2031', x: 526, y: 733, width: 22 },
        { str: '# of Seats', x: 515, y: 719, width: 44 },
        // Footnote superscript shifts Rockbridge from x=42 to x=46, while the wrapped footnote sits at x=36.
        { str: '2', x: 42, y: 708, width: 4 },
        { str: 'Rockbridge', x: 46, y: 704, width: 51 },
        { str: 'Buffalo', x: 180, y: 704, width: 32 },
        { str: '1', x: 385, y: 704, width: 6 },
        { str: '1', x: 535, y: 704, width: 6 },
        { str: 'Kerr’s Creek', x: 180, y: 690, width: 55 },
        { str: '1', x: 460, y: 690, width: 6 },
        { str: 'year term and on a staggered-term basis.', x: 36, y: 66, width: 180 },
      ],
    ];
    const all = rowsOf(pages, 'Board of Supervisors');
    expect(find(all, 'Roanoke', 'Board of Supervisors', 'Catawba')).toBeDefined();
    expect(find(all, 'Roanoke', 'Board of Supervisors', 'Rockbridge Buffalo')).toBeUndefined();
    expect(find(all, 'Rockbridge', 'Board of Supervisors', 'Buffalo')).toMatchObject({
      unit: { name: 'Rockbridge', kind: 'county' },
      electionYears: [2027, 2031],
      seatsByYear: { '2027': 1, '2031': 1 },
    });
    expect(find(all, 'Rockbridge', 'Board of Supervisors', 'Kerr’s Creek')).toMatchObject({
      unit: { name: 'Rockbridge', kind: 'county' },
      electionYears: [2029],
      seatsByYear: { '2029': 1 },
    });
  });

  it('keeps footnote-shifted county school boards (Alleghany, King William, Southampton, Westmoreland) under their own counties', () => {
    const pages: PdfItem[][] = [
      [
        { str: 'County', x: 42, y: 732, width: 33 },
        { str: 'District Name', x: 180, y: 732, width: 63 },
        { str: '2027', x: 377, y: 732, width: 22 },
        { str: '# of Seats', x: 366, y: 718, width: 44 },
        { str: '2029', x: 451, y: 732, width: 22 },
        { str: '# of Seats', x: 441, y: 718, width: 44 },
        { str: '2031', x: 526, y: 732, width: 22 },
        { str: '# of Seats', x: 515, y: 718, width: 44 },
        { str: 'Washington', x: 42, y: 703, width: 55 },
        { str: 'District A', x: 180, y: 703, width: 41 },
        { str: '1', x: 385, y: 703, width: 6 },
      ],
      [
        { str: 'County', x: 42, y: 732, width: 33 },
        { str: 'District Name', x: 180, y: 732, width: 63 },
        { str: '2027', x: 377, y: 732, width: 22 },
        { str: '# of Seats', x: 366, y: 718, width: 44 },
        { str: '2029', x: 451, y: 732, width: 22 },
        { str: '# of Seats', x: 441, y: 718, width: 44 },
        { str: '2031', x: 526, y: 732, width: 22 },
        { str: '# of Seats', x: 515, y: 718, width: 44 },
        { str: '5', x: 42, y: 707, width: 4 },
        { str: 'Westmoreland', x: 46, y: 703, width: 68 },
        { str: 'At Large', x: 180, y: 703, width: 37 },
        { str: '1', x: 385, y: 703, width: 6 },
        { str: '1', x: 535, y: 703, width: 6 },
        { str: 'District 1', x: 180, y: 689, width: 40 },
        { str: '1', x: 385, y: 689, width: 6 },
        { str: 'District 5 voters cannot vote for countywide seat.', x: 36, y: 66, width: 220 },
      ],
    ];
    const all = rowsOf(pages, 'County School Board');
    expect(find(all, 'Washington', 'School Board', 'Westmoreland At Large')).toBeUndefined();
    expect(find(all, 'Westmoreland', 'School Board', 'At Large')).toMatchObject({
      electionYears: [2027, 2031],
    });
    expect(find(all, 'Westmoreland', 'School Board', 'District 1')).toMatchObject({
      electionYears: [2027],
    });
  });
});

describe('the town council schedule', () => {
  let parsed: Promise<{ rows: DirectoryRow[]; notes: string[] }> | null = null;
  const read = () => {
    parsed ??= savedItems('TC26_31_November.pdf').then((pages) => {
      const { facts, notes, month } = scheduleFacts(pages);
      return { rows: scheduleRows(facts, kind('Town Council'), month, SOURCE), notes };
    });
    return parsed;
  };

  it('reads each town under its county, by its code', async () => {
    const { rows } = await read();
    expect(find(rows, 'Accomac', 'Town Council')).toMatchObject({
      unit: { name: 'Accomac', kind: 'town', county: 'Accomack' },
      termYears: 2,
      electionMonth: 11,
      seatsByYear: { '2026': 6, '2028': 6, '2030': 6 },
    });
    expect(find(rows, 'Belle Haven', 'Mayor')).toMatchObject({
      unit: { county: 'Accomack' },
      termYears: 2,
    });
    expect(find(rows, 'Scottsville', 'Town Council')).toMatchObject({
      unit: { county: 'Albemarle' },
    });
  });

  it('reads the mayor, a vice mayor and each ward of a town elected by ward', async () => {
    const { rows } = await read();
    expect(find(rows, 'Hillsville', 'Mayor')).toMatchObject({
      termYears: 2,
      electionYears: [2026, 2028, 2030],
    });
    expect(find(rows, 'Hillsville', 'Town Council', 'Laurel Fork Ward')).toMatchObject({
      unit: { county: 'Carroll' },
      termYears: 4,
      electionYears: [2026, 2030],
    });
    expect(find(rows, 'Berryville', 'Mayor')).toMatchObject({ electionYears: [2028] });
    expect(find(rows, 'Berryville', 'Vice Mayor')).toMatchObject({
      termYears: 4,
      electionYears: [2026, 2030],
    });
    expect(rows.some((row) => row.unit.name.includes('Ward'))).toBe(false);
  });

  it('lists the bracketed notes on other offices as unread, whole', async () => {
    const { notes, rows } = await read();
    expect(notes).toContain('Belle Haven: [Also Elects Recorder 2 Year Term]');
    expect(notes).toContain('Troutdale: [Also elects Recorder for a 4- year term in 2026 & 2030]');
    expect(rows.some((row) => /Recorder|\[/u.test(row.unit.name + (row.seat ?? '')))).toBe(false);
  });
});

describe('the soil and water directors schedule', () => {
  it('makes the district the unit and the electing county or city the seat', async () => {
    const all = rowsOf(await savedItems('SWCD_27_39.pdf'), 'Soil and Water Directors');
    expect(
      find(all, 'Eastern Shore', 'Soil and Water Conservation District Directors', 'Accomack'),
    ).toMatchObject({
      unit: { name: 'Eastern Shore', kind: 'special_district', county: 'Accomack' },
      electionYears: [2027, 2031, 2035, 2039],
      seatsByYear: { '2027': 2, '2031': 2, '2035': 2, '2039': 2 },
    });
    const city = all.find((row) => row.unit.county === null);
    expect(city).toBeDefined();
    expect(all.some((row) => row.seat === 'Arlington')).toBe(false);
  });
});

describe('readVirginiaSchedules', () => {
  it('reads the page, then every schedule it links, and lists the ones it could not fetch', async () => {
    const bucket = createMemoryBucket();
    const pdf = 'application/pdf';
    const fetcher = fakeFetcher(bucket, {
      [VA_SCHEDULES_PAGE]: {
        body: await saved('calendars-schedules.html'),
        contentType: 'text/html',
      },
      [`${BASE}2027_2031CountyBOS.pdf`]: {
        body: await saved('2027_2031CountyBOS.pdf.items.json'),
        contentType: pdf,
      },
      [`${BASE}CityCncl26-31-November.pdf`]: {
        body: await saved('CityCncl26-31-November.pdf'),
        contentType: pdf,
      },
      [`${BASE}TC26_31_November.pdf`]: {
        body: await saved('TC26_31_November.pdf.items.json'),
        contentType: pdf,
      },
      [`${BASE}Skl_sb-twn26-30.pdf`]: {
        body: await saved('Skl_sb-twn26-30.pdf'),
        contentType: pdf,
      },
      [`${BASE}SWCD_27_39.pdf`]: {
        body: await saved('SWCD_27_39.pdf.items.json'),
        contentType: pdf,
      },
      [`${BASE}CITY-SCHOOL-BOARD-ELECTIONS.pdf`]: { kind: 'challenge', status: 403 },
    });
    // The excerpts stand in for their PDFs; whole PDFs are read as the reader reads them.
    const items = async (bytes: Uint8Array): Promise<PdfItem[][]> =>
      bytes[0] === '{'.charCodeAt(0)
        ? (JSON.parse(Buffer.from(bytes).toString('utf8')) as { pages: PdfItem[][] }).pages
        : pdfItems(bytes);
    const read = await readVirginiaSchedules(fixtureContext({ bucket, fetcher, now: NOW }), {
      pdfItems: items,
    });
    expect(read.kind).toBe('ok');
    if (read.kind !== 'ok') return;
    expect(read.refused).toEqual([`${BASE}CITY-SCHOOL-BOARD-ELECTIONS.pdf`]);
    expect(read.failed).toEqual([`${BASE}2027_2031CountySchoolBoard.pdf`]);
    expect(read.counts.documents).toBe(6);
    expect(read.counts.holders).toBe(0);
    expect(read.counts.droppedContact).toBe(0);
    expect(read.unreadLines).toContain(
      'Town Council: Belle Haven: [Also Elects Recorder 2 Year Term]',
    );
    expect(find(read.rows, 'West Point', 'School Board')).toMatchObject({
      unit: { kind: 'town' },
      termYears: 4,
      electionMonth: 11,
      seatsByYear: { '2026': 3, '2028': 2, '2030': 3 },
      sourceUrl: `${BASE}Skl_sb-twn26-30.pdf`,
      readOn: '2026-12-14',
    });
    expect(JSON.stringify(read.rows)).not.toMatch(/Bank Street|\(804\)|\(800\)|@/u);
  });

  it('reports a page it cannot find schedules on as not found', async () => {
    const bucket = createMemoryBucket();
    const fetcher = fakeFetcher(bucket, {
      [VA_SCHEDULES_PAGE]: {
        body: new TextEncoder().encode('<p>Moved</p>'),
        contentType: 'text/html',
      },
    });
    expect(await readVirginiaSchedules(fixtureContext({ bucket, fetcher, now: NOW }))).toEqual({
      kind: 'not_found',
      directory: 'va-elect-local-schedules',
      url: VA_SCHEDULES_PAGE,
    });
  });

  it('keeps Roanoke County and Roanoke City separate in soil and water district schedule rows', () => {
    const swcdKind = kind('Soil and Water Directors');
    const rows = scheduleRows(
      [
        {
          unit: 'Roanoke',
          county: null,
          seat: null,
          district: 'Blue Ridge',
          area: 'county',
          year: 2027,
          field: 'seats',
          value: 2,
          line: 'Roanoke 2 Blue Ridge',
        },
        {
          unit: 'Roanoke',
          county: null,
          seat: null,
          district: 'Blue Ridge',
          area: 'city',
          year: 2027,
          field: 'seats',
          value: 2,
          line: 'Roanoke 2 Blue Ridge',
        },
      ],
      swcdKind,
      11,
      SOURCE,
    );
    expect(rows).toHaveLength(2);
    expect(rows.map((r) => [r.unit.name, r.unit.county, r.seat, r.seatsByYear])).toEqual([
      ['Blue Ridge', 'Roanoke', 'Roanoke County', { '2027': 2 }],
      ['Blue Ridge', null, 'Roanoke City', { '2027': 2 }],
    ]);
  });
});
