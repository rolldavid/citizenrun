import { describe, expect, it } from 'vitest';
import { fakeFetcher, fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import {
  CA_LA_OFFICIALS,
  LA_CITY_COUNCIL_URL,
  LA_COUNTY_SUPERVISORS_URL,
  laCityOfficeTitle,
  parseLaArcgisRosters,
  readLaCityOfficials,
} from './ca-la-officials.ts';

const DAY = '2026-12-22';

function layerJson(rows: ReadonlyArray<{ District: number; NAME: string }>): string {
  return JSON.stringify({
    features: rows.map((row, idx) => ({
      attributes: {
        OBJECTID: idx + 1,
        NAME: row.NAME,
        District: row.District,
        District_Name: `${String(row.District)} - ${row.NAME}`,
      },
    })),
  });
}

describe('City of Los Angeles LAHub Boundaries officials adapter', () => {
  it('parses sitting city council and county supervisors while skipping vacant districts', () => {
    const council = layerJson([
      { District: 1, NAME: 'Elena Morales' },
      { District: 4, NAME: 'Vacant' },
      { District: 15, NAME: 'Arthur Hayes' },
    ]);
    const supervisors = layerJson([
      { District: 1, NAME: 'Simone Clark' },
      { District: 5, NAME: 'Devon Cho' },
    ]);
    const result = parseLaArcgisRosters(council, supervisors, DAY);
    expect(result.kind).toBe('ok');
    if (result.kind !== 'ok') return;
    expect(result.rows).toHaveLength(4);
    expect(result.counts.unread).toBe(1);
    expect(result.counts.droppedContact).toBe(0);
    expect(
      result.rows.map((r) => ({
        unit: r.unit.name,
        office: r.officeTitle,
        seat: r.seat,
        holder: r.holder?.full,
        exact: laCityOfficeTitle(r.unit.name, r.officeTitle ?? '', r.seat),
      })),
    ).toEqual([
      {
        unit: 'Los Angeles city',
        office: 'City Council Member',
        seat: 'District 1',
        holder: 'Elena Morales',
        exact: 'Los Angeles City Council Member, District 1',
      },
      {
        unit: 'Los Angeles city',
        office: 'City Council Member',
        seat: 'District 15',
        holder: 'Arthur Hayes',
        exact: 'Los Angeles City Council Member, District 15',
      },
      {
        unit: 'Los Angeles County',
        office: 'Supervisor',
        seat: 'District 1',
        holder: 'Simone Clark',
        exact: 'Los Angeles County Supervisor, District 1',
      },
      {
        unit: 'Los Angeles County',
        office: 'Supervisor',
        seat: 'District 5',
        holder: 'Devon Cho',
        exact: 'Los Angeles County Supervisor, District 5',
      },
    ]);
  });

  it('rejects out-of-range or duplicate districts and duplicate holders', () => {
    const dupSeat = layerJson([
      { District: 2, NAME: 'Elena Morales' },
      { District: 2, NAME: 'Arthur Hayes' },
    ]);
    expect(parseLaArcgisRosters(dupSeat, null, DAY).kind).toBe('format');

    const badDistrict = layerJson([{ District: 16, NAME: 'Elena Morales' }]);
    expect(parseLaArcgisRosters(badDistrict, null, DAY).kind).toBe('format');

    const dupPerson = layerJson([
      { District: 1, NAME: 'Elena Morales' },
      { District: 2, NAME: 'Elena Morales' },
    ]);
    expect(parseLaArcgisRosters(dupPerson, null, DAY).kind).toBe('format');
  });

  it('fetches both layers from maps.lacity.org via the adapter fetch class', async () => {
    const council = layerJson([{ District: 1, NAME: 'Elena Morales' }]);
    const supervisors = layerJson([{ District: 1, NAME: 'Simone Clark' }]);
    const bucket = createMemoryBucket();
    const fetcher = fakeFetcher(bucket, {
      [LA_CITY_COUNCIL_URL]: { body: council, contentType: 'application/json' },
      [LA_COUNTY_SUPERVISORS_URL]: { body: supervisors, contentType: 'application/json' },
    });
    const ctx = fixtureContext({ bucket, fetcher, now: new Date(`${DAY}T12:00:00Z`) });
    const result = await readLaCityOfficials(ctx);
    expect(result.kind).toBe('ok');
    if (result.kind !== 'ok') return;
    expect(result.directory).toBe(CA_LA_OFFICIALS.key);
    expect(result.rows).toHaveLength(2);
  });
});
