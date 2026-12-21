import { rulesFor } from '@citizenrun/rules';
import type { BElection } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { COMMISSION_REF, ZZ_ELECTIONS } from '../../__fixtures__/s05/zz-elections.ts';
import type { OfficeRefRow } from '../shared/office-ref.ts';
import { deadlinesState } from './deadlines-state.ts';

function run(
  trackSet: string,
  schedule: string,
  officeType: string,
  kind: BElection['kind'] = 'general',
) {
  const sample = ZZ_ELECTIONS[0];
  if (!sample) throw new Error('missing sample');
  const ref: OfficeRefRow = {
    ...COMMISSION_REF,
    county_geoid: '29001',
    template_key: officeType,
    office_type_id: officeType,
    partisan: true,
    track_set: trackSet,
    schedule,
    // Neither population nor general turnout is the office-specific vote.
    population: 50000,
  };
  const election: BElection = {
    ...sample,
    office_key: ref.slug,
    election_date: kind === 'primary' ? '2026-08-04' : '2026-11-03',
    kind,
    party: null,
  };
  return deadlinesState({
    state: 'MO',
    today: '2026-01-20',
    now: new Date('2026-01-20T18:00:00Z'),
    elections: [election],
    refs: [ref],
    placeholders: new Set(),
    rules: rulesFor('MO'),
    newestRetrievedOn: null,
  });
}

describe('Missouri independent petitions without last-election voters for this office', () => {
  it.each([
    ['mo_partisan', 'mo_primary', 'state-house', 'the Secretary of State'],
    ['mo_partisan', 'mo_senate', 'state-senate', 'the Secretary of State'],
    ['mo_partisan', 'mo_primary', 'us-house', 'the Secretary of State'],
    ['mo_county_partisan', 'mo_county_presidential', 'sheriff', 'County election authority'],
    ['mo_county_partisan', 'mo_county_midterm', 'county-commission', 'County election authority'],
    ['mo_court_partisan', 'mo_court_circuit', 'trial-judge', 'the Secretary of State'],
    ['mo_court_partisan', 'mo_court_associate', 'trial-judge', 'the county election authority'],
  ] as const)(
    'keeps the formula, window and authority for %s %s %s',
    (set, schedule, type, authority) => {
      const { tracks, facts } = run(set, schedule, type);
      const track = tracks.find((t) => t.track === 'independent');
      expect(track).toMatchObject({
        fee_cents: 0,
        signatures: null,
        opens_on: '2024-11-06',
        petition_opens: set === 'mo_partisan' ? '2024-11-06' : null,
        petition_due: '2026-07-27',
        closes_on: '2026-07-27',
        closes_time: '17:00',
        where_to_file: authority,
        source_url: 'https://revisor.mo.gov/main/OneSection.aspx?section=115.329',
      });
      expect(track?.field_meta.signatures).toBeUndefined();
      expect(track?.quote).toContain('fifteenth Monday');
      expect(track?.field_meta.petition_due).toBeUndefined();
      expect(track?.field_meta.where_to_file).toMatchObject({
        source_url: 'https://revisor.mo.gov/main/OneSection.aspx?section=115.321',
        quote: expect.stringContaining('shall file a petition with'),
        rule_citation: expect.stringContaining(
          'RSMo 115.321.4 (signatures) — lesser of 10,000 or 2%',
        ),
      });
      expect(facts.some((f) => f.field === 'signatures_required')).toBe(false);
      expect(
        tracks.find((t) => t.track === 'write_in')?.field_meta.where_to_file?.rule_citation ?? '',
      ).not.toContain('115.321.4');
      const plan = rulesFor('MO')?.runPlan(type, 'independent', '2026-01-20');
      if (type === 'us-house') {
        expect(plan).toBeNull();
        return;
      }
      expect(plan?.steps.find((s) => s.id === 'file_paperwork')).toMatchObject({
        when: 'always',
        note: {
          ruleCitation: 'RSMo 115.321.4',
          quote: expect.stringContaining(
            'voters who voted at the last election for candidates for the office being sought or is equal to ten thousand voters, whichever is less.',
          ),
        },
      });
      expect(plan?.steps.find((s) => s.id === 'prepare_declaration')).toMatchObject({
        when: 'always',
        note: {
          ruleCitation: 'RSMo 115.327',
          quote: expect.stringContaining('shall be accompanied by a declaration of candidacy'),
        },
      });
    },
  );

  it.each(['governor', 'us-senate'])('retains the fixed statewide requirement for %s', (type) => {
    const { tracks, facts } = run('mo_partisan', 'mo_primary', type);
    const track = tracks.find((t) => t.track === 'independent');
    expect(track?.signatures).toBe(10000);
    expect(track?.field_meta.signatures?.rule_citation).toBe('RSMo 115.321.3');
    expect(facts.find((f) => f.field === 'signatures_required')?.value).toBe(10000);
    if (type === 'governor')
      expect(
        rulesFor('MO')
          ?.runPlan(type, 'independent', '2026-01-20')
          ?.steps.find((s) => s.id === 'file_paperwork')?.note?.ruleCitation,
      ).toBe('RSMo 115.321.3');
  });

  it('keeps retention and primary routes separate', () => {
    expect(
      run('mo_court_retention', 'mo_court_retention', 'trial-judge', 'retention').tracks,
    ).toEqual([]);
    const { tracks } = run('mo_county_partisan', 'mo_county_presidential', 'sheriff', 'primary');
    expect(tracks).toMatchObject([{ track: 'party_primary', fee_cents: 10000, signatures: null }]);
    expect(tracks[0]?.field_meta.where_to_file?.rule_citation).not.toContain('115.321');
  });
});
