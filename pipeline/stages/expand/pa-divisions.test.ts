import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { FieldMetaRowSchema } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { PartyCommitteeSchema } from '../../templates/schema.ts';
import type { OfficeEntry } from '../../templates/schema.ts';
import { repoRoot } from '../shared/repo.ts';
import type { EntryTarget } from './offices.ts';
import {
  PHILADELPHIA_2026,
  divisionQuota,
  philadelphiaDivisions,
  philadelphiaReviewActive,
  reviewPhiladelphia,
} from './pa-divisions.ts';

const vtd = {
  source_key: 'tiger:vtd:42101000042',
  name: 'Precinct PHILADELPHIA WARD 03 PRECINCT 04 (2020 map)',
  level: 'special',
  jurisdiction_key: 'state:PA',
  geometry_quality: 'exact',
} as const;
const dem = ['WARD EXECUTIVE COMMITTEE 03-04 DEM  (VOTE FOR 2)', 'DEM', '03-04'] as const;
const rep = ['WARD EXECUTIVE COMMITTEE 03-04 REP (VOTE FOR 2)', 'REP', '03-04'] as const;
const active = ['0304'];
const rows = [dem, rep] as const;
const template = parse(readFileSync(join(repoRoot(), 'data/templates/pa/party.yaml'), 'utf8')) as {
  party_committee: unknown;
};
const [county, state] = PartyCommitteeSchema.parse(template.party_committee).offices;
if (!county || !state) throw new Error('missing PA party entries');
function target(key: string): EntryTarget {
  return {
    jurisdictionKey: 'party:PA:42101:' + key,
    jurisdictionName: 'Philadelphia County Party',
    jurisdictionKind: 'party',
    ownDistrictKey: vtd.source_key,
    exactViaKeys: [vtd.source_key],
    placeGeoid: null,
    countyGeoid: '42101',
    population: null,
    party: {
      key,
      selection: 'primary_ballot',
      meta: {
        source_url: null,
        quote: null,
        confidence: 'low',
        checked_at: PHILADELPHIA_2026.checkedAt,
      },
    },
    statewide: false,
  };
}
describe('Philadelphia Ward Executive Committee primary review', () => {
  it('counts capacities by exact division name and party, not VTD number or candidate count', () => {
    expect(reviewPhiladelphia([vtd], active, [rep, dem, rep, rep])).toMatchObject({
      groups: 2,
      rows: 4,
      exact: 1,
      democratic: 1,
      republican: 1,
      conflicts: [],
    });
    expect(reviewPhiladelphia([vtd], active, [...rows, [dem[0], 'NON', '03-04']])).toMatchObject({
      groups: 2,
      conflicts: ['DEM:0304'],
      democratic: 0,
      republican: 1,
    });
  });
  it('refuses incomplete, inconsistent, stale or ambiguous evidence', () => {
    expect(reviewPhiladelphia([vtd], active, [rep])).toBeNull();
    expect(reviewPhiladelphia([vtd], active, [rep, [dem[0], 'DEM', '03-05']])).toBeNull();
    expect(
      reviewPhiladelphia([vtd], active, [rep, [dem[0].replace('FOR 2', 'FOR 1'), 'DEM', '03-04']]),
    ).toBeNull();
    expect(
      reviewPhiladelphia([vtd], active, [rep, [dem[0].replace('WARD', 'STATE'), 'DEM', '03-04']]),
    ).toBeNull();
    expect(reviewPhiladelphia([vtd], ['0305'], rows)).toBeNull();
    expect(reviewPhiladelphia([vtd], [...active, ...active], rows)).toBeNull();
    expect(
      reviewPhiladelphia([vtd, { ...vtd, source_key: 'tiger:vtd:42101000043' }], active, rows),
    ).toBeNull();
    expect(reviewPhiladelphia([vtd, vtd], active, rows)).toBeNull();
    expect(reviewPhiladelphia([{ ...vtd, jurisdiction_key: 'state:NY' }], active, rows)).toBeNull();
    expect(
      reviewPhiladelphia(
        [{ ...vtd, name: vtd.name.replace('PRECINCT', 'DISTRICT') }],
        active,
        rows,
      ),
    ).toMatchObject({ exact: 0, democratic: 0, republican: 0 });
  });
  it('cannot apply even a coherent partial or changed map', () => {
    const day = '2026-12-21',
      now = new Date(day);
    expect(philadelphiaDivisions([vtd], day, now)).toBeNull();
    const altered = Array.from({ length: 1703 }, (_, i) => ({
      ...vtd,
      source_key: 'tiger:vtd:42101' + String(i).padStart(6, '0'),
      name:
        'Precinct PHILADELPHIA WARD ' +
        String(Math.floor(i / 40) + 1).padStart(2, '0') +
        ' PRECINCT ' +
        String((i % 40) + 1).padStart(2, '0') +
        ' (2020 map)',
    }));
    expect(philadelphiaDivisions(altered, day, now)).toBeNull();
  });
  it('only uses reviewed snapshots inside their verification window', () => {
    const checked = new Date(PHILADELPHIA_2026.checkedAt);
    expect(philadelphiaReviewActive('2026-12-20', checked)).toBe(true);
    expect(philadelphiaReviewActive('2026-12-20', new Date(checked.getTime() - 1))).toBe(false);
    expect(philadelphiaReviewActive('2026-12-19', checked)).toBe(false);
    expect(philadelphiaReviewActive('2027-04-01', new Date('2027-04-01T12:00:00.000Z'))).toBe(true);
    expect(philadelphiaReviewActive('2030-05-21', checked)).toBe(false);
    expect(philadelphiaReviewActive('2030-05-20', new Date('2030-05-21'))).toBe(false);
  });
  it('keeps the party-code conflict local and never mutates the statewide template', () => {
    const divisions = new Map([[vtd.source_key, '0304']]);
    expect(divisionQuota(county, target('democratic'), divisions)).toBeNull();
    expect(divisionQuota(state, target('republican'), divisions)).toBeNull();
    const q = divisionQuota(county, target('republican'), divisions);
    expect(q?.entry.placeholder).toBeUndefined();
    expect(q?.entry.key).toBe(county.key);
    expect(q?.entry.title).toContain('Ward Executive Committee Member');
    expect(q?.seats).toMatchObject({
      seats: 2,
      templateSeats: 2,
      meta: {
        source_url: PHILADELPHIA_2026.parties.republican.source_url,
        rule_citation: expect.stringContaining('03-04'),
      },
    });
    expect(FieldMetaRowSchema.safeParse(q?.seats.meta).success).toBe(true);
    expect(county.placeholder).toBe(true);
    expect(county.seats.count).toBeNull();
  });
  it('requires the reviewed district, party, county, position and selection method', () => {
    const a = target('democratic'),
      divisions = new Map([[a.ownDistrictKey, '0204']]);
    const change = (patch: Partial<OfficeEntry>) =>
      divisionQuota({ ...county, ...patch }, a, divisions);
    expect(change({})?.seats.meta.source_url).toBe(PHILADELPHIA_2026.parties.democratic.source_url);
    expect(change({ schedule: 'pa_party_state_committee' })).toBeNull();
    expect(change({ per_precinct: { name_pattern: 'Example' } })).toBeNull();
    expect(change({ title: 'Other' })).toBeNull();
    expect(divisionQuota(county, target('independent'), divisions)).toBeNull();
    expect(divisionQuota(county, { ...a, countyGeoid: '42003' }, divisions)).toBeNull();
    expect(
      divisionQuota(county, { ...a, party: target('republican').party }, divisions),
    ).toBeNull();
    expect(divisionQuota(county, { ...a, party: null }, divisions)).toBeNull();
    expect(
      divisionQuota(
        county,
        { ...a, ownDistrictKey: 'county_approx:' + a.jurisdictionKey },
        divisions,
      ),
    ).toBeNull();
    expect(divisionQuota(county, a, new Map())).toBeNull();
  });
});
