import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { bucketKeys } from '../../lib/bucket.ts';
import type { RunContext } from '../../lib/runner.ts';
import {
  DOLA_DATASET,
  DOLA_FILES,
  dolaSpecialDistrictStatus,
  readDolaCounties,
  readDolaGovernments,
} from '../../sources/sd-rosters.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import { coDolaInactiveUnits, findCoDolaInactiveUnits } from './co-dola-inactive.ts';
import type { ExpandUnit } from './units.ts';

function unit(overrides: Partial<ExpandUnit> & Pick<ExpandUnit, 'key' | 'name'>): ExpandUnit {
  return {
    kind: 'special_district',
    population: null,
    censusActive: true,
    timezone: 'America/Denver',
    unitTypeCode: null,
    functionName: '99 - OTHER MULTI-FUNCTION DISTRICTS',
    schoolLevel: null,
    countyGeoid: '08059',
    placeGeoid: null,
    ownDistrictKey: `county_approx:${overrides.key}`,
    exactViaKeys: ['tiger:county:08059'],
    ...overrides,
  };
}

const LGINFO = [
  '"LG_ID","DLGNAME","ABBREV_NAME","LGTYPE_ID","TYPENAME","TYPE_CATEGORY","STATUTE","LGSTATUS_ID","DESCRIPTION","URL","PREV_NAME"',
  '"64001","Fixture Mesa Fire Protection District","Fixture Mesa F.P.D.",8,"Fire Protection Districts","Independent Local District","32-1-103",1,"Active","www.fixture-mesa-fire.org",NA',
  '"64002","Fixture Creek Metropolitan District No. 1","Fixture Creek M.D. 1",11,"Metropolitan Districts","Independent Local District","32-1-103",2,"Inactive",NA,NA',
  '"64003","Fixture Gulch Metropolitan District","Fixture Gulch M.D.",11,"Metropolitan Districts","Independent Local District","32-1-103",3,"Dissolved",NA,NA',
  '"64004","Fixture Reborn Metropolitan District","Fixture Reborn M.D.",11,"Metropolitan Districts","Independent Local District","32-1-103",3,"Dissolved",NA,NA',
  '"64005","Fixture Reborn Metropolitan District","Fixture Reborn M.D.",11,"Metropolitan Districts","Independent Local District","32-1-103",1,"Active",NA,NA',
  '"64006","Fixture Town, Town of","Town of Fixture",5,"Statutory Towns","Municipality","31-1-203",2,"Inactive",NA,NA',
  '"64007","Fixture Split Metro District","Fixture Split M.D.",11,"Metropolitan Districts","Independent Local District","32-1-103",2,"Inactive",NA,NA',
].join('\n');

const LG2CNTY = [
  '"LG_ID","COUNTY","BEGIN_DATE","END_DATE"',
  '"64001","059",1995-01-01,NA',
  '"64002","059",2010-01-01,NA',
  '"64003","059",2005-01-01,NA',
  '"64004","059",2000-01-01,NA',
  '"64005","059",2020-01-01,NA',
  '"64007","001",2015-01-01,NA',
].join('\n');

describe('CO DOLA inactive special district filtering', () => {
  it('filters Inactive and Dissolved special districts while keeping Active, re-formed, county-mismatched, and municipal units', async () => {
    const status = dolaSpecialDistrictStatus({
      governments: await readDolaGovernments(Readable.from([LGINFO])),
      counties: await readDolaCounties(Readable.from([LG2CNTY])),
    });
    expect(status.active.map((d) => d.lgId)).toEqual(['64001', '64005']);
    expect(status.inactive.map((d) => [d.lgId, d.status])).toEqual([
      ['64002', 'Inactive'],
      ['64003', 'Dissolved'],
      ['64004', 'Dissolved'],
      ['64007', 'Inactive'],
    ]);

    const units: ExpandUnit[] = [
      unit({ key: 'census:100001', name: 'Fixture Mesa Fire Protection District' }),
      unit({ key: 'census:100002', name: 'Fixture Creek Metro District 1' }),
      unit({ key: 'census:100003', name: 'Fixture Gulch Metropolitan District' }),
      unit({ key: 'census:100004', name: 'Fixture Reborn Metropolitan District' }),
      unit({ key: 'census:100005', name: 'Fixture Town', kind: 'city' }),
      unit({
        key: 'census:100006',
        name: 'Fixture Split Metro District',
        countyGeoid: '08059', // DOLA inactive record is in county 08001, not 08059
      }),
      unit({
        key: 'census:100007',
        name: 'Fixture Split Metro District',
        countyGeoid: '08001',
      }),
    ];

    const filtered = findCoDolaInactiveUnits(units, status);
    expect([...filtered].sort()).toEqual(['census:100002', 'census:100003', 'census:100007']);
  });

  it('reads stored DOLA lginfo.csv and lg2cnty.csv from the bucket without network fetches and returns empty when absent', async () => {
    const bucket = createMemoryBucket();
    const ctx = {
      bucket,
      log: { info: () => {}, warn: () => {}, error: () => {} },
    } as unknown as RunContext;
    const units = [
      unit({ key: 'census:100002', name: 'Fixture Creek Metropolitan District No. 1' }),
      unit({ key: 'census:100001', name: 'Fixture Mesa Fire Protection District' }),
    ];

    expect((await coDolaInactiveUnits(ctx, units)).size).toBe(0);

    await bucket.putBytes(
      bucketKeys.dataset(DOLA_DATASET, '2026-12-20', DOLA_FILES.info),
      Buffer.from(LGINFO),
      'text/csv',
    );
    await bucket.putBytes(
      bucketKeys.dataset(DOLA_DATASET, '2026-12-20', DOLA_FILES.counties),
      Buffer.from(LG2CNTY),
      'text/csv',
    );

    expect([...(await coDolaInactiveUnits(ctx, units))]).toEqual(['census:100002']);
  });
});
