import { describe, expect, it } from 'vitest';
import { jurisdiction, office } from '../../bundle/testing/rows.ts';
import type { RunContext } from '../../lib/runner.ts';
import { bodyOfficeOf } from '../../stages/local/bodies.ts';
import { directoryHolderOf, placeDirectoryRows } from '../../stages/s09-local.ts';
import {
  FL_FAC_AS_OF,
  FL_FAC_COMMISSIONERS,
  FL_FAC_PDF_URL,
  flFacSeatCurrent,
  parseFlFacDirectoryPages,
  readFlFacCommissioners,
} from './fl-fac-commissioners.ts';
import type { PdfItem } from './va.ts';

function mockStreamContext(status: number, bytes: Uint8Array): RunContext {
  return {
    today: '2026-12-23',
    now: new Date('2026-12-23T12:00:00.000Z'),
    bucket: { getBytes: () => Promise.resolve(null) },
    fetcher: {
      stream: async (
        req: { url: string },
        consume: (body: AsyncIterable<Uint8Array>) => Promise<'done' | 'abort'>,
      ) => {
        if (status !== 200) return { kind: 'error', status };
        let yielded = false;
        const iter: AsyncIterable<Uint8Array> = {
          [Symbol.asyncIterator]() {
            return {
              next: () => {
                if (yielded) return Promise.resolve({ value: undefined, done: true });
                yielded = true;
                return Promise.resolve({ value: bytes, done: false });
              },
            };
          },
        };
        const outcome = await consume(iter);
        return { kind: 'streamed', aborted: outcome === 'abort', status: 200, finalUrl: req.url };
      },
    },
  } as unknown as RunContext;
}

describe('Florida FAC 2026 County Directory adapter', () => {
  const samplePage: PdfItem[] = [
    { x: 210, y: 738, str: 'Alachua County', width: 60 },
    { x: 88, y: 686, str: 'POPULATION: 284,030', width: 80 },
    { x: 88, y: 644, str: 'COMMISSIONER CONTACT INFORMATION:', width: 120 },
    { x: 88, y: 626, str: '12 Main St, Gainesville, FL 32601', width: 110 },
    { x: 88, y: 608, str: '(352) 555-0100 (P)', width: 70 },
    { x: 88, y: 570, str: 'COMMISSION MEETS:', width: 80 },
    { x: 178, y: 570, str: '2nd & 4th Tuesday @ 11:30 am EST', width: 120 },
    { x: 88, y: 513, str: 'COUNTY DISTRICTING: At Large', width: 100 },
    { x: 88, y: 475, str: 'WEBSITE: alachuacounty.us', width: 100 },
    { x: 36, y: 356, str: 'COMMISSIONERS', width: 70 },
    { x: 112, y: 320, str: 'Jordan Patel', width: 50 },
    { x: 112, y: 310, str: 'District 1', width: 40 },
    { x: 112, y: 301, str: 'jpatel@alachuacounty.us', width: 80 },
    { x: 360, y: 320, str: 'Morgan Reyes', width: 55 },
    { x: 360, y: 310, str: 'District 2', width: 40 },
    { x: 360, y: 301, str: 'mreyes@alachuacounty.us', width: 80 },
    { x: 112, y: 230, str: 'VACANT', width: 35 },
    { x: 112, y: 221, str: 'District 3', width: 40 },
  ];

  it('parses county websites, meeting schedules, and sitting commissioners with asOf while withholding post-Nov-17 even districts', () => {
    const before = parseFlFacDirectoryPages([samplePage], {
      sourceUrl: FL_FAC_PDF_URL,
      readOn: '2026-11-16',
    });
    expect(before).not.toBeNull();
    expect(before?.rows).toHaveLength(3);
    expect(before?.rows.every((r) => r.asOf === FL_FAC_AS_OF)).toBe(true);

    const parsed = parseFlFacDirectoryPages([samplePage], {
      sourceUrl: FL_FAC_PDF_URL,
      readOn: '2026-12-23',
    });
    expect(parsed).not.toBeNull();
    expect(parsed?.rows).toHaveLength(2);
    expect(parsed?.rows.every((r) => r.asOf === FL_FAC_AS_OF)).toBe(true);
    const siteRow = parsed?.rows.find((r) => r.unitSite !== null);
    expect(siteRow?.unit.name).toBe('Alachua County');
    expect(siteRow?.unitSite).toBe('https://alachuacounty.us/');
    expect(siteRow?.electedFrom).toBe('At Large');
    expect(siteRow?.meetingSchedule).toBe('2nd & 4th Tuesday at 11:30 am EST');

    const holders = parsed?.rows.filter((r) => r.holder !== null) ?? [];
    expect(holders.map((r) => [r.holder?.full, r.seat, r.officeTitle])).toEqual([
      ['Jordan Patel', 'District 1', 'County Commissioner'],
    ]);
  });

  it('reads streamed PDF bytes via injected reader and reports droppedContact: 0', async () => {
    const ctx = mockStreamContext(200, new Uint8Array([1, 2, 3]));
    const read = await readFlFacCommissioners(ctx, () => Promise.resolve([samplePage]));
    expect(read.kind).toBe('ok');
    if (read.kind === 'ok') {
      expect(read.directory).toBe(FL_FAC_COMMISSIONERS.key);
      expect(read.counts.rows).toBe(2);
      expect(read.counts.holders).toBe(1);
      expect(read.counts.droppedContact).toBe(0);
      expect(read.rows.every((r) => r.asOf === FL_FAC_AS_OF)).toBe(true);
    }
  });

  it('withholds Nov 17 turned-over seats fail-closed on parse and cached replay', () => {
    expect(
      flFacSeatCurrent('Alachua County', 'County Commissioner', 'District 1', '2026-11-17'),
    ).toBe(true);
    expect(
      flFacSeatCurrent('Alachua County', 'County Commissioner', 'District 2', '2026-11-16'),
    ).toBe(true);
    expect(
      flFacSeatCurrent('Alachua County', 'County Commissioner', 'District 2', '2026-11-17'),
    ).toBe(false);
    expect(
      flFacSeatCurrent('Alachua County', 'County Commissioner', 'District 4', '2026-12-24'),
    ).toBe(false);
    expect(
      flFacSeatCurrent('Alachua County', 'County Commissioner', 'District 5', '2026-12-24'),
    ).toBe(true);
    expect(
      flFacSeatCurrent('Alachua County', 'County Commissioner', 'At-Large Group 1', '2026-12-24'),
    ).toBe(false);
    expect(flFacSeatCurrent('Alachua County', 'County Commissioner', null, '2026-12-24')).toBe(
      false,
    );
    expect(
      flFacSeatCurrent('Orange County', 'County Commissioner', 'District 1', '2026-11-17'),
    ).toBe(false);
    expect(flFacSeatCurrent('Orange County', 'Mayor', null, '2026-11-17')).toBe(false);
    expect(
      flFacSeatCurrent('Hillsborough County', 'County Commissioner', 'District 1', '2026-11-17'),
    ).toBe(false);
    expect(flFacSeatCurrent('Miami-Dade County', 'Mayor', null, '2026-12-24')).toBe(true);
    expect(
      flFacSeatCurrent('Miami-Dade County', 'County Commissioner', 'District 13', '2026-12-24'),
    ).toBe(true);
    expect(
      flFacSeatCurrent('Miami-Dade County', 'County Commissioner', 'District 12', '2026-12-24'),
    ).toBe(false);
    expect(
      flFacSeatCurrent('Duval County', 'County Council', 'At-Large Group 1', '2026-12-24'),
    ).toBe(true);
    expect(flFacSeatCurrent('Duval County', 'County Council', 'District 1', '2027-07-01')).toBe(
      false,
    );
    expect(flFacSeatCurrent('Volusia County', 'County Council', 'District 2', '2026-12-26')).toBe(
      true,
    );
    expect(flFacSeatCurrent('Volusia County', 'County Council', 'At-Large', '2027-01-04')).toBe(
      true,
    );
    expect(flFacSeatCurrent('Volusia County', 'County Council', 'At-Large', '2027-01-05')).toBe(
      false,
    );
    expect(
      flFacSeatCurrent('Alachua County', 'County Commissioner', 'District 1', '2028-11-21'),
    ).toBe(false);

    // Cached pre-turnover rows must also drop District 2 on replay at 2026-11-17 / 2026-12-24.
    const preRows =
      parseFlFacDirectoryPages([samplePage], {
        sourceUrl: FL_FAC_PDF_URL,
        readOn: '2026-11-16',
      })
        ?.rows.map(directoryHolderOf)
        .filter((r) => r !== null) ?? [];
    const unit = jurisdiction('census:990012', {
      state: 'FL',
      name: 'Alachua County',
      kind: 'county',
      census_active: true,
    });
    const d1 = office('fl-alachua-d1', {
      jurisdiction_key: unit.source_key,
      title: 'Alachua County Commissioner, District 1',
      office_type_id: 'county-commission',
      seats: 1,
    });
    const d2 = office('fl-alachua-d2', {
      jurisdiction_key: unit.source_key,
      title: 'Alachua County Commissioner, District 2',
      office_type_id: 'county-commission',
      seats: 1,
    });
    const placed = placeDirectoryRows({
      rows: preRows,
      units: [unit],
      offices: [bodyOfficeOf(d1), bodyOfficeOf(d2)],
      records: new Map([
        [d1.slug, d1],
        [d2.slug, d2],
      ]),
      outcomes: { [FL_FAC_COMMISSIONERS.key]: 'ok' },
      today: '2026-12-24',
      checkedAt: '2026-12-24T10:00:00.000Z',
    });
    expect(placed.holdings.map((h) => [h.officeKey, h.name])).toEqual([
      ['fl-alachua-d1', 'Jordan Patel'],
    ]);
  });

  it('returns null on invalid date or missing county overview pages', () => {
    expect(
      parseFlFacDirectoryPages([samplePage], { sourceUrl: FL_FAC_PDF_URL, readOn: 'not-a-date' }),
    ).toBeNull();
    expect(
      parseFlFacDirectoryPages([[{ x: 50, y: 500, str: 'Cover Page', width: 50 }]], {
        sourceUrl: FL_FAC_PDF_URL,
        readOn: '2026-12-23',
      }),
    ).toBeNull();
  });
});
