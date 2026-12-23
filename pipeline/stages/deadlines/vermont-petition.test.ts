import { rulesFor } from '@citizenrun/rules';
import type { BElection } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { COMMISSION_REF, ZZ_ELECTIONS } from '../../__fixtures__/s05/zz-elections.ts';
import type { OfficeRefRow } from '../shared/office-ref.ts';
import { deadlinesState } from './deadlines-state.ts';

function run(trackSet: string, schedule: string, officeType: string, date = '2027-03-02') {
  const sample = ZZ_ELECTIONS[0];
  if (!sample) throw new Error('missing sample');
  const ref: OfficeRefRow = {
    ...COMMISSION_REF,
    jurisdiction_kind:
      officeType === 'school-board'
        ? 'school_district'
        : officeType === 'mayor'
          ? 'city'
          : 'township',
    county_geoid: '50001',
    template_key: officeType,
    office_type_id: officeType,
    partisan: trackSet === 'vt_court_jp',
    track_set: trackSet,
    schedule,
    population: 50000,
  };
  const election: BElection = {
    ...sample,
    office_key: ref.slug,
    election_date: date,
    kind: 'general',
    party: null,
  };
  return deadlinesState({
    state: 'VT',
    today: '2026-12-20',
    now: new Date('2026-12-20T18:00:00Z'),
    elections: [election],
    refs: [ref],
    placeholders: new Set(),
    rules: rulesFor('VT'),
    newestRetrievedOn: null,
  });
}

describe('Vermont petition evidence without a municipal legal-voter count', () => {
  it.each([
    ['vt_muni_australian', 'vt_muni_town_meeting', 'township-board'],
    ['vt_school_australian', 'vt_school_annual', 'school-board'],
  ] as const)(
    'keeps the %s petition and its formula without turning a ceiling into a minimum',
    (set, schedule, type) => {
      const { tracks, facts } = run(set, schedule, type);
      expect(tracks).toHaveLength(1);
      const [track] = tracks;
      expect(track).toMatchObject({
        track: 'nonpartisan',
        opens_on: null,
        closes_on: '2027-01-25',
        closes_time: '17:00',
        petition_due: '2027-01-25',
        signatures: null,
        rule_citation: '17 V.S.A. § 2681(a)(1)(A)',
      });
      expect(track?.quote).toContain('sixth Monday');
      expect(track?.field_meta.signatures).toBeUndefined();
      expect(track?.field_meta.petition_due).toMatchObject({
        source_url: track?.source_url,
        quote: track?.quote,
        rule_citation: expect.stringContaining('§ 2681(b) (signatures)'),
      });
      expect(track?.field_meta.petition_due?.rule_citation).toContain(
        'one percent of the legal voters of the municipality, whichever is less',
      );
      expect(facts.map((f) => f.field)).toEqual(['filing_fee_cents', 'where_to_file']);
    },
  );

  it('preserves the independent justice window and identifies the separate signature provision', () => {
    const { tracks, facts } = run('vt_court_jp', 'vt_court_jp', 'trial-judge', '2028-11-07');
    expect(tracks).toHaveLength(1);
    const [track] = tracks;
    expect(track).toMatchObject({
      track: 'independent',
      opens_on: '2028-04-24',
      closes_on: '2028-07-17',
      closes_time: '17:00',
      petition_due: '2028-07-17',
      where_to_file: 'the town clerk',
      signatures: null,
      rule_citation: '17 V.S.A. §§ 2402(d)(1)(B), 2103(13)',
    });
    expect(track?.quote).toContain('third Monday in July');
    expect(track?.field_meta.petition_due?.quote).toBe(track?.quote);
    expect(track?.field_meta.petition_due?.rule_citation).toContain(
      '§ 2402(b)(1)(E) (signatures) — for justice of the peace, 30 or one percent',
    );
    expect(facts.some((f) => f.field === 'signatures_required')).toBe(false);
  });

  it('does not attribute a signature clause to an earlier session law for the deadline', () => {
    const [track] = run('vt_court_jp', 'vt_court_jp', 'trial-judge', '2024-11-05').tracks;
    // August 16 was Bennington Battle Day. Keep the prior holiday-adjusted deadline.
    expect(track).toMatchObject({ signatures: null, petition_due: '2024-08-19' });
    expect(track?.field_meta.petition_due).toBeUndefined();
    expect(track?.rule_citation).toContain('before 2025');
  });

  it.each([
    ['vt_muni_burlington_mayor_filing', 'vt_muni_burlington_mayor', 'mayor', 150],
    ['vt_muni_rutland', 'vt_muni_rutland_odd', 'mayor', 35],
    ['vt_school_rutland_city', 'vt_school_annual', 'school-board', 35],
  ] as const)('preserves the exact %s charter threshold', (set, schedule, type, expected) => {
    const { tracks, facts } = run(set, schedule, type);
    expect(tracks[0]?.signatures).toBe(expected);
    expect(facts.find((f) => f.field === 'signatures_required')?.value).toBe(expected);
  });

  it('adds no petition to a floor election', () => {
    expect(run('vt_muni_floor', 'vt_muni_town_meeting', 'township-board').tracks).toEqual([]);
  });
});
