import { describe, expect, it } from 'vitest';
import { washingtonIngest } from './__fixtures__/build/zz-world.ts';
import { stateRecessKeys, STATE_RECESS_CALLS } from './state-recess.ts';
import type { RecordsRollCallRow } from './rows.ts';

function example() {
  const input = washingtonIngest();
  const call = input.rollCalls[0];
  const vote = input.memberVotes[0];
  if (!call || !vote) throw Error('missing fixture');
  const member = {
    body_key: call.body_key,
    person_key: vote.person_key,
    source_key: call.body_key + '|' + vote.person_key,
    office_key: 'wa-house-position',
    first_day: '2025-01-01',
    last_day: null,
    is_current: true,
    complete: true,
    roll_calls_in_service: 1,
    roll_calls_linked: 1,
    votes_cast: 1,
  };
  const options = {
    today: '2026-12-20',
    rollCalls: [call],
    memberVotes: [vote],
    members: [member],
    measureSent: () => true,
    versionKnown: () => true,
  };
  return { call, vote, member, options };
}
describe('state roll calls across recess', () => {
  it('keeps reported passage without promoting unknown motions', () => {
    const { options, call } = example();
    expect(stateRecessKeys(options)).toEqual(new Set([call.source_key]));
    expect(call.kind).toBe('unknown');
    expect(
      stateRecessKeys({ ...options, rollCalls: [{ ...call, kind: 'passage', procedure: [] }] })
        .size,
    ).toBe(1);
  });
  it('requires affirmative chamber evidence and an in-window sourced measure', () => {
    const { options, call } = example();
    const excluded: Partial<RecordsRollCallRow>[] = [
      { vote_date: '2026-12-21' },
      { vote_date: '2024-12-19' },
      { tally_only: true },
      { cross_check: 'legistar' },
      { source_url: 'http://example.test' },
      { kind: 'committee' },
      { kind: 'nomination' },
      { kind: 'procedure' },
      { procedure: [] },
      { procedure: ['committee-passage'], kind: 'passage' },
      { procedure: ['passage', 'committee'] },
      { measure_key: null },
    ];
    for (const row of excluded)
      expect(stateRecessKeys({ ...options, rollCalls: [{ ...call, ...row }] }).size).toBe(0);
    expect(stateRecessKeys({ ...options, measureSent: () => false }).size).toBe(0);
    expect(
      stateRecessKeys({
        ...options,
        rollCalls: [{ ...call, version_key: 'missing' }],
        versionKnown: () => false,
      }).size,
    ).toBe(0);
  });
  it('requires a mapped current voter and a recorded choice during service', () => {
    const { options, member, vote } = example();
    for (const patch of [
      { is_current: false },
      { office_key: null },
      { first_day: '2025-03-11' },
      { last_day: '2025-03-11' },
      { body_key: 'wa-senate' },
      { person_key: 'different' },
    ]) {
      expect(stateRecessKeys({ ...options, members: [{ ...member, ...patch }] }).size).toBe(0);
    }
    expect(
      stateRecessKeys({ ...options, memberVotes: [{ ...vote, option: 'present' }] }).size,
    ).toBe(0);
    expect(stateRecessKeys({ ...options, memberVotes: [] }).size).toBe(0);
  });
  it('orders by date then stable key, independent of source order', () => {
    const { options, call, vote } = example();
    const rollCalls = Array.from({ length: STATE_RECESS_CALLS + 2 }, (_, i) => ({
      ...call,
      source_key: 'call-' + String(100 + i),
      vote_date: i === 0 ? '2025-01-02' : call.vote_date,
    }));
    const memberVotes = rollCalls.map((r) => ({ ...vote, roll_call_key: r.source_key }));
    const keys = stateRecessKeys({ ...options, rollCalls, memberVotes });
    expect(keys.size).toBe(30);
    expect(keys.has('call-100')).toBe(false);
    expect(keys.has('call-131')).toBe(false);
    expect([
      ...stateRecessKeys({ ...options, rollCalls: rollCalls.reverse(), memberVotes }),
    ]).toEqual([...keys]);
  });
});
