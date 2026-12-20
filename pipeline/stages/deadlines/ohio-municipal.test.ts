import { rulesFor } from '@citizenrun/rules';
import type { BElection } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import {
  COMMISSION_REF,
  ZZ_ELECTIONS,
  ZZ_NOW,
  ZZ_TODAY,
} from '../../__fixtures__/s05/zz-elections.ts';
import type { OfficeRefRow } from '../shared/office-ref.ts';
import { deadlinesState } from './deadlines-state.ts';

const city: OfficeRefRow = {
  ...COMMISSION_REF,
  jurisdiction_kind: 'city',
  jurisdiction_key: 'census:209051',
  district_key: 'tiger:place:3935476',
  county_geoid: '39049',
  template_key: 'city-council-at-large',
  office_type_id: 'city-council',
  partisan: null,
  seats: 3,
  schedule: 'oh_municipal_primary',
  track_set: 'oh_partisan',
};
function run(
  patch: Partial<OfficeRefRow>,
  general = false,
  date = general ? '2027-11-02' : '2027-05-04',
) {
  const ref = { ...city, ...patch };
  const sample = ZZ_ELECTIONS[0];
  if (!sample) throw new Error('missing sample');
  const election: BElection = {
    ...sample,
    office_key: ref.slug,
    election_date: date,
    kind: general ? 'general' : 'primary',
    party: general ? null : 'democratic',
  };
  return deadlinesState({
    state: 'OH',
    today: ZZ_TODAY,
    now: ZZ_NOW,
    elections: [election],
    refs: [ref],
    placeholders: new Set(),
    rules: rulesFor('OH'),
    newestRetrievedOn: null,
  });
}

describe('Ohio 2027 municipal schedule review', () => {
  it('requires exact municipal IDs and supports the at-large and ward routes on the board schedule', () => {
    const reynoldsburg = { jurisdiction_key: 'census:172406', seats: 1 };
    const formerWardTemplate = 'city-council-7-wards';
    const ward = {
      ...reynoldsburg,
      template_key: formerWardTemplate,
      district_key: 'parent_fallback:census:172406:ward-4',
    };
    const president = {
      ...reynoldsburg,
      template_key: 'city-council-president',
      office_type_id: 'city-officer',
      district_key: 'tiger:place:3966390',
    };
    for (const office of [city, president, ward]) {
      const primary = run(office);
      expect(primary.counts).toMatchObject({ municipal_confirmed: 1, rule_implausible: 0 });
      expect(primary.tracks.find((t) => t.track === 'party_primary')).toMatchObject({
        fee_cents: 4500,
        signatures: office === ward ? 25 : 50,
        closes_on: '2027-02-03',
        field_meta: {
          fee_cents: {
            source_url: expect.stringContaining('franklincountyohio.gov/'),
            quote: expect.stringContaining('$45.00'),
          },
        },
      });
      expect(run(office, true).tracks.find((t) => t.track === 'independent')).toMatchObject({
        fee_cents: 4500,
        signatures: null,
        closes_on: '2027-05-03',
      });
    }
    for (const patch of [
      { ...ward, district_key: 'parent_fallback:census:172406:ward-5' },
      { ...ward, district_key: 'parent_fallback:census:209051:ward-1' },
      { ...president, seats: 2 },
      { ...ward, jurisdiction_key: 'census:209051' },
      { ...city, district_key: 'tiger:place:3966390' },
      { ...city, partisan: false },
    ])
      expect(run(patch).tracks).toEqual([]);
  });
  it('withholds contradicted partisan tracks and their headlines without blocking the stage', () => {
    for (const general of [false, true]) {
      const result = run(
        { jurisdiction_key: 'census:110737', district_key: 'tiger:place:3922694' },
        general,
      );
      expect(result.counts).toMatchObject({ municipal_conflict: 1, rule_implausible: 0 });
      expect(result.tracks).toEqual([]);
      expect(result.facts).toEqual([]);
      expect(result.checks.every((c) => c.passed)).toBe(true);
    }
  });
  it('preserves only the Whitehall general write-in for the at-large seats and president', () => {
    for (const patch of [
      {},
      { template_key: 'city-council-president', office_type_id: 'city-officer', seats: 1 },
    ]) {
      const office = {
        ...patch,
        jurisdiction_key: 'census:209054',
        district_key: 'tiger:place:3984742',
      };
      expect(run(office).tracks).toEqual([]);
      expect(run(office, true).tracks.map((t) => t.track)).toEqual(['write_in']);
    }
  });

  it('retains the Brice general write-in and withholds the default August petition', () => {
    const brice = {
      jurisdiction_key: 'census:172409',
      district_key: 'tiger:place:3908532',
      template_key: 'village-council',
      population: 140,
      partisan: false,
      schedule: 'oh_municipal_general',
      track_set: 'oh_nonpartisan',
    };
    const result = run(brice, true);
    expect(result.counts).toMatchObject({ municipal_write_in_only: 1 });
    expect(result.tracks.map((t) => [t.track, t.closes_on, t.fee_cents])).toEqual([
      ['write_in', '2027-08-23', null],
    ]);
    expect(
      run(
        { ...brice, jurisdiction_key: 'census:110738', district_key: 'tiger:place:3933740' },
        true,
      ).tracks.find((t) => t.track === 'nonpartisan')?.fee_cents,
    ).toBe(3000);
  });
  it('flags other default routes without confirming them and leaves other years unchanged', () => {
    const other = run({ jurisdiction_key: 'census:990001' });
    expect(other.counts).toMatchObject({ municipal_review: 1, municipal_confirmed: 0 });
    expect(other.tracks.find((t) => t.track === 'party_primary')?.fee_cents).toBeNull();
    const later = run({ jurisdiction_key: 'census:110737' }, false, '2029-05-08');
    expect(later.counts).not.toHaveProperty('municipal_review');
    expect(later.tracks.some((t) => t.track === 'party_primary')).toBe(true);
  });
});
