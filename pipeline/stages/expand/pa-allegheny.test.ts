import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { FieldMetaRowSchema } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { PartyCommitteeSchema } from '../../templates/schema.ts';
import { repoRoot } from '../shared/repo.ts';
import type { EntryTarget } from './offices.ts';
import {
  ALLEGHENY_2026,
  alleghenyQuota,
  alleghenyPrecincts,
  alleghenyReviewActive,
  reviewAllegheny,
} from './pa-allegheny.ts';

const vtd = {
  source_key: 'tiger:vtd:42003000042',
  name: 'Precinct EXAMPLE WARD 03 DISTRICT 04 (2020 map)',
  level: 'special',
  jurisdiction_key: 'state:PA',
  geometry_quality: 'exact',
} as const;
const female = [
  'DEM County Committee Female Member Example Ward 3 District 4',
  'DEM',
  1,
  'Allegheny',
] as const;
const male = [
  'DEM County Committee Male Member Example Ward 3 District 4',
  null,
  1,
  'Allegheny',
] as const;
const rows = [female, male] as const;
const template = parse(readFileSync(join(repoRoot(), 'data/templates/pa/party.yaml'), 'utf8')) as {
  party_committee: unknown;
};
const [county, state] = PartyCommitteeSchema.parse(template.party_committee).offices;
if (!county || !state) throw new Error('missing PA party entries');
function target(key: string): EntryTarget {
  return {
    jurisdictionKey: 'party:PA:42003:' + key,
    jurisdictionName: 'Allegheny County Democratic Party',
    jurisdictionKind: 'party',
    ownDistrictKey: vtd.source_key,
    exactViaKeys: [vtd.source_key],
    placeGeoid: null,
    countyGeoid: '42003',
    population: null,
    party: {
      key,
      selection: 'primary_ballot',
      meta: {
        source_url: null,
        quote: null,
        confidence: 'low',
        checked_at: ALLEGHENY_2026.checkedAt,
      },
    },
    statewide: false,
  };
}
describe('Allegheny Democratic committee capacity', () => {
  it('requires a pair of complementary one-member contests with exact county, caption and party', () => {
    expect(reviewAllegheny([vtd], rows)).toMatchObject({
      primary: 1,
      districts: 1,
      agreed: 1,
      excluded: [],
    });
    expect(reviewAllegheny([vtd], [male])).toBeNull();
    expect(reviewAllegheny([vtd], [...rows, female])).toBeNull();
    expect(reviewAllegheny([vtd], [female, [male[0], 'REP', 1, 'Allegheny']])).toBeNull();
    expect(reviewAllegheny([vtd], [female, [male[0], null, 2, 'Allegheny']])).toBeNull();
    expect(reviewAllegheny([vtd], [female, [male[0], null, 1, 'Other']])).toBeNull();
    expect(
      reviewAllegheny([vtd], [female, [male[0].replace('DEM', 'REP'), null, 1, 'Allegheny']]),
    ).toBeNull();
  });
  it('withholds a whole municipality on changed districts, splits or duplicate VTD names', () => {
    const next = { ...vtd, source_key: 'tiger:vtd:42003000043' };
    for (const name of [
      vtd.name,
      vtd.name.replace('04', '05'),
      vtd.name.replace('04', '04 (CD 17)'),
    ])
      expect(reviewAllegheny([vtd, { ...next, name }], rows)).toMatchObject({
        agreed: 0,
        excluded: ['EXAMPLE'],
      });
    expect(reviewAllegheny([vtd, vtd], rows)).toBeNull();
    expect(reviewAllegheny([{ ...vtd, level: 'county' }], rows)).toBeNull();
    expect(reviewAllegheny([{ ...vtd, jurisdiction_key: 'state:OH' }], rows)).toBeNull();
    expect(reviewAllegheny([{ ...vtd, name: vtd.name.replace('2020', '2026') }], rows)).toBeNull();
  });
  it('requires the complete reviewed map and a current review of both sources', () => {
    const now = new Date(ALLEGHENY_2026.checkedAt);
    expect(alleghenyReviewActive('2026-12-20', now)).toBe(true);
    expect(alleghenyReviewActive('2026-12-20', new Date(now.getTime() - 1))).toBe(false);
    expect(alleghenyReviewActive('2027-04-01', new Date('2027-04-01T12:00:00.000Z'))).toBe(true);
    expect(alleghenyReviewActive('2028-04-25', now)).toBe(false);
    expect(alleghenyReviewActive('2026-12-20', new Date('2028-04-25'))).toBe(false);
    expect(alleghenyPrecincts([vtd], '2026-12-20', now)).toBeNull();
    const changed = Array.from({ length: 1325 }, (_, i) => ({
      ...vtd,
      source_key: 'tiger:vtd:42003' + String(i).padStart(6, '0'),
    }));
    expect(alleghenyPrecincts(changed, '2026-12-20', now)).toBeNull();
  });
  it('updates only the checked precinct template and keeps null term years', () => {
    const checked = new Map([[vtd.source_key, 'EXAMPLE WARD 03 DISTRICT 04']]);
    const dem = target('democratic');
    const quota = alleghenyQuota(county, dem, checked);
    expect(quota?.seats).toMatchObject({ seats: 2, templateSeats: 2 });
    expect(FieldMetaRowSchema.parse(quota?.seats.meta).second_source_url).toBe(
      ALLEGHENY_2026.primary,
    );
    expect(quota?.entry.placeholder).toBeUndefined();
    expect(quota?.entry.term_years).toBeNull();
    expect(county.placeholder).toBe(true);
    expect(alleghenyQuota(state, dem, checked)).toBeNull();
    expect(alleghenyQuota(county, target('republican'), checked)).toBeNull();
    expect(alleghenyQuota(county, { ...dem, countyGeoid: '42101' }, checked)).toBeNull();
    expect(alleghenyQuota(county, dem, new Map())).toBeNull();
  });
});
