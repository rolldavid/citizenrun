import { describe, expect, it } from 'vitest';
import type { RunContext } from '../../lib/runner.ts';
import { directoryHolderOf } from '../../stages/s09-local.ts';
import {
  CO_CCI_COMMISSIONERS,
  CO_CCI_COMMISSIONERS_URL,
  parseCoCciCommissioners,
  readCoCciCommissioners,
} from './co-cci-commissioners.ts';
import type { PdfItem } from './va.ts';

function mockContext(bytesByUrl: Readonly<Record<string, Uint8Array>>): RunContext {
  const store = new Map<string, Uint8Array>();
  return {
    today: '2026-12-23',
    now: new Date('2026-12-23T12:00:00.000Z'),
    bucket: {
      getBytes: (key: string) => Promise.resolve(store.get(key) ?? null),
    },
    fetcher: {
      fetch: (req: { url: string }) => {
        const bytes = bytesByUrl[req.url];
        if (bytes === undefined) return Promise.resolve({ kind: 'error', status: 404 });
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

describe('co-cci-commissioners', () => {
  it('assigns sitting commissioners to their counties, rejoins split tokens, and skips consolidated sidebars', async () => {
    const page: PdfItem[] = [
      { str: '202', x: 259, y: 588, width: 12 },
      { str: '6', x: 282, y: 588, width: 6 },
      { str: 'COLORADO COUNTY COMMISSIONERS', x: 294, y: 588, width: 150 },
      // Consolidated Denver sidebar (x < 35) must be excluded.
      { str: 'DENVER', x: 24, y: 587, width: 30 },
      { str: 'Taylor Brooks', x: 24, y: 577, width: 50 },
      // Normal county with split kerning tokens.
      { str: 'BACA', x: 707, y: 81, width: 20 },
      { str: 'Sh', x: 699, y: 71, width: 8 },
      { str: 'iloh', x: 705, y: 71, width: 14 },
      { str: 'Rivera', x: 717, y: 71, width: 24 },
      { str: 'Morgan', x: 692, y: 60, width: 26 },
      { str: 'Ellis', x: 710, y: 60, width: 16 },
      // Two-line county heading (SAN + MIGUEL) with side-by-side commissioners.
      { str: 'SAN', x: 47, y: 174, width: 18 },
      { str: 'MIGUEL', x: 41, y: 163, width: 32 },
      { str: 'Avery Chen', x: 76, y: 180, width: 42 },
      { str: 'Jordan Patel', x: 72, y: 170, width: 46 },
      // Adjacent same-baseline commissioners in Gilpin & Jefferson must never merge.
      { str: 'GILPIN', x: 384, y: 427, width: 28 },
      { str: 'Casey Reed', x: 381, y: 400, width: 44 },
      { str: 'JEFFERSON', x: 412, y: 411, width: 44 },
      { str: 'Quinn Morales', x: 414, y: 400, width: 52 },
    ];

    const parsed = parseCoCciCommissioners([page], {
      sourceUrl: CO_CCI_COMMISSIONERS_URL,
      readOn: '2026-12-23',
    });
    expect(parsed).not.toBeNull();
    expect(parsed?.droppedContact).toBe(0);
    expect(parsed?.rows.map((r) => [r.unit.name, r.holder?.full, r.asOf])).toEqual([
      ['Baca County', 'Morgan Ellis', null],
      ['Baca County', 'Shiloh Rivera', null],
      ['Gilpin County', 'Casey Reed', null],
      ['Jefferson County', 'Quinn Morales', null],
      ['San Miguel County', 'Avery Chen', null],
      ['San Miguel County', 'Jordan Patel', null],
    ]);
    // Every emitted row must pass DirectoryHolderSchema without drops.
    const stored = (parsed?.rows ?? []).map(directoryHolderOf);
    expect(stored.every((row) => row !== null)).toBe(true);
    expect(stored.every((row) => row?.as_of === undefined)).toBe(true);

    const ctx = mockContext({ [CO_CCI_COMMISSIONERS_URL]: new Uint8Array([37, 80, 68, 70]) });
    const res = await readCoCciCommissioners(ctx, { pdfItems: () => Promise.resolve([page]) });
    expect(res.kind).toBe('ok');
    if (res.kind === 'ok') {
      expect(res.directory).toBe(CO_CCI_COMMISSIONERS.key);
      expect(res.counts.droppedContact).toBe(0);
      expect(res.rows).toHaveLength(6);
    }
  });

  it('emits a full ISO date when an explicit calendar date is printed on the map', () => {
    const datedPage: PdfItem[] = [
      { str: '2026 COLORADO COUNTY COMMISSIONERS', x: 260, y: 588, width: 180 },
      { str: 'Updated September 15, 2026', x: 260, y: 572, width: 140 },
      { str: 'BACA', x: 707, y: 81, width: 20 },
      { str: 'Morgan Ellis', x: 692, y: 60, width: 42 },
    ];
    const parsed = parseCoCciCommissioners([datedPage], {
      sourceUrl: CO_CCI_COMMISSIONERS_URL,
      readOn: '2026-12-23',
    });
    expect(parsed?.rows).toHaveLength(1);
    expect(parsed?.rows[0]?.asOf).toBe('2026-09-15');
    const holder = parsed?.rows[0] ? directoryHolderOf(parsed.rows[0]) : null;
    expect(holder).not.toBeNull();
    expect(holder?.as_of).toBe('2026-09-15');
  });

  it('matches center-to-center so Arapahoe keeps 5 commissioners and Elbert keeps 3, and holds overfull counties', () => {
    // Realistic relative map geometry: ARAPAHOE heading centered at x=566, y=397 with five
    // commissioners beneath it whose wider lines start near ELBERT's x=503, y=360 (so left-edge
    // distance pulls the bottom two toward ELBERT, while center-to-center keeps all 5 under
    // ARAPAHOE and all 3 under ELBERT).
    const page: PdfItem[] = [
      { str: '2026 COLORADO COUNTY COMMISSIONERS', x: 260, y: 588, width: 180 },
      { str: 'ARAPAHOE', x: 547, y: 397, width: 37 }, // centerX = 565.5
      { str: 'Avery Park', x: 542, y: 386, width: 47 }, // centerX = 565.5
      { str: 'Jordan Cole', x: 540, y: 376, width: 51 }, // centerX = 565.5
      { str: 'Morgan Hale', x: 539, y: 366, width: 53 }, // centerX = 565.5
      { str: 'Devon Ortiz-Bell', x: 525, y: 356, width: 81 }, // left x=525 closer to ELBERT(503) than ARAPAHOE(547), centerX = 565.5
      { str: 'Casey Lin-Vance', x: 526, y: 346, width: 79 }, // left x=526 closer to ELBERT(503) than ARAPAHOE(547), centerX = 565.5
      { str: 'ELBERT', x: 503, y: 360, width: 24 }, // centerX = 515
      { str: 'Quinn Grant', x: 495, y: 349, width: 40 }, // centerX = 515
      { str: 'Riley Brooks', x: 493, y: 339, width: 44 }, // centerX = 515
      { str: 'Taylor West', x: 495, y: 329, width: 40 }, // centerX = 515
    ];

    const parsed = parseCoCciCommissioners([page], {
      sourceUrl: CO_CCI_COMMISSIONERS_URL,
      readOn: '2026-12-28',
    });
    expect(parsed).not.toBeNull();
    const arapahoe = (parsed?.rows ?? []).filter((r) => r.unit.name === 'Arapahoe County');
    const elbert = (parsed?.rows ?? []).filter((r) => r.unit.name === 'Elbert County');
    expect(arapahoe).toHaveLength(5);
    expect(elbert).toHaveLength(3);

    // A three-seat county that receives four names does not fit its seats and is held as a whole.
    const overfullPage: PdfItem[] = [
      { str: '2026 COLORADO COUNTY COMMISSIONERS', x: 260, y: 588, width: 180 },
      { str: 'ELBERT', x: 504, y: 344, width: 52 },
      { str: 'Quinn Grant', x: 510, y: 334, width: 40 },
      { str: 'Riley Brooks', x: 508, y: 324, width: 44 },
      { str: 'Taylor West', x: 510, y: 314, width: 40 },
      { str: 'Parker Stone', x: 509, y: 304, width: 42 },
      { str: 'BACA', x: 700, y: 81, width: 28 },
      { str: 'Morgan Ellis', x: 694, y: 71, width: 40 },
    ];
    const overfull = parseCoCciCommissioners([overfullPage], {
      sourceUrl: CO_CCI_COMMISSIONERS_URL,
      readOn: '2026-12-28',
    });
    expect(overfull?.rows.map((r) => r.unit.name)).toEqual(['Baca County']);
    expect(overfull?.unread).toBe(4);
  });
});
