import { describe, expect, it } from 'vitest';
import type { RunContext } from '../../lib/runner.ts';
import {
  SD_DANR_CONSERVATION,
  SD_DANR_CONSERVATION_URL,
  flipLastFirstName,
  parseSdConservationPages,
  readSdConservation,
} from './sd-conservation.ts';
import { rowCarriesContact } from './types.ts';
import type { PdfItem } from './va.ts';

function mockContext(bytes: Uint8Array | null): RunContext {
  const bytesByKey = new Map<string, Uint8Array>();
  return {
    today: '2026-12-23',
    now: new Date('2026-12-23T12:00:00.000Z'),
    bucket: {
      getBytes: (key: string) => Promise.resolve(bytesByKey.get(key) ?? null),
    },
    fetcher: {
      fetch: (req: { url: string }) => {
        if (bytes === null) return Promise.resolve({ kind: 'error', status: 500 });
        const key = `mock:${req.url}`;
        bytesByKey.set(key, bytes);
        return Promise.resolve({
          kind: 'ok',
          finalUrl: req.url,
          cacheKey: key,
          contentType: 'application/pdf',
        });
      },
    },
  } as unknown as RunContext;
}

const SAMPLE_PAGES: PdfItem[][] = [
  [
    { str: 'Alphabetical Listing', x: 244, y: 744, width: 90 },
    { str: 'Name', x: 38, y: 713, width: 30 },
    { str: 'Title', x: 246, y: 713, width: 24 },
    { str: 'District', x: 536, y: 713, width: 36 },
    { str: 'Sample, Jordan', x: 38, y: 695, width: 65 },
    { str: 'Chairman', x: 246, y: 695, width: 42 },
    { str: 'Prairie Creek Conservation District', x: 390, y: 695, width: 150 },
    { str: 'Example Jr., Taylor', x: 38, y: 671, width: 80 },
    { str: 'Vice Chairman', x: 246, y: 671, width: 60 },
    { str: 'Meadow County Conservation District', x: 383, y: 671, width: 155 },
    { str: 'Fictional, Avery', x: 38, y: 646, width: 65 },
    { str: 'Supervisor', x: 246, y: 646, width: 45 },
    { str: 'Meadow County Conservation District', x: 383, y: 646, width: 155 },
    { str: 'Staffer, Casey', x: 38, y: 621, width: 60 },
    { str: 'Employee', x: 246, y: 621, width: 42 },
    { str: 'Meadow County Conservation District', x: 383, y: 621, width: 155 },
    { str: 'Advisorperson, Morgan', x: 38, y: 596, width: 90 },
    { str: 'Advisor', x: 246, y: 596, width: 36 },
    { str: 'Prairie Creek Conservation District', x: 390, y: 596, width: 150 },
    { str: 'Conserver, Riley', x: 38, y: 571, width: 70 },
    { str: 'DC', x: 246, y: 571, width: 16 },
    { str: 'Prairie Creek Conservation District', x: 390, y: 571, width: 150 },
    { str: 'Printed:', x: 38, y: 30, width: 32 },
    { str: '12/22/2026', x: 85, y: 30, width: 46 },
  ],
];

describe('South Dakota DANR Conservation District Supervisors adapter', () => {
  it('flips Last, First names and preserves generational suffixes', () => {
    expect(flipLastFirstName('Sample, Jordan')).toBe('Jordan Sample');
    expect(flipLastFirstName('Example Jr., Taylor')).toBe('Taylor Example, Jr.');
    expect(flipLastFirstName('Example, III, Morgan')).toBe('Morgan Example, III');
    expect(flipLastFirstName('SingleToken')).toBeNull();
  });

  it('emits only elected Supervisors and excludes Employees, Advisors, and DCs', () => {
    const parsed = parseSdConservationPages(SAMPLE_PAGES, {
      sourceUrl: SD_DANR_CONSERVATION_URL,
      readOn: '2026-12-23',
    });
    expect(parsed).not.toBeNull();
    expect(parsed?.unread).toEqual([]);
    expect(
      parsed?.rows.map((r) => [
        r.unit.name,
        r.unit.county,
        r.holder?.full,
        r.role,
        r.selection,
        r.asOf,
      ]),
    ).toEqual([
      [
        'Meadow County Conservation District',
        'Meadow County',
        'Avery Fictional',
        null,
        'elected',
        '2026-12-22',
      ],
      [
        'Meadow County Conservation District',
        'Meadow County',
        'Taylor Example, Jr.',
        'Vice Chairman',
        'elected',
        '2026-12-22',
      ],
      [
        'Prairie Creek Conservation District',
        null,
        'Jordan Sample',
        'Chairman',
        'elected',
        '2026-12-22',
      ],
    ]);
    expect(parsed?.rows.every((r) => !rowCarriesContact(r))).toBe(true);
  });

  it('reads through the fetcher with zero dropped contact', async () => {
    const ctx = mockContext(new Uint8Array([1, 2, 3]));
    const res = await readSdConservation(ctx, {
      pdfItems: () => Promise.resolve(SAMPLE_PAGES),
    });
    expect(res.kind).toBe('ok');
    if (res.kind === 'ok') {
      expect(res.directory).toBe(SD_DANR_CONSERVATION.key);
      expect(res.counts).toEqual({
        documents: 1,
        rows: 3,
        holders: 3,
        droppedContact: 0,
        unread: 0,
      });
    }
  });

  it('fails closed when the PDF header is missing', async () => {
    const ctx = mockContext(new Uint8Array([1, 2, 3]));
    const res = await readSdConservation(ctx, {
      pdfItems: () => Promise.resolve([[{ str: 'Unexpected Document', x: 38, y: 700, width: 90 }]]),
    });
    expect(res).toEqual({
      kind: 'format',
      directory: SD_DANR_CONSERVATION.key,
      url: SD_DANR_CONSERVATION_URL,
    });
  });
});
