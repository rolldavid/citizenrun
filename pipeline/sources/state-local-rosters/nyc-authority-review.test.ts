import { describe, it, expect } from 'vitest';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import { fakeFetcher, fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { compareManhattan, districtPolygons, reviewNycAuthority } from './nyc-authority-review.ts';
import {
  priorManhattanReports,
  readNycElectionFile,
  reconcileNycDistricts,
} from './nyc-election-districts.ts';

const header =
  'AD,ED,County,EDAD Status,Event,Party/Independent Body,Office/Position Title,District Key,VoteFor,Unit Name,Tally';
const line = (ed: string, status = 'IN-PLAY', ad = '61') =>
  [
    header,
    ad,
    ed,
    'New York',
    status,
    'General Election 2025 - 11/04/2025',
    '',
    'Mayor',
    'NYC',
    '1',
    'Public Counter',
    '1',
  ].join(',');
const csv = (...rows: string[]) => Buffer.from(rows.join('\n'));
const unit = { ad: '61', ed: '001', county: '36061', on_map: true, combined_into: null } as const;
const units = [
  unit,
  { ...unit, ad: '62', combined_into: '62002' },
  { ...unit, ad: '62', ed: '002', on_map: false },
];
const listed = {
  ad: '61',
  ed: '001',
  part: 'A',
  positions: 3,
  vacancies: 1,
  unambiguous: 1,
  withheld: 1,
  held: null,
  review_key: 'nyc:ed:2026-11-02:36061:61001',
};
const ring = (x: number) => [
  [x, 40.71],
  [x, 40.72],
  [x + 0.01, 40.72],
  [x + 0.01, 40.71],
  [x, 40.71],
];
const feature = (code: string, x = -74) => ({
  elect_dist: code,
  the_geom: { type: 'MultiPolygon', coordinates: [[ring(x)]] },
});
const sample = [feature('61001'), feature('62001', -73.9)];
describe('NYC official map review', () => {
  it('checks the complete dated map set and preserves each exact polygon, including combined units', () => {
    const polygons = districtPolygons(sample, units);
    expect(polygons?.size).toBe(2);
    expect(polygons?.get('61001')?.coords).toEqual([[ring(-74)]]);
    expect(polygons?.get('62001')?.geom_hash).toMatch(/^[0-9a-f]{64}$/u);
    expect(polygons?.has('62002')).toBe(false);
    expect(districtPolygons([...sample].reverse(), units)).toEqual(polygons);
  });
  it('rejects repeated codes or geometry, unknown or missing units, malformed polygons and wrong coordinate order', () => {
    const a = feature('61001');
    const bad = (vertices: number[][]) => ({
      elect_dist: '62001',
      the_geom: { type: 'MultiPolygon', coordinates: [[vertices]] },
    });
    for (const data of [
      [a],
      [a, a],
      [a, feature('62001')],
      [a, feature('62002', -73.9)],
      [...sample, feature('62002', -73.7)],
      [a, bad(ring(-73.9).slice(0, 4))],
      [a, bad(ring(-73.9).reverse())],
      [a, bad(ring(40))],
      [a, bad([[0, 1]])],
      [a, bad(ring(-73.9).map((v) => v.reverse()))],
      [a, { ...a, elect_dist: '62001', note: 'other' }],
    ])
      expect(districtPolygons(data, units)).toBeNull();
    expect(districtPolygons(sample, [...units, unit])).toBeNull();
  });
  it('locks county and election, keeps combined targets and drops all totals and non-counter rows', () => {
    const a = line('001'),
      b = line('002', 'COMBINED INTO 001/61');
    const source = csv(a, b, a.replace('Public Counter', 'Other Example'));
    expect(priorManhattanReports(source)).toEqual(
      new Map([
        ['61001', null],
        ['61002', '61001'],
      ]),
    );
    expect(reconcileNycDistricts(source, Buffer.from('[{"elect_dist":"61001"}]'))).toBeNull();
    for (const data of [
      csv(b),
      csv(a, a),
      csv(a, b.replace('001/61', '002/61')),
      csv(a.replace('New York', 'Kings')),
      csv(a.replace('Mayor', 'Other')),
      csv(a.replace('2025', '2026')),
      csv(a.replace('001', '1')),
      csv(a.replace('Public Counter', 'Other Example')),
    ])
      expect(priorManhattanReports(data)).toBeNull();
  });
  it('does not equate an unchanged reporting label with continuous boundaries or a confirmed allocation', () => {
    const before = new Map([
      ['61001', null],
      ['61003', null],
    ]);
    const m = compareManhattan(units, before, [listed]);
    expect(m?.rows.map((r) => r.hold)).toEqual(['allocation_unverified', 'combined', 'off_map']);
    expect(m?.rows[0]?.listed).toEqual({
      part: 'A',
      positions: 3,
      vacancies: 1,
      unambiguous: 1,
      withheld: 1,
    });
    expect(m?.rows[1]?.listed).toBeNull();
    expect(m?.prior_only).toEqual([{ code: '61003', combined_into: null }]);
    expect(compareManhattan(units, new Map(), [listed])?.rows[0]?.hold).toBe('absent_in_2025');
    expect(compareManhattan(units, new Map([['61001', '61003']]), [listed])?.rows[0]?.hold).toBe(
      'combined_in_2025',
    );
    expect(compareManhattan(units, before, [])?.rows[0]?.hold).toBe('missing_party_record');
    for (const rows of [
      [listed, listed],
      [{ ...listed, ad: '63' }],
      [{ ...listed, ad: '62' }],
      [{ ...listed, review_key: 'tiger:vtd:36061000001' }],
    ])
      expect(compareManhattan(units, before, rows)).toBeNull();
    expect(compareManhattan([{ ...unit, county: '36047' }], before, [listed])).toBeNull();
  });
  it('never fetches or writes on an unpinned inventory or an unreviewed URL', async () => {
    const bucket = createMemoryBucket();
    let calls = 0;
    const fetcher = {
      ...fakeFetcher(bucket, {}),
      stream: () => {
        calls++;
        throw Error('unexpected request');
      },
    };
    const ctx = fixtureContext({ bucket, fetcher, now: new Date('2026-12-20') });
    expect(await reviewNycAuthority(ctx, { kind: 'ok', districts: units })).toEqual({
      kind: 'review',
    });
    expect(await readNycElectionFile(ctx, 'https://vote.nyc/')).toBe('refused');
    expect(calls).toBe(0);
    expect(bucket.keys()).toEqual([]);
  });
});
