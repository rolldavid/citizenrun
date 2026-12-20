import { describe, expect, it } from 'vitest';
import { washingtonIngest } from './__fixtures__/build/zz-world.ts';
import { keepStateHistory } from './state-history.ts';
import { stateRecessKeys, stateRecessPlan, STATE_RECESS_CALLS } from './state-recess.ts';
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

describe('unclassified state floor receipts', () => {
  it('requires an exact bill motion, chamber, official source, unique voters and both tallies', () => {
    const { options, call, member, vote } = example();
    const members = Array.from({ length: 10 }, (_, i) => ({
      ...member,
      body_key: 'wy-house',
      person_key: String(i),
    }));
    const memberVotes = members.map((m, i) => ({
      ...vote,
      person_key: m.person_key,
      option: i < 8 ? ('yes' as const) : ('no' as const),
    }));
    const r: RecordsRollCallRow = {
      ...call,
      body_key: 'wy-house',
      source_url: 'https://lso.wyoleg.gov/test',
      motion_text: 'H 3rd Reading:Passed 8-2-0-0-0',
      measure_type: 'bill',
      procedure: [],
      yes_count: 8,
      no_count: 2,
    };
    const input = { ...options, members, memberVotes, rollCalls: [r] };
    expect(stateRecessKeys(input).size).toBe(1);
    for (const patch of [
      { motion_text: 'S 3rd Reading:Passed 8-2-0-0-0' },
      { source_url: 'https://not-wy.example/' },
      { motion_text: 'H 3rd Reading:Passed 7-3-0-0-0' },
      { motion_text: 'H Amendment passed' },
      { procedure: ['committee-passage'] },
      { yes_count: 7 },
    ])
      expect(stateRecessKeys({ ...input, rollCalls: [{ ...r, ...patch }] }).size).toBe(0);
    expect(
      stateRecessKeys({
        ...input,
        memberVotes: [...memberVotes.slice(1), ...memberVotes.slice(1, 2)],
      }).size,
    ).toBe(0);
    const mt = {
      ...r,
      body_key: 'mt-senate',
      source_url: 'https://bills.legmt.gov/vote',
      motion_text: 'Do Pass',
    };
    const senate = members.map((m) => ({ ...m, body_key: mt.body_key }));
    expect(stateRecessKeys({ ...input, members: senate, rollCalls: [mt] }).size).toBe(1);
    expect(
      stateRecessKeys({
        ...input,
        members: senate,
        rollCalls: [{ ...mt, motion_text: 'Do Concur' }],
      }).size,
    ).toBe(0);
    expect(
      stateRecessKeys({
        ...input,
        members: [
          ...senate,
          ...senate.slice(0, 2).map((m) => ({ ...m, person_key: 'new-' + m.person_key })),
        ],
        rollCalls: [mt],
      }).size,
    ).toBe(0);
  });
  it('rejects Maryland calendars and misfiled special sessions', () => {
    const { options, call, member } = example();
    const r: RecordsRollCallRow = {
      ...call,
      body_key: 'md-senate',
      source_url: 'https://mgaleg.maryland.gov/2025RS/votes/senate/0010.pdf',
      motion_text: 'On Third Reading',
      measure_type: 'bill',
      session: '2025',
    };
    const check = (patch: Partial<RecordsRollCallRow>) =>
      stateRecessKeys({
        ...options,
        members: [{ ...member, body_key: r.body_key }],
        rollCalls: [{ ...r, ...patch }],
      }).size;
    expect(check({})).toBe(1);
    expect(check({ motion_text: 'SB 428   SB 560   SB 563' })).toBe(0);
    expect(check({ session: '2026s1' })).toBe(0);
    expect(check({ session: '2026' })).toBe(0);
  });
});

describe('private state floor history', () => {
  it('archives every eligible vote and serves an uncovered holder ahead of the next newest call', () => {
    const { call, member, vote, options } = example();
    const other = { ...member, person_key: 'second' };
    const members = new Map([member, other].map((m) => [m.person_key, m]));
    const calls = ['a', 'b', 'c', 'd'].map((source_key) => ({ ...call, source_key }));
    const memberVotes = calls.map((c) => ({
      ...vote,
      roll_call_key: c.source_key,
      person_key: c.source_key === 'd' ? 'second' : vote.person_key,
    }));
    const retained = new Set(['a']);
    const history = keepStateHistory({
      calls,
      members,
      memberVotes,
      retained,
      existing: new Set(['b']),
      receipts: new Map([['c', 'https://official.example/roll']]),
      budget: { votes: 1, calls: 1 },
    });
    expect([...retained]).toEqual(['a', 'd']);
    expect(history.calls.map((c) => c.in_edition)).toEqual([true, true, false, true]);
    expect(history.calls[2]).toMatchObject({
      source_url: 'https://official.example/roll',
      positions: { [vote.option]: [vote.person_key] },
    });
    expect(history.counts).toMatchObject({
      eligible_state_member_slots: 8,
      eligible_state_member_votes: 4,
      eligible_state_calls_in_edition: 3,
      eligible_state_votes_in_edition: 3,
      state_holders_eligible_choice: 2,
      state_holders_in_edition_choice: 2,
      state_additional_calls: 1,
      state_additional_member_votes: 1,
    });
    const plan = stateRecessPlan({
      ...options,
      existing: new Set(),
      rollCalls: [...calls, { ...call, source_key: 'held', tally_only: true }],
      memberVotes: [...memberVotes, { ...vote, roll_call_key: 'held' }],
      members: [member, other],
    });
    expect(plan.history?.calls.map((c) => c.source_key)).toEqual(['a', 'b', 'c', 'd']);
  });
  it('accounts for former voters in the publication cost, never assigning them or votes before service to current offices', () => {
    const { call, member, vote } = example();
    const later = { ...member, person_key: 'later', first_day: '2026-12-19' };
    const members = new Map([member, later].map((m) => [m.person_key, m]));
    const retained = new Set<string>();
    const memberVotes = [vote, { ...vote, person_key: 'later' }, { ...vote, person_key: 'former' }];
    const input = {
      calls: [call],
      members,
      memberVotes,
      retained,
      existing: new Set<string>(),
      receipts: new Map<string, string>(),
      budget: { votes: 2, calls: 1 },
    };
    const history = keepStateHistory(input);
    expect(retained.size).toBe(0);
    expect(history.calls[0]?.positions).toEqual({ [vote.option]: [member.person_key] });
    expect(history.counts.eligible_state_member_slots).toBe(1);
    expect(() => keepStateHistory({ ...input, memberVotes: [...memberVotes, vote] })).toThrow(
      'duplicate state member position',
    );
  });
  it('keeps absences explicit, preserves the guaranteed set and respects a whole-call ceiling', () => {
    const { call, options, member, vote } = example();
    const rollCalls = Array.from({ length: 200 }, (_, i) => ({
      ...call,
      source_key: 'roll-' + String(1000 + i),
    }));
    const memberVotes = rollCalls.flatMap((c) => [
      { ...vote, roll_call_key: c.source_key },
      { ...vote, roll_call_key: c.source_key, option: 'excused' as const, person_key: 'excused' },
    ]);
    const members = [member, { ...member, person_key: 'excused' }];
    const build = () =>
      stateRecessPlan({
        ...options,
        existing: new Set(['roll-1198']),
        rollCalls,
        memberVotes,
        members,
      });
    const first = build();
    expect(first.retained.size).toBe(180);
    expect(first.history?.counts).toMatchObject({
      eligible_state_member_votes: 400,
      eligible_state_calls_in_edition: 181,
      state_holders_eligible_choice: 1,
      state_additional_member_votes: 300,
    });
    expect(first.history?.calls[0]?.positions.excused).toEqual(['excused']);
    rollCalls.reverse();
    memberVotes.reverse();
    expect(build().history).toEqual(first.history);
  });
});
