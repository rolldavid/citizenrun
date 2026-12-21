import { rulesFor } from '@citizenrun/rules';
import type { BElection } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { COMMISSION_REF, ZZ_ELECTIONS } from '../../__fixtures__/s05/zz-elections.ts';
import type { OfficeRefRow } from '../shared/office-ref.ts';
import { deadlinesState } from './deadlines-state.ts';

function run(type: string, local = false) {
  const ref: OfficeRefRow = {
    ...COMMISSION_REF,
    jurisdiction_kind: local ? 'school_district' : 'state',
    county_geoid: null,
    template_key: type,
    office_type_id: type,
    partisan: !local,
    track_set: local ? 'ny_school_city_petition' : 'ny_partisan',
    schedule: local ? 'ny_school_annual' : 'ny_primary_general',
    population: 1000000,
  };
  const sample = ZZ_ELECTIONS[0];
  if (!sample) throw new Error('missing election fixture');
  const primary: BElection = {
    ...sample,
    office_key: ref.slug,
    source_key: 'primary',
    election_date: '2028-06-27',
    kind: 'primary',
    party: 'republican',
  };
  const general: BElection = {
    ...primary,
    source_key: 'general',
    election_date: local ? '2028-05-16' : '2028-11-07',
    kind: 'general',
    party: null,
  };
  return deadlinesState({
    state: 'NY',
    today: '2026-12-20',
    now: new Date('2026-12-20T19:00:00Z'),
    elections: local ? [general] : [primary, general],
    refs: [ref],
    placeholders: new Set(),
    rules: rulesFor('NY'),
    newestRetrievedOn: null,
  });
}
describe('New York statutory petition limits', () => {
  it('preserves unrelated exact city school requirements', () => {
    const { tracks, facts } = run('school-board', true);
    expect(tracks.map((t) => t.signatures)).toEqual([100]);
    expect(facts.find((f) => f.field === 'signatures_required')?.value).toBe(100);
  });
  it.each([
    'us-house',
    'us-senate',
    'state-senate',
    'state-house',
    'governor',
    'state-treasurer',
    'attorney-general',
    'statewide-executive-other',
  ])('does not report a statutory maximum as the required number for %s', (type) => {
    const { tracks, facts } = run(type);
    expect(tracks.map((t) => t.track).sort()).toEqual(['independent', 'party_primary', 'write_in']);
    for (const t of tracks) {
      expect(t.signatures).toBeNull();
      expect(t.field_meta.signatures).toBeUndefined();
      expect(t.petition_due).toBe(t.closes_on);
      expect(t.petition_opens).not.toBeNull();
      expect(t.rule_citation).toContain('6-158');
      expect(t.rule_citation).not.toContain('6-136');
      expect(t.rule_citation).not.toContain('6-142');
    }
    expect(facts.some((f) => f.field === 'signatures_required')).toBe(false);
  });
});
