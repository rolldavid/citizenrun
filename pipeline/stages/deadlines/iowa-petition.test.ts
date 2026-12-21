import { rulesFor } from '@citizenrun/rules';
import type { BElection } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { COMMISSION_REF, ZZ_ELECTIONS } from '../../__fixtures__/s05/zz-elections.ts';
import type { OfficeRefRow } from '../shared/office-ref.ts';
import { deadlinesState } from './deadlines-state.ts';

function run(trackSet: string, officeType: string) {
  const sample = ZZ_ELECTIONS[0];
  if (!sample) throw new Error('missing sample');
  const ref: OfficeRefRow = {
    ...COMMISSION_REF,
    jurisdiction_kind: 'school_district',
    county_geoid: '19001',
    template_key: officeType,
    office_type_id: officeType,
    partisan: false,
    track_set: trackSet,
    schedule: 'ia_school_regular',
    population: 50000,
  };
  const election: BElection = {
    ...sample,
    office_key: ref.slug,
    election_date: '2027-11-02',
    kind: 'general',
    party: null,
  };
  return deadlinesState({
    state: 'IA',
    today: '2026-12-20',
    now: new Date('2026-12-20T18:00:00Z'),
    elections: [election],
    refs: [ref],
    placeholders: new Set(),
    rules: rulesFor('IA'),
    newestRetrievedOn: null,
  });
}

describe('Iowa school petitions', () => {
  it('does not turn the school registration formula into ten signatures, even with population', () => {
    const { tracks, facts } = run('ia_school_nonpartisan', 'school-board');
    const [track] = tracks;
    expect(track).toMatchObject({
      petition_due: '2027-09-16',
      closes_on: '2027-09-16',
      closes_time: '17:00',
      signatures: null,
    });
    expect(track?.field_meta.signatures).toBeUndefined();
    expect(facts.some((f) => f.field === 'signatures_required')).toBe(false);
    expect(track?.quote).toContain('county commissioner of elections');
    const prepare = rulesFor('IA')
      ?.runPlan('school-board', 'nonpartisan', '2027-08-23')
      ?.steps.find((s) => s.id === 'prepare_declaration');
    expect(prepare?.when).toBe('always');
    expect(prepare?.note?.ruleCitation).toContain('affidavit');
    expect(prepare?.note?.quote).toContain('registered voters of the school district');
    expect(prepare?.note?.quote).toContain('registered voters in the director district');
    expect(prepare?.note?.quote).toContain('need not be more than fifty');
  });

  it('keeps the fixed fifty for a merged area director, with the board secretary', () => {
    const { tracks } = run('ia_school_college', 'community-college-board');
    const [track] = tracks;
    expect(track).toMatchObject({ petition_due: '2027-09-16', signatures: 50 });
    expect(track?.quote).toContain('secretary of the board');
    expect(track?.field_meta.signatures?.rule_citation).toBe('Iowa Code § 260C.15(2)');
  });
});
