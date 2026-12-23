import { describe, expect, it } from 'vitest';
import {
  SD_DEMOCRATIC_COUNTY_OFFICERS,
  SOURCE_IDS,
  parseSdDemocraticCountyOfficers,
  sdPartyPeriod,
} from './sd-party-batch1.ts';

function buildSdFixture(): string {
  const names = [
    'Beadle',
    'Brookings',
    'Brown',
    'Brule',
    'Clay',
    'Codington',
    'Custer',
    'Davison',
    'Day',
    'Grant',
  ];
  const counties = names
    .map((county, i) => {
      const ch = String.fromCharCode(65 + i);
      return `
      <div data-mesh-id="card-${String(i)}">
        <h2>${county}</h2>
        <p>Chair: Alice${ch} Example</p>
        <p>Vice Chair: Bob${ch} Sample</p>
        <a href="mailto:test@example.org">Email</a>
      </div>`;
    })
    .join('\n');
  const vacant = `<div data-mesh-id="card-v"><h2>Aurora</h2><p>Chair: Vacant</p><p>Vice Chair: Vacant</p></div>`;
  return `<!doctype html><html><head><title>County Parties | South Dakota Democratic Party</title></head><body>${vacant}${counties}</body></html>`;
}

describe('sd-party-batch1', () => {
  it('parses sitting South Dakota county chairs and vice chairs while skipping vacancies', () => {
    expect(SOURCE_IDS).toEqual(['sd-democratic-county-officers']);
    expect(sdPartyPeriod('2026-12-23')).toBe(true);
    const res = parseSdDemocraticCountyOfficers(buildSdFixture(), '2026-12-23');
    expect(res.kind).toBe('ok');
    if (res.kind !== 'ok') return;
    expect(res.directory).toBe(SD_DEMOCRATIC_COUNTY_OFFICERS.key);
    expect(res.rows).toHaveLength(20);
    expect(res.counts.droppedContact).toBe(0);
    expect(res.rows.find((r) => r.seat === 'Aurora County')).toBeUndefined();
  });
});
