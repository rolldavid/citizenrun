import { BundlePointerSchema } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { bucketKeys } from '../../lib/bucket.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import { discoveryUnits, publishDiscovery, readDiscovery } from './discovery.ts';
import { bit } from './engine.ts';
import type { Observation } from './feedback.ts';

const version = '20261214T050000Z-full',
  day = '2026-12-14';
const unit = (i: number) => 'census:' + String(210000 + i);
const sample: Observation = {
  type: 'city-council',
  unit: unit(1),
  district: null,
  page: false,
  due: null,
  hits: bit('nonPlaceholder'),
};

describe('discovery priorities', () => {
  it('ranks distinct units by earliest missing-field deadline, positive score, then missing office fields', () => {
    const one = { ...sample, page: true, hits: sample.hits | bit('bodyPage') };
    const done = { ...one, hits: one.hits | bit('contact') };
    const offices = new Map<string, Observation>([
      ['first', one],
      ['second', { ...sample, unit: unit(2) }],
      ['third', { ...sample, unit: unit(3) }],
      ['third-again', { ...one, unit: unit(3) }],
      ['fourth', { ...one, unit: unit(4), due: '2026-12-16' }],
      ['fourth-again', { ...one, unit: unit(4), due: day }],
      ['fifth', { ...sample, unit: unit(5), due: '2026-12-15' }],
      ['placeholder', { ...sample, unit: unit(6), hits: 0, due: day }],
      ['clerk', { ...sample, unit: unit(7), type: 'county-clerk' }],
      ['other', { ...sample, unit: 'party:zz' }],
      ['complete', { ...done, unit: unit(8) }],
      ['already-filled', { ...done, unit: unit(2), due: day }],
    ]);
    expect(
      discoveryUnits(
        offices,
        new Map([
          [unit(1), 1],
          [unit(3), -1],
          [unit(5), 1],
        ]),
      ),
    ).toEqual([4, 5, 1, 3, 2].map(unit));
  });
  it('pushes chronically zero-yield cooled units behind untried units while keeping imminent deadlines first', () => {
    const offices = new Map<string, Observation>([
      ['cooled-old', { ...sample, unit: unit(1) }],
      ['untried-fresh', { ...sample, unit: unit(2) }],
      ['deadline-unit', { ...sample, unit: unit(3), due: '2026-12-20' }],
    ]);
    const oldest = new Map([
      [unit(1), '2026-10-01'],
      [unit(2), '2026-12-14'],
    ]);
    expect(discoveryUnits(offices, new Map(), oldest, new Set([unit(1)]))).toEqual([
      unit(3),
      unit(2),
      unit(1),
    ]);
  });
  it('caps the sorted units after considering the whole state', () => {
    const offices = new Map<string, Observation>();
    for (let i = 0; i <= 2000; i++) offices.set(String(i), { ...sample, unit: unit(i) });
    const order = discoveryUnits(offices, new Map([[unit(2000), 1]]));
    expect(order).toHaveLength(2000);
    expect(order[0]).toBe(unit(2000));
    expect(order).not.toContain(unit(1999));
  });
  it('only reads distinct units from a recent matching state and pinned publication', async () => {
    const bucket = createMemoryBucket();
    const units = [unit(2), unit(1)];
    const read = async (today = day) => [...(await readDiscovery(bucket, 'KY', today)).keys()];
    await publishDiscovery(bucket, 'KY', version, day, units);
    expect(await read()).toEqual([]);
    await bucket.putJson(
      bucketKeys.pointer('full'),
      {
        kind: 'full',
        version,
        manifest: 'bundles/' + version + '/manifest.json',
        published_at: '2026-12-14T05:00:00.000Z',
      },
      BundlePointerSchema,
    );
    expect(await read('2026-12-16')).toEqual(units);
    expect(await read('2026-12-17')).toEqual([]);
    expect(await read('2026-12-13')).toEqual([]);
    await publishDiscovery(bucket, 'KY', '20261213T050000Z-full', day, units);
    expect(await read()).toEqual([]);
    const data = { state: 'KY', version, asOf: day, units };
    for (const bad of [
      'invalid',
      JSON.stringify({ ...data, state: 'NC' }),
      JSON.stringify({ ...data, units: [...units, ...units] }),
    ]) {
      await bucket.putBytes(
        'reports/collection/v1/discovery/KY.json',
        Buffer.from(bad),
        'application/json',
      );
      expect(await read()).toEqual([]);
    }
  });
});
