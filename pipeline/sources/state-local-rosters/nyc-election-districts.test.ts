import { describe, it, expect } from 'vitest';
import { fakeFetcher, fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import {
  nycDistrictCounts,
  readNycDistrictInventory,
  reconcileNycDistricts,
  NycDistrictInventorySchema,
} from './nyc-election-districts.ts';

const header =
  'AD,ED,County,EDAD Status,Event,Party/Independent Body,Office/Position Title,District Key,VoteFor,Unit Name,Tally';
function entry(
  ed: string,
  status = 'IN-PLAY',
  ad = '61',
  county = 'Kings',
  unit = 'Public Counter',
) {
  return (
    header +
    ',' +
    [
      ad,
      ed,
      county,
      status,
      'General Election 2026 - 11/03/2026',
      '',
      'Governor/Lieutenant Governor',
      'NYC',
      '1',
      unit,
      '3',
    ].join(',')
  );
}
const csv = (...rows: string[]) => Buffer.from(rows.join('\n'));
const maps = (...keys: string[]) =>
  Buffer.from(JSON.stringify(keys.map((elect_dist) => ({ elect_dist }))));
const sample = csv(
  entry('001'),
  entry('001', 'IN-PLAY', '61', 'Kings', 'Example candidate'),
  entry('002', 'COMBINED INTO 001/61'),
  entry('001', 'IN-PLAY', '62', 'Richmond'),
);
const geo = maps('61001', '62001');
describe('NYC election district evidence', () => {
  it('keeps district numbers local to their assembly districts and retains combined returns as distinct units', () => {
    const result = reconcileNycDistricts(sample, geo);
    expect(result).toEqual([
      { county: '36047', ad: '61', ed: '001', combined_into: null, on_map: true },
      { county: '36047', ad: '61', ed: '002', combined_into: '61001', on_map: false },
      { county: '36085', ad: '62', ed: '001', combined_into: null, on_map: true },
    ]);
    expect(JSON.stringify(result)).not.toContain('candidate');
    expect(NycDistrictInventorySchema.safeParse({ kind: 'ok', districts: result }).success).toBe(
      false,
    );
  });
  it('rejects duplicate, incomplete, mismatched and conflicting data', () => {
    for (const bad of [
      csv(entry('001'), entry('001')),
      csv(entry('001'), entry('001', 'IN-PLAY', '61', 'Queens')),
      csv(entry('001'), entry('002', 'COMBINED INTO 001/61', '61', 'Queens')),
      csv(entry('001'), entry('002', 'COMBINED INTO 003/61')),
      csv(entry('001', 'COMBINED INTO 001/61')),
      csv(entry('001', 'IN-PLAY', '61', 'Kings', 'Example choice')),
      csv(entry('001').replace('11/03/2026', '11/04/2026')),
      csv(entry('001').replace('EDAD', 'Changed')),
      csv(entry('001').replace('IN-PLAY', 'TBD')),
      csv(entry('001').replace('Governor/Lieutenant Governor', 'State Senator')),
    ])
      expect(reconcileNycDistricts(bad, maps('61001'))).toBeNull();
    for (const bad of [
      maps('61001', '61001'),
      maps('61001', '61003'),
      maps('001'),
      maps('61001', '62001', '61002', '99999'),
    ])
      expect(reconcileNycDistricts(sample, bad)).toBeNull();
  });
  it('counts old voting districts only once across parties without treating an election as a seat list', () => {
    const districts = reconcileNycDistricts(sample, geo);
    if (!districts) throw Error('missing test districts');
    const office = {
      office_type_id: 'party-precinct-committee',
      district_key: 'tiger:vtd:36047000001',
      jurisdiction_key: 'party:NY:36047:democratic',
      placeholder: true,
    };
    expect(
      nycDistrictCounts(
        {
          kind: 'ok',
          election: '2026-11-03',
          map_revision: '2026-11-02',
          boe_sha256: NycDistrictInventorySchema.options[0].shape.boe_sha256.value,
          dcp_sha256: NycDistrictInventorySchema.options[0].shape.dcp_sha256.value,
          districts,
        },
        [
          office,
          { ...office, jurisdiction_key: 'party:NY:36047:republican' },
          { ...office, district_key: 'county_approx:party:NY:36047:democratic' },
        ],
      ),
    ).toMatchObject({
      vtd_2020: 1,
      placeholder_rows: 2,
      ed_2026: 3,
      combined_without_map: 1,
      reporting_on_map: 2,
    });
  });
  it('stops on a refusal without requesting results or caching the page', async () => {
    const bucket = createMemoryBucket();
    let n = 0;
    const ctx = fixtureContext({
      bucket,
      now: new Date('2026-12-20'),
      fetcher: {
        ...fakeFetcher(bucket, {}),
        stream: () => {
          n++;
          return Promise.resolve({
            kind: 'error' as const,
            status: 403,
            reason: 'http_status' as const,
          });
        },
      },
    });
    expect(await readNycDistrictInventory(ctx)).toEqual({ kind: 'refused' });
    expect(n).toBe(1);
    expect(bucket.keys()).toEqual([]);
  });
});
