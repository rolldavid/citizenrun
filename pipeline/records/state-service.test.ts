import { describe, expect, it } from 'vitest';
import { washingtonIngest } from './__fixtures__/build/zz-world.ts';
import { keepStateHistory } from './state-history.ts';
import { stateRecessPlan } from './state-recess.ts';
import { serviceDiagnostics, stateService } from './state-service.ts';
import type { RecordsRollCallRow } from './rows.ts';

function fixture() {
  const raw = washingtonIngest();
  const first = raw.rollCalls[0],
    vote = raw.memberVotes[0];
  if (!first || !vote) throw Error('missing fixture');
  const call = { ...first, kind: 'passage' as const, vote_date: '2024-04-21' };
  const office = 'wa-house-position';
  const offices = [{ source_key: office, office_type_id: 'state-house' }];
  const holder = {
    office_key: office,
    person_key: vote.person_key,
    until: null,
    since: '2023-01-01',
    term_end: null,
  };
  const today = '2026-12-21';
  const member = {
    body_key: call.body_key,
    person_key: vote.person_key,
    source_key: call.body_key + '|' + vote.person_key,
    office_key: office,
    first_day: '2022-10-01',
    last_day: null,
    is_current: true,
    complete: true,
    roll_calls_in_service: 1,
    roll_calls_linked: 1,
    votes_cast: 1,
  };
  const input = {
    today,
    windowFrom: '2021-01-01',
    service: stateService({ officeholders: [holder], offices }, today),
    existing: new Set<string>(),
    rollCalls: [call],
    memberVotes: [{ ...vote, option: 'yes' as const }],
    members: [member],
    measureSent: () => true,
    versionKnown: () => true,
  };
  return { call, vote, holder, member, offices, input };
}
describe('Dated choices from service before the recess window', () => {
  it('keeps one most recent classified passage for a missing voter and charges the whole roll', () => {
    const { call, member, vote, input } = fixture();
    const earlier = { ...call, source_key: 'earlier', vote_date: '2024-01-01' };
    const rollCalls = [earlier, call];
    const memberVotes = [
      { ...vote, roll_call_key: 'earlier' },
      ...input.memberVotes,
      { ...vote, person_key: 'former' },
    ];
    const plan = stateRecessPlan({ ...input, rollCalls, memberVotes });
    expect(plan.eligible).toBe(0);
    expect([...plan.retained]).toEqual([call.source_key]);
    expect(plan.history?.counts).toMatchObject({
      state_additional_calls: 1,
      state_additional_member_votes: 2,
      state_older_choice_calls: 1,
      state_holders_recovered_older_choice: 1,
    });
    expect(plan.history?.calls.map((r) => r.positions)).toEqual([{ yes: [member.person_key] }]);
    expect(
      stateRecessPlan({
        ...input,
        rollCalls: rollCalls.reverse(),
        memberVotes: memberVotes.reverse(),
      }).history,
    ).toEqual(plan.history);
  });
  it('cannot use a stale or ambiguous office, missing start, prior chamber, absence or unsupported roll', () => {
    const { call, member, holder, vote, offices, input } = fixture();
    const reject = (opts: Parameters<typeof stateRecessPlan>[0]) => {
      expect(stateRecessPlan(opts).retained.size).toBe(0);
    };
    const excluded: Partial<RecordsRollCallRow>[] = [
      { kind: 'unknown' },
      { kind: 'committee' },
      { kind: 'nomination' },
      { procedure: ['committee-passage'] },
      { tally_only: true },
      { measure_key: null },
      { source_url: 'http://example.test' },
      { cross_check: 'legistar' },
    ];
    for (const patch of excluded) reject({ ...input, rollCalls: [{ ...call, ...patch }] });
    reject({
      ...input,
      rollCalls: [{ ...call, version_key: 'missing' }],
      versionKnown: () => false,
    });
    reject({ ...input, measureSent: () => false });
    reject({ ...input, windowFrom: '2024-04-22' });
    reject({ ...input, windowFrom: null });
    reject({ ...input, memberVotes: [{ ...vote, option: 'excused' }] });
    reject({ ...input, memberVotes: [{ ...vote, option: 'present' }] });
    reject({ ...input, memberVotes: [] });
    reject({ ...input, members: [{ ...member, first_day: '2024-04-22' }] });
    reject({ ...input, members: [{ ...member, body_key: 'wa-senate' }] });
    reject({ ...input, members: [{ ...member, is_current: false }] });
    reject({ ...input, members: [{ ...member, office_key: 'new-position' }] });
    for (const officeholders of [
      [holder, holder],
      [{ ...holder, since: null }],
      [{ ...holder, since: '2024-04-22' }],
      [{ ...holder, until: '2024-12-31' }],
      [{ ...holder, term_end: '2025-01-01' }],
      [{ ...holder, since: '2027-01-01' }],
    ]) {
      reject({ ...input, service: stateService({ offices, officeholders }, input.today) });
    }
  });
  it('prioritizes a newer choice, with no archive fill and no credit from a non-choice', () => {
    const { call, vote, input } = fixture();
    const newer = { ...call, source_key: 'recent', vote_date: '2026-01-01' };
    const check = (option: 'no' | 'excused') =>
      stateRecessPlan({
        ...input,
        rollCalls: [call, newer],
        memberVotes: [...input.memberVotes, { ...vote, roll_call_key: newer.source_key, option }],
      });
    expect([...check('no').retained]).toEqual([newer.source_key]);
    expect([...check('excused').retained]).toEqual([call.source_key]);
    expect(
      stateRecessPlan({ ...input, existing: new Set([call.source_key]) }).history?.counts
        .state_older_choice_calls,
    ).toBe(0);
  });
  it('cannot exceed the vote budget to add an older choice, even with one matched current voter', () => {
    const { call, member, vote, input } = fixture();
    const retained = new Set<string>();
    const history = keepStateHistory({
      calls: [call],
      memberVotes: [...input.memberVotes, { ...vote, person_key: 'former' }],
      members: new Map([[member.person_key, member]]),
      receipts: new Map(),
      archive: { from: '2024-12-21', starts: new Map([[member.person_key, member.first_day]]) },
      retained,
      existing: new Set(),
      budget: { votes: 1, calls: 1 },
    });
    expect(history.calls).toEqual([]);
    expect(retained.size).toBe(0);
  });
  it('separates an undated office, a not-yet-observed session and a missing member link', () => {
    const { member, input } = fixture();
    const service = new Map(input.service);
    service.set('later', { office: 'new', since: '2026-12-01' });
    service.set('missing', { office: 'unlinked', since: '2026-01-01' });
    const current = new Map([
      [member.person_key, member.office_key],
      ['unknown', 'unknown'],
      ['later', 'new'],
      ['missing', 'unlinked'],
    ]);
    expect(serviceDiagnostics(current, service, [member], '2026-06-01')).toEqual({
      state_holders_missing_member_link: 1,
      state_holders_unconfirmed_service: 1,
      state_holders_without_in_term_roll: 1,
    });
  });
});
