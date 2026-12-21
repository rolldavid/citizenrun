import { rulesFor } from '@citizenrun/rules';
import type { BElection } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { COMMISSION_REF, ZZ_ELECTIONS } from '../../__fixtures__/s05/zz-elections.ts';
import type { OfficeRefRow } from '../shared/office-ref.ts';
import { deadlinesState } from './deadlines-state.ts';

const rules = rulesFor('NJ');
function run(
  officeType: string,
  schedule: string,
  trackSet: string,
  primary: string,
  general: string | null,
) {
  const sample = ZZ_ELECTIONS[0];
  if (!sample) throw new Error('missing election fixture');
  const ref: OfficeRefRow = {
    ...COMMISSION_REF,
    jurisdiction_kind: trackSet === 'nj_partisan' ? 'state' : 'county',
    county_geoid: trackSet === 'nj_partisan' ? null : '34001',
    template_key: officeType,
    office_type_id: officeType,
    partisan: true,
    track_set: trackSet,
    schedule,
    population: 89000,
  };
  const elections: BElection[] = [
    {
      ...sample,
      office_key: ref.slug,
      source_key: 'p',
      election_date: primary,
      kind: 'primary',
      party: 'democratic',
    },
  ];
  if (general)
    elections.push({
      ...sample,
      office_key: ref.slug,
      source_key: 'g',
      election_date: general,
      kind: 'general',
      party: null,
    });
  return deadlinesState({
    state: 'NJ',
    today: '2026-12-20',
    now: new Date('2026-12-20T19:00:00Z'),
    elections,
    refs: [ref],
    placeholders: new Set(),
    rules,
    newestRetrievedOn: null,
  });
}

describe('New Jersey petitions without prior Assembly vote totals', () => {
  it.each([
    ['county-commission', 'nj_county_annual', 'nj_county_partisan', '19:23-8(b)'],
    [
      'party-precinct-committee',
      'nj_party_county_committee',
      'nj_party_county_committee',
      '19:23-8(d), (e)',
    ],
  ])('preserves the primary deadline and formula for %s', (type, schedule, trackSet, section) => {
    const { tracks, facts } = run(type, schedule, trackSet, '2027-06-08', null);
    expect(tracks).toHaveLength(1);
    expect(tracks[0]).toMatchObject({
      signatures: null,
      petition_due: '2027-03-29',
      closes_time: '16:00',
      track: 'party_primary',
    });
    expect(tracks[0]?.field_meta.signatures).toBeUndefined();
    expect(facts.some((f) => f.field === 'signatures_required')).toBe(false);
    const note = rules
      ?.runPlan(type, 'party_primary', '2027-03-01')
      ?.steps.find((s) => s.id === 'prepare_declaration')?.note;
    expect(note?.ruleCitation).toBe('N.J.S.A. ' + section);
    expect(note?.quote).toContain('last preceding primary election');
  });
  it.each([
    ['state-house', 'nj_assembly', '2027-06-08', '2027-11-02', 250],
    ['us-house', 'nj_federal', '2028-06-06', '2028-11-07', 500],
    ['governor', 'nj_governor', '2029-06-05', '2029-11-06', 2500],
  ] as const)(
    'withholds the direct petition ceiling without changing the primary minimum for %s',
    (type, schedule, primary, general, count) => {
      const { tracks } = run(type, schedule, 'nj_partisan', primary, general);
      expect(tracks.find((t) => t.track === 'party_primary')?.signatures).toBe(count);
      expect(tracks.find((t) => t.track === 'independent')).toMatchObject({
        signatures: null,
        petition_due: primary,
      });
      const note = rules
        ?.runPlan(type, 'independent', '2027-01-01')
        ?.steps.find((s) => s.id === 'prepare_declaration')?.note;
      expect(note?.quote).toContain('last preceding general election');
      const primaryPlan = rules?.runPlan(type, 'party_primary', '2027-01-01');
      if (type === 'us-house') {
        expect(primaryPlan).toBeNull();
        expect(
          rules
            ?.runPlan(type, 'independent', '2027-01-01')
            ?.steps.some((s) => s.id === 'register_committee'),
        ).toBe(false);
      } else
        expect(primaryPlan?.steps.find((s) => s.id === 'prepare_declaration')?.note).toBeNull();
    },
  );
});
