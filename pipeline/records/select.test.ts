import { beforeAll, describe, expect, it } from 'vitest';
import { loadMotionRules } from '../lib/data-files-records.ts';
import type { DumpRow } from '../sources/openstates-dump/tables.ts';
import type { VoteviewRollCall } from '../sources/voteview.ts';
import { compileMotionRules } from './motion-rules.ts';
import type { CompiledMotionRules } from './motion-rules.ts';
import {
  congressRollCallFacts,
  contestOf,
  rollCallStoredReason,
  stateRollCallFacts,
  toCountabilityRollCall,
} from './select.ts';

let files: Awaited<ReturnType<typeof loadMotionRules>> | null = null;
beforeAll(async () => {
  files = await loadMotionRules();
}, 30_000);

function committed(body: string): CompiledMotionRules {
  const file = files?.get(body);
  if (file === undefined) throw new Error(`no rule file for ${body}`);
  return compileMotionRules(file);
}

/** A made-up Voteview roll call (fixture values). */
function rollCall(partial: Partial<VoteviewRollCall>): VoteviewRollCall {
  return {
    congress: 119,
    chamber: 'Senate',
    rollnumber: 1,
    date: '2026-01-14',
    session: 2,
    clerkRollnumber: 1,
    yea: 50,
    nay: 50,
    billNumber: 'SJRES1',
    voteResult: 'Fixture result',
    voteDesc: '',
    voteQuestion: 'On the Point of Order',
    rollCallKey: 'senate:119:2:1',
    measureKey: 'congress:119:sjres:1',
    ...partial,
  };
}

describe('contestOf (PIPE-records-select rule 1)', () => {
  it('412-10 is lopsided', () => {
    expect(contestOf(412, 10)).toBe('lopsided');
  });
  it('211-213 is contested', () => {
    expect(contestOf(211, 213)).toBe('contested');
  });
  it('90-10 is contested and 91-9 lopsided', () => {
    expect(contestOf(90, 10)).toBe('contested');
    expect(contestOf(10, 90)).toBe('contested');
    expect(contestOf(91, 9)).toBe('lopsided');
  });
  it('0 against is unanimous', () => {
    expect(contestOf(97, 0)).toBe('unanimous');
    expect(contestOf(0, 12)).toBe('unanimous');
  });
});

describe('a roll call classified with the Senate file', () => {
  it('a 50-50 point of order is contested and killing', () => {
    const senate = committed('us-senate');
    const [facts] = congressRollCallFacts({ rules: senate, rollCalls: [rollCall({})], bill: null });
    expect(facts).toMatchObject({
      kind: 'killing',
      yesRelation: 'stopped_measure',
      contest: 'contested',
      isDecidingVote: false,
      storedReason: 'motion_kind',
      versionCode: null,
      bodyPassed: false,
    });
  });

  it('leaves out roll calls of another body', () => {
    const senate = committed('us-senate');
    const out = congressRollCallFacts({
      rules: senate,
      rollCalls: [rollCall({ chamber: 'House', rollCallKey: 'house:119:2:1' }), rollCall({})],
      bill: null,
    });
    expect(out.map((f) => f.key)).toEqual(['senate:119:2:1']);
  });

  it('reads whether the measure passed from the result', () => {
    const house = committed('us-house');
    const passed = (voteResult: string) =>
      congressRollCallFacts({
        rules: house,
        rollCalls: [
          rollCall({
            chamber: 'House',
            rollCallKey: 'house:119:2:1',
            voteResult,
            voteQuestion: 'On Passage',
          }),
        ],
        bill: null,
      })[0]?.bodyPassed;
    expect(passed('Passed')).toBe(true);
    expect(passed('Agreed to')).toBe(true);
    expect(passed('Failed')).toBe(false);
  });
});

describe('rollCallStoredReason (PIPE-records-select rule 5)', () => {
  const base = {
    kind: 'passage' as const,
    isDecidingVote: true,
    twoDecidingKinds: false,
    yes: 226,
    no: 196,
    versionTied: true,
  };
  it('gives each of its five reasons in order, and null', () => {
    // Every condition fails at once: the first in order wins, and so on down the list.
    const all = {
      kind: 'procedure' as const,
      isDecidingVote: false,
      twoDecidingKinds: true,
      yes: 412,
      no: 10,
      versionTied: false,
    };
    expect(rollCallStoredReason(all)).toBe('motion_kind');
    expect(rollCallStoredReason({ ...all, kind: 'passage' })).toBe('not_deciding');
    expect(rollCallStoredReason({ ...all, kind: 'fast_track', isDecidingVote: true })).toBe(
      'two_deciding_kinds',
    );
    expect(
      rollCallStoredReason({
        ...all,
        kind: 'passage',
        isDecidingVote: true,
        twoDecidingKinds: false,
      }),
    ).toBe('not_contested');
    expect(rollCallStoredReason({ ...base, versionTied: false })).toBe('no_version');
    expect(rollCallStoredReason(base)).toBeNull();
    expect(rollCallStoredReason({ ...base, kind: 'killing' })).toBe('motion_kind');
    expect(rollCallStoredReason({ ...base, yes: 5, no: 0 })).toBe('not_contested');
  });
});

describe('toCountabilityRollCall', () => {
  it('fills yesShare and versionTied and never sets textChangedAfter', () => {
    const senate = committed('us-senate');
    const [facts] = congressRollCallFacts({
      rules: senate,
      rollCalls: [rollCall({ voteQuestion: 'On the Joint Resolution', yea: 47, nay: 52 })],
      bill: null,
    });
    if (facts === undefined) throw new Error('no facts');
    expect(toCountabilityRollCall(facts, true)).toEqual({
      storedReason: 'no_version',
      kind: 'passage',
      isDecidingVote: true,
      twoDecidingKinds: false,
      yesShare: { winning: 52, losing: 47 },
      binding: true,
      versionTied: false,
      textChangedAfter: false,
    });
    expect(toCountabilityRollCall({ ...facts, versionCode: 'eh' }, false)).toMatchObject({
      binding: false,
      versionTied: true,
      textChangedAfter: false,
    });
  });
});

describe('stateRollCallFacts', () => {
  const bill: DumpRow = {
    id: 'ocd-bill/00000000-0000-4000-8000-0000000000b1',
    title: 'Fixture bill',
    classification: '{bill}',
  };
  const vote = (id: string, date: string, motion: string): DumpRow => ({
    id: `ocd-vote/00000000-0000-4000-8000-00000000000${id}`,
    motion_text: motion,
    motion_classification: '{}',
    start_date: date,
    result: 'pass',
    bill_id: bill['id'] ?? null,
  });
  const counts = (id: string, yes: string, no: string): DumpRow[] => [
    {
      vote_event_id: `ocd-vote/00000000-0000-4000-8000-00000000000${id}`,
      option: 'yes',
      value: yes,
    },
    { vote_event_id: `ocd-vote/00000000-0000-4000-8000-00000000000${id}`, option: 'no', value: no },
    {
      vote_event_id: `ocd-vote/00000000-0000-4000-8000-00000000000${id}`,
      option: 'other',
      value: '3',
    },
  ];

  it('takes the tallies, decides the bill and ties the version by its text hash', () => {
    const wa = committed('wa-house');
    const out = stateRollCallFacts({
      rules: wa,
      votes: [
        vote('2', '2023-04-18', 'Final Passage as Amended by the Senate (#8)'),
        vote('1', '2023-03-06', '3rd Reading & Final Passage (#28)'),
      ],
      voteCounts: [...counts('1', '75', '21'), ...counts('2', '79', '18')],
      bill,
      billVersions: [{ bill_id: bill['id'] ?? null, date: '2023-01-04', note: 'Bill' }],
      textSha256: 'a'.repeat(64),
      hasAbstract: false,
    });
    expect(
      out.map((f) => [
        f.date,
        f.yes,
        f.no,
        f.kind,
        f.isDecidingVote,
        f.storedReason,
        f.versionCode,
        f.bodyPassed,
      ]),
    ).toEqual([
      ['2023-03-06', 75, 21, 'passage', false, 'not_deciding', 'taaaaaaaaaaaa', true],
      ['2023-04-18', 79, 18, 'passage', true, null, 'taaaaaaaaaaaa', true],
    ]);
  });
});
