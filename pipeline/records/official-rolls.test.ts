import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { memberVoteKey } from '@citizenrun/shared/record';
import type { BMemberVote } from '@citizenrun/shared/kinds';
import { NO_FETCHER } from '../lib/runner.ts';
import { fixtureContext } from '../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import { washingtonIngest } from './__fixtures__/build/zz-world.ts';
import { floorReceipt } from './floor-receipts.ts';
import { senatorCodes } from './official-members.ts';
import type { SenateState } from './official-members.ts';
import { officialRolls } from './official-rolls.ts';
import { stateRecessKeys } from './state-recess.ts';
import type { RecordsMeasureRow, RecordsRollCallRow, RecordsMemberServiceRow } from './rows.ts';

function mock(bodies: string[]) {
  const requests: string[] = [];
  const ctx = fixtureContext({
    now: new Date('2026-12-20T12:00:00Z'),
    bucket: createMemoryBucket(),
    fetcher: {
      ...NO_FETCHER,
      async stream(req, consume) {
        expect(req.transientStream).toBe(true);
        expect(req.followRedirect?.(req.url)).toBe(false);
        requests.push(req.url);
        const text = bodies.shift();
        if (!text) return { kind: 'disallowed', reason: 'blocked_host' };
        const bytes = Buffer.from(text);
        await consume(Readable.from([bytes]), {
          status: 200,
          contentType: null,
          contentRange: null,
          etag: null,
          lastModified: null,
          contentLength: bytes.length,
        });
        return {
          kind: 'streamed',
          status: 200,
          bytes: bytes.length,
          finalUrl: req.url,
          aborted: false,
        };
      },
    },
  });
  return { ctx, requests };
}

const api = 'https://malegislature.gov/api/GeneralCourts/194/';
function sample(state: SenateState) {
  const input = washingtonIngest();
  const call = input.rollCalls[0],
    m = input.measures[0];
  if (!call || !m) throw Error('fixture');
  const va = state === 'VA';
  const session = va ? '2026' : '194th';
  const body = va ? 'va-senate' : 'ma-senate';
  const question = va ? 'Passage  R' : 'Bill ordered to be engrossed';
  const measure: RecordsMeasureRow = {
    ...m,
    scope: state,
    body_key: body,
    session,
    measure_type: 'bill',
    identifier: va ? 'SB 7' : 'S 7',
    source_url: va
      ? 'https://lis.virginia.gov/bill-details/20261/SB7'
      : 'https://malegislature.gov/Bills/194/S7',
  };
  const roll: RecordsRollCallRow = {
    ...call,
    body_key: body,
    measure_key: measure.source_key,
    measure_type: 'bill',
    vote_date: '2026-03-04',
    session,
    question,
    motion_text: question,
    yes_count: 21,
    no_count: 19,
    present_count: 0,
    not_voting_count: 0,
    party_tallies: null,
    passed: true,
    tally_only: false,
    procedure: va ? [] : ['passage'],
    kind: 'unknown',
    source_url: va
      ? 'https://lis.virginia.gov/vote-details/SB7/20261/None'
      : 'https://malegislature.gov/Journal/Senate/194/111/sj03042026_1100AM.pdf',
  };
  const people = Array.from({ length: 40 }, (_, i) => {
    const code = va
      ? 'S' + String(i + 1).padStart(4, '0')
      : 'ZA' + String.fromCharCode(65 + Math.floor(i / 10)) + String(i % 10);
    return {
      person: 'openstates:ocd-person/00000000-0000-4000-8000-0000000000' + String(i + 10),
      since: '2026-02-01',
      names: ['Fixture ' + String(i)],
      links: [
        va
          ? 'https://apps.senate.virginia.gov/Senator/memberpage.php?id=S' + String(i + 1)
          : 'https://malegislature.gov/Legislators/Profile/' + code,
      ],
      code,
    };
  });
  const linked: BMemberVote[] = people.slice(0, va ? 39 : 0).map(({ person }, i) => ({
    person_key: person,
    roll_call_key: roll.source_key,
    option: i < 21 ? 'yes' : 'no',
    source_key: memberVoteKey({ personKey: person, rollCallKey: roll.source_key }),
  }));
  const members: RecordsMemberServiceRow[] = [];
  const data = { rollCalls: [roll], members, memberVotes: linked, measures: [measure], counts: {} };
  const csv = [
    ['MBR_HOU,MBR_MBRNO,MBR_NAME', ...people.map((p) => ['S', p.code, ...p.names].join(','))].join(
      '\n',
    ),
    ['SV9', ...people.flatMap((p, i) => [p.code, i < 21 ? 'Y' : 'N'])].join(','),
    'Bill_id,History_date,History_description,History_refid\nSB7,3/4/2026,S Passed Senate (21-Y 19-N 0-A),SV9',
  ];
  const ref = {
    GeneralCourtNumber: 194,
    Branch: 'Senate',
    RollCallNumber: 9,
    Details: api + 'Branches/Senate/RollCalls/9',
  };
  const rows = people.map((p) => ({
    GeneralCourtNumber: 194,
    MemberCode: p.code,
    Details: api + 'LegislativeMembers/' + p.code,
  }));
  const json = [
    JSON.stringify({
      GeneralCourtNumber: 194,
      BillNumber: 'S7',
      BillHistory: api + 'Documents/S7/DocumentHistoryActions',
      RollCalls: [ref],
    }),
    JSON.stringify([
      {
        Branch: 'Senate',
        Date: '2026-03-04T00:00:00',
        Action: 'Passed to be engrossed -see Roll Call #9 (Yeas 21 to Nays 19)',
        IsStricken: false,
      },
    ]),
    JSON.stringify({ ...ref, Yeas: rows.slice(0, 21), Nays: rows.slice(21), Absent: [] }),
  ];
  return { people, roll, measure, data, bodies: va ? csv : json };
}

describe('independent official Senate choices', () => {
  it.each(['VA', 'MA'] as const)(
    'supplements %s only once and retains an unclassified factual vote',
    async (state) => {
      const { data, people, bodies, measure } = sample(state);
      const { ctx, requests } = mock(bodies);
      const result = await officialRolls(ctx, state, people, data);
      expect(requests).toHaveLength(3);
      expect(result.memberVotes).toHaveLength(40);
      expect(result.memberVotes.filter((v) => v.option === 'no')).toHaveLength(19);
      expect(result.counts).toMatchObject({
        official_member_votes: state === 'VA' ? 1 : 40,
        official_receipts: 1,
      });
      expect(
        result.members.every((m) => m.first_day === '2026-02-01' && m.basis === 'office_records'),
      ).toBe(true);
      const call = result.rollCalls[0];
      if (!call) throw Error('fixture');
      expect(call.kind).toBe('unknown');
      if (state === 'VA')
        expect(floorReceipt(call, measure)).toBe(
          'https://lis.virginia.gov/vote-details/SB7/20261/SV9',
        );
      const members = result.members.map((m) => ({
        ...m,
        source_key: 'fixture',
        office_key: 'office',
        is_current: true,
        complete: false,
        roll_calls_in_service: 100,
        roll_calls_linked: 1,
        votes_cast: 1,
      }));
      expect(
        stateRecessKeys({
          today: ctx.today,
          rollCalls: result.rollCalls,
          memberVotes: result.memberVotes,
          sourceVotes: result.memberVotes,
          members,
          measures: new Map([[measure.source_key, measure]]),
          measureSent: () => true,
          versionKnown: () => true,
        }),
      ).toContain(call.source_key);
      expect(await officialRolls(ctx, state, people, result)).toBe(result);
    },
  );
  it('does not credit either claimant of a repeated profile, even with multiple codes', () => {
    const { people } = sample('MA');
    const [a, b] = people;
    if (!a || !b) throw Error('fixture');
    expect(senatorCodes('MA', [a, { ...b, links: [...a.links, ...b.links] }]).size).toBe(0);
    expect(senatorCodes('MA', [a, a]).size).toBe(0);
  });
  it('withholds a conflicting linked choice even when the official tally matches', async () => {
    const { people, data, bodies } = sample('VA');
    const first = data.memberVotes[0];
    if (!first) throw Error('fixture');
    first.option = 'no';
    const actual = await officialRolls(mock(bodies).ctx, 'VA', people, data);
    expect(actual.memberVotes).toBe(data.memberVotes);
    expect(actual.rollCalls).toBe(data.rollCalls);
  });
  it.each(['VA', 'MA'] as const)(
    'rejects duplicate %s matches and refusal never fabricates evidence',
    async (state) => {
      const { data, people, roll } = sample(state);
      const { ctx, requests } = mock([]);
      expect(
        await officialRolls(ctx, state, people, { ...data, rollCalls: [roll, roll] }),
      ).toMatchObject({ memberVotes: data.memberVotes });
      expect(requests).toHaveLength(0);
      await expect(officialRolls(ctx, state, people, data)).rejects.toThrow('unavailable');
    },
  );
  it.each(['wrong-name', 'doubled-code', 'wrong-action', 'duplicate-vote', 'new-term'] as const)(
    'rejects VA %s',
    async (issue) => {
      const { data, people, bodies } = sample('VA');
      const files = bodies.map((v, i) => {
        if (issue === 'wrong-name' && i === 0) return v.replace('Fixture 0', 'Fixture 1');
        if (issue === 'doubled-code' && i === 1) return v.replace('S0040', 'S0039');
        if (issue === 'wrong-action' && i === 2) return v.replace('Passed Senate', 'Passed House');
        if (issue === 'duplicate-vote' && i === 1) return v + '\n' + v;
        return v;
      });
      const rows =
        issue === 'new-term' ? people.map((p) => ({ ...p, since: '2026-03-05' })) : people;
      expect((await officialRolls(mock(files).ctx, 'VA', rows, data)).memberVotes).toBe(
        data.memberVotes,
      );
    },
  );
  it.each([
    ['2026-03-04', '2026-03-03'],
    ['false', 'true'],
    ['Roll Call #9', 'Roll Call #10'],
    ['21 to Nays', '20 to Nays'],
    ['ZAA1', 'ZAA0'],
    ['LegislativeMembers', 'OtherMembers'],
  ])('rejects MA mismatches in %s', async (from, to) => {
    const { data, people, bodies } = sample('MA');
    expect(
      (await officialRolls(mock(bodies.map((b) => b.replaceAll(from, to))).ctx, 'MA', people, data))
        .memberVotes,
    ).toHaveLength(0);
  });
  it('MA never links a future term or profiles absent from the official choices', async () => {
    const { data, people, bodies } = sample('MA');
    const rows = people.slice(0, 32).map((p, i) => (i === 0 ? { ...p, since: '2026-04-01' } : p));
    expect((await officialRolls(mock(bodies).ctx, 'MA', rows, data)).memberVotes).toHaveLength(31);
  });
});
