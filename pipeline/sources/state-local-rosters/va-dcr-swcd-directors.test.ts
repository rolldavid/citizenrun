import { describe, expect, it } from 'vitest';
import type { RunContext } from '../../lib/runner.ts';
import {
  VA_DCR_SWCD_DIRECTORS,
  VA_DCR_SWCD_PDF_URL,
  parseVaDcrSwcdPages,
  readVaDcrSwcdDirectors,
} from './va-dcr-swcd-directors.ts';
import type { PdfItem } from './va.ts';

function mockContext(bytes: Uint8Array, status = 200): RunContext {
  const store = new Map<string, Uint8Array>();
  return {
    today: '2026-12-23',
    now: new Date('2026-12-23T12:00:00.000Z'),
    bucket: { getBytes: (k: string) => Promise.resolve(store.get(k) ?? null) },
    fetcher: {
      fetch: (req: { url: string }) => {
        if (status !== 200) return Promise.resolve({ kind: 'error', status });
        const key = `mock:${req.url}`;
        store.set(key, bytes);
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

describe('Virginia DCR SWCD Membership Directory adapter', () => {
  const samplePage: PdfItem[] = [
    { x: 77, y: 759, str: 'BLUE RIDGE', width: 55 },
    { x: 77, y: 744, str: 'SOIL & WATER CONSERVATION DISTRICT', width: 150 },
    { x: 423, y: 759, str: '100 Main Street, Roanoke, VA 24011', width: 130 },
    { x: 472, y: 704, str: 'www.blueridgeswcd.org', width: 90 },
    { x: 72, y: 681, str: 'OFFICERS/ DIRECTORS', width: 95 },
    { x: 72, y: 668, str: 'Avery Chen (Chm.)', width: 75 },
    { x: 72, y: 655, str: 'Roanoke County (elected)', width: 100 },
    { x: 72, y: 643, str: '123 Oak Lane', width: 55 },
    { x: 72, y: 630, str: 'Salem, VA 24153', width: 65 },
    { x: 72, y: 617, str: 'H: 540-555-0111', width: 65 },
    { x: 72, y: 605, str: 'achen@example.org', width: 80 },
    { x: 72, y: 580, str: 'Riley Okafor (V. Chm)', width: 85 },
    { x: 72, y: 567, str: 'Franklin (appointed)', width: 80 },
    { x: 215, y: 681, str: 'ASSOCIATE DIRECTORS', width: 95 },
    { x: 215, y: 668, str: 'Quinn Mercer', width: 55 },
    { x: 215, y: 655, str: 'Roanoke County (elected)', width: 100 },
    { x: 365, y: 681, str: 'STAFF', width: 30 },
    { x: 365, y: 668, str: 'Samira Diaz (District Manager)', width: 115 },
  ];

  it('parses voting directors and official SWCD website while excluding associate directors, staff, and contact PII', async () => {
    const parsed = parseVaDcrSwcdPages([samplePage], {
      sourceUrl: VA_DCR_SWCD_PDF_URL,
      readOn: '2026-12-23',
    });
    expect(parsed).not.toBeNull();
    expect(parsed?.rows).toHaveLength(3);
    const site = parsed?.rows.find((r) => r.unitSite !== null);
    expect(site?.unit.name).toBe('Blue Ridge Soil & Water Conservation District');
    expect(site?.unitSite).toBe('https://www.blueridgeswcd.org/');

    const holders = parsed?.rows.filter((r) => r.holder !== null) ?? [];
    expect(holders.map((r) => [r.holder?.full, r.role, r.selection])).toEqual([
      ['Avery Chen', 'Chair', 'elected'],
      ['Riley Okafor', 'Vice Chair', 'appointed'],
    ]);

    const read = await readVaDcrSwcdDirectors(mockContext(new Uint8Array([1])), () =>
      Promise.resolve([samplePage]),
    );
    expect(read.kind).toBe('ok');
    if (read.kind === 'ok') {
      expect(read.directory).toBe(VA_DCR_SWCD_DIRECTORS.key);
      expect(read.counts.rows).toBe(3);
      expect(read.counts.holders).toBe(2);
      expect(read.counts.droppedContact).toBe(0);
    }
  });
});
