import { describe, expect, it } from 'vitest';
import type { RunContext } from '../../lib/runner.ts';
import {
  FL_FAC_COMMISSIONERS,
  FL_FAC_PDF_URL,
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

  it('parses county websites, meeting schedules, and sitting commissioners while dropping contact PII', () => {
    const parsed = parseFlFacDirectoryPages([samplePage], {
      sourceUrl: FL_FAC_PDF_URL,
      readOn: '2026-12-23',
    });
    expect(parsed).not.toBeNull();
    expect(parsed?.rows).toHaveLength(3);
    const siteRow = parsed?.rows.find((r) => r.unitSite !== null);
    expect(siteRow?.unit.name).toBe('Alachua County');
    expect(siteRow?.unitSite).toBe('https://alachuacounty.us/');
    expect(siteRow?.electedFrom).toBe('At Large');
    expect(siteRow?.meetingSchedule).toBe('2nd & 4th Tuesday at 11:30 am EST');

    const holders = parsed?.rows.filter((r) => r.holder !== null) ?? [];
    expect(holders.map((r) => [r.holder?.full, r.seat, r.officeTitle])).toEqual([
      ['Jordan Patel', 'District 1', 'County Commissioner'],
      ['Morgan Reyes', 'District 2', 'County Commissioner'],
    ]);
  });

  it('reads streamed PDF bytes via injected reader and reports droppedContact: 0', async () => {
    const ctx = mockStreamContext(200, new Uint8Array([1, 2, 3]));
    const read = await readFlFacCommissioners(ctx, () => Promise.resolve([samplePage]));
    expect(read.kind).toBe('ok');
    if (read.kind === 'ok') {
      expect(read.directory).toBe(FL_FAC_COMMISSIONERS.key);
      expect(read.counts.rows).toBe(3);
      expect(read.counts.holders).toBe(2);
      expect(read.counts.droppedContact).toBe(0);
    }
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
