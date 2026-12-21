import { rulesFor } from '@citizenrun/rules';
import type { BElection } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { COMMISSION_REF, ZZ_ELECTIONS } from '../../__fixtures__/s05/zz-elections.ts';
import { toRulesOfficeRef } from '../shared/office-ref.ts';
import { deadlinesState } from './deadlines-state.ts';

function run(
  type: string,
  schedule: string,
  trackSet: string,
  kind: 'primary' | 'general',
  today = '2026-12-21',
) {
  const rules = rulesFor('FL');
  const sample = ZZ_ELECTIONS[0];
  if (!sample || !rules) throw Error('missing test input');
  const ref = {
    ...COMMISSION_REF,
    office_type_id: type,
    template_key: type,
    partisan: type === 'us-house',
    track_set: trackSet,
    schedule,
    pay_annual_cents: 12_000_000,
  };
  const election: BElection = {
    ...sample,
    office_key: ref.slug,
    election_date: kind === 'primary' ? '2028-08-22' : '2028-11-07',
    kind,
    party: ref.partisan && kind === 'primary' ? 'democratic' : null,
  };
  const formulas = rules.filingTracks({
    office: toRulesOfficeRef(ref, 'FL'),
    contest: { date: election.election_date, kind, party: election.party },
  });
  const { tracks, facts } = deadlinesState({
    state: 'FL',
    today,
    now: new Date(today + 'T12:00:00Z'),
    rules,
    elections: [election],
    refs: [ref],
    newestRetrievedOn: null,
    placeholders: new Set(),
  });
  return { tracks, facts, formulas };
}

describe('Florida qualifying fee evidence', () => {
  it.each([
    ['us-house', 'fl_biennial', 'fl_federal', 'primary', 'party_primary', 6],
    ['us-house', 'fl_biennial', 'fl_federal', 'general', 'independent', 4],
    ['school-board', 'fl_school_board', 'fl_school_board', 'primary', 'nonpartisan', 4],
    ['trial-judge', 'fl_court_trial', 'fl_court_circuit', 'primary', 'nonpartisan', 4],
  ] as const)(
    'withholds %s %s %s %s without July 1 pay, preserving the legal rule',
    (type, schedule, set, kind, line, percent) => {
      for (const day of ['2026-12-21', '2027-08-01']) {
        const { formulas, tracks, facts } = run(type, schedule, set, kind, day);
        const proposed = formulas.find((t) => t.track === line);
        expect(proposed?.fee?.value).toEqual({ kind: 'percent_of_annual_pay', percent });
        expect(proposed?.alternatives[0]?.kind).toBe('petition_in_lieu_of_fee');
        const track = tracks.find((t) => t.track === line);
        expect(track).toMatchObject({
          fee_cents: null,
          closes_time: '12:00',
          petition_due: expect.any(String),
        });
        expect(track?.field_meta.fee_cents).toBeUndefined();
        expect(facts.some((f) => f.field === 'filing_fee_cents')).toBe(false);
      }
    },
  );
  it('retains free write-ins and the fixed special district fee', () => {
    const { tracks } = run(
      'fire-district-board',
      'fl_district_general',
      'fl_district_qualifying',
      'general',
    );
    expect(tracks.map((t) => [t.track, t.fee_cents])).toEqual([
      ['nonpartisan', 2500],
      ['write_in', 0],
    ]);
    expect(
      run('us-house', 'fl_biennial', 'fl_federal', 'general').tracks.find(
        (t) => t.track === 'write_in',
      )?.fee_cents,
    ).toBe(0);
  });
});
