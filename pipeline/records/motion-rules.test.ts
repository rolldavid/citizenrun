import { ROLL_CALL_KINDS } from '@citizenrun/shared/record';
import type { RollCallKind } from '@citizenrun/shared/record';
import { beforeAll, describe, expect, it } from 'vitest';
import { MotionRulesFileSchema, loadMotionRules } from '../lib/data-files-records.ts';
import type { BillStatus } from '../sources/govinfo.ts';
import type { VoteviewRollCall } from '../sources/voteview.ts';
import {
  classifyRollCall,
  compileMotionRules,
  decideMeasure,
  motionInputFromOpenStates,
  motionInputFromVoteview,
  yesRelationOf,
} from './motion-rules.ts';
import type { CompiledMotionRules, DecidingInput, MotionInput } from './motion-rules.ts';

function rules(file: unknown): CompiledMotionRules {
  return compileMotionRules(MotionRulesFileSchema.parse(file));
}

let files: Awaited<ReturnType<typeof loadMotionRules>> | null = null;
beforeAll(async () => {
  files = await loadMotionRules();
}, 30_000);

function committed(body: string): CompiledMotionRules {
  const file = files?.get(body);
  if (file === undefined) throw new Error(`no rule file for ${body}`);
  return compileMotionRules(file);
}

function input(partial: Partial<MotionInput>): MotionInput {
  return { question: '', measureType: null, measureTitle: null, procedure: [], ...partial };
}

/** A made-up Voteview roll call (fixture values). */
function rollCall(partial: Partial<VoteviewRollCall>): VoteviewRollCall {
  return {
    congress: 119,
    chamber: 'Senate',
    rollnumber: 1,
    date: '2025-01-01',
    session: 1,
    clerkRollnumber: 1,
    yea: 50,
    nay: 49,
    billNumber: 'SJRES1',
    voteResult: 'Fixture result',
    voteDesc: '',
    voteQuestion: 'On the Joint Resolution',
    rollCallKey: 'senate:119:1:1',
    measureKey: 'congress:119:sjres:1',
    ...partial,
  };
}

const S_J_RES_41_TITLE =
  'A joint resolution providing for congressional disapproval of the proposed export of certain defense articles to Israel.';

describe('classifyRollCall', () => {
  it('first match wins', () => {
    const compiled = rules({
      body: 'us-house',
      version: '2026.1',
      rules: [
        { id: 'first', match: { question_pattern: '^On Passage' }, kind: 'passage' },
        { id: 'second', match: { question: 'On Passage' }, kind: 'procedure' },
      ],
      default: 'unknown',
    });
    expect(classifyRollCall(compiled, input({ question: 'On  Passage ' }))).toEqual({
      kind: 'passage',
      fastTrackStatute: null,
      ruleId: 'first',
    });
  });

  it('every key of a match must hold', () => {
    const house = committed('us-house');
    // The question is right for a special rule but the measure is a bill, so the next rule decides.
    const asBill = classifyRollCall(
      house,
      input({
        question: 'On Agreeing to the Resolution',
        measureType: 'bill',
        procedure: ['Providing for consideration of the bill (H.R. 1) to fixture'],
      }),
    );
    expect(asBill.ruleId).not.toBe('house-special-rule');
    const asRule = classifyRollCall(
      house,
      input({
        question: 'On Agreeing to the Resolution',
        measureType: 'resolution',
        procedure: ['Providing for consideration of the bill (H.R. 1) to fixture'],
      }),
    );
    expect(asRule).toEqual({
      kind: 'special_rule',
      fastTrackStatute: null,
      ruleId: 'house-special-rule',
    });
    // Without the procedure value, the same question on a simple resolution is its passage.
    expect(
      classifyRollCall(
        house,
        input({ question: 'On Agreeing to the Resolution', measureType: 'resolution' }),
      ),
    ).toEqual({ kind: 'passage', fastTrackStatute: null, ruleId: 'house-agree-resolution' });
  });

  it("a statute holds by the measure's title", () => {
    const senate = committed('us-senate');
    expect(
      classifyRollCall(
        senate,
        input({
          question: 'On the Motion to Discharge',
          measureType: 'joint_resolution',
          measureTitle: S_J_RES_41_TITLE,
        }),
      ),
    ).toEqual({
      kind: 'fast_track',
      fastTrackStatute: 'aeca_36b',
      ruleId: 'senate-discharge-aeca-36b',
    });
    expect(
      classifyRollCall(
        senate,
        input({
          question: 'On the Motion to Proceed',
          measureType: 'joint_resolution',
          measureTitle:
            'A joint resolution providing for congressional disapproval of a fixture plan.',
        }),
      ),
    ).toEqual({ kind: 'procedure', fastTrackStatute: null, ruleId: 'senate-proceed' });
  });

  it('no rule gives unknown', () => {
    const senate = committed('us-senate');
    expect(classifyRollCall(senate, input({ question: 'On the Fixture Motion' }))).toEqual({
      kind: 'unknown',
      fastTrackStatute: null,
      ruleId: null,
    });
  });

  it('procedure matches an Open States classification element', () => {
    const wa = committed('wa-house');
    const vote = {
      id: 'ocd-vote/00000000-0000-4000-8000-000000000001',
      motion_text: 'Fixture motion',
      motion_classification: '{committee-passage,"reading-2"}',
    };
    const bill = {
      id: 'ocd-bill/00000000-0000-4000-8000-000000000002',
      title: 'Fixture bill',
      classification: '{bill}',
    };
    const motion = motionInputFromOpenStates(vote, bill);
    expect(motion).toEqual({
      question: 'Fixture motion',
      measureType: 'bill',
      measureTitle: 'Fixture bill',
      procedure: ['committee-passage', 'reading-2'],
    });
    expect(classifyRollCall(wa, motion).kind).toBe('committee');
    expect(
      classifyRollCall(
        wa,
        motionInputFromOpenStates({ ...vote, motion_classification: '{reading-3}' }, bill),
      ).kind,
    ).toBe('procedure');
  });

  it('an empty vote_desc gives no procedure value', () => {
    const motion = motionInputFromVoteview(rollCall({ voteDesc: '' }), null);
    expect(motion.procedure).toEqual([]);
    const compiled = rules({
      body: 'us-senate',
      version: '2026.1',
      rules: [{ id: 'empty-matches', match: { procedure: '^(the )?' }, kind: 'procedure' }],
      default: 'unknown',
    });
    expect(classifyRollCall(compiled, motion).kind).toBe('unknown');
    expect(
      classifyRollCall(compiled, motionInputFromVoteview(rollCall({ voteDesc: 'x' }), null)).kind,
    ).toBe('procedure');
  });

  it("takes a Voteview roll call's measure type and the bill status's official title", () => {
    const bill = { officialTitle: S_J_RES_41_TITLE, title: 'Short fixture title' } as BillStatus;
    expect(motionInputFromVoteview(rollCall({ voteDesc: 'Fixture purpose' }), bill)).toEqual({
      question: 'On the Joint Resolution',
      measureType: 'joint_resolution',
      measureTitle: S_J_RES_41_TITLE,
      procedure: ['Fixture purpose'],
    });
    expect(
      motionInputFromVoteview(rollCall({}), { ...bill, officialTitle: null }).measureTitle,
    ).toBe('Short fixture title');
    expect(motionInputFromVoteview(rollCall({ measureKey: null }), null).measureType).toBeNull();
  });

  it('maps Open States classifications to measure types', () => {
    const vote = { motion_text: 'x', motion_classification: '{}' };
    const of = (classification: string | null) =>
      motionInputFromOpenStates(vote, { title: 't', classification }).measureType;
    expect(of('{"joint resolution"}')).toBe('joint_resolution');
    expect(of('{"concurrent resolution"}')).toBe('concurrent_resolution');
    expect(of('{resolution}')).toBe('resolution');
    expect(of('{"constitutional amendment"}')).toBe('other');
    expect(of('{"constitutional amendment",bill}')).toBe('bill');
    expect(of('{}')).toBeNull();
    expect(of(null)).toBeNull();
  });
});

describe('yesRelationOf', () => {
  it('gives the relation of all nine kinds', () => {
    const expected: Record<RollCallKind, string> = {
      passage: 'for_measure',
      fast_track: 'for_measure',
      killing: 'stopped_measure',
      special_rule: 'none',
      procedure: 'none',
      amendment: 'none',
      nomination: 'none',
      committee: 'none',
      unknown: 'none',
    };
    expect(ROLL_CALL_KINDS).toHaveLength(9);
    for (const kind of ROLL_CALL_KINDS) {
      expect(yesRelationOf(kind), kind).toBe(expected[kind]);
    }
  });
});

describe('decideMeasure', () => {
  const rc = (key: string, date: string, order: number, kind: RollCallKind): DecidingInput => ({
    key,
    date,
    order,
    kind,
  });

  it('two passages: the later is deciding', () => {
    const out = decideMeasure([
      rc('b', '2026-09-01', 646, 'passage'),
      rc('a', '2026-01-12', 374, 'passage'),
      rc('c', '2026-01-12', 373, 'procedure'),
    ]);
    expect(out.get('b')).toEqual({ isDecidingVote: true, twoDecidingKinds: false });
    expect(out.get('a')).toEqual({ isDecidingVote: false, twoDecidingKinds: false });
    expect(out.get('c')).toEqual({ isDecidingVote: false, twoDecidingKinds: false });
  });

  it('orders by roll number within a day', () => {
    const out = decideMeasure([
      rc('late', '2025-05-22', 145, 'passage'),
      rc('early', '2025-05-22', 144, 'passage'),
    ]);
    expect(out.get('late')?.isDecidingVote).toBe(true);
    expect(out.get('early')?.isDecidingVote).toBe(false);
  });

  it('a discharge and a later point of order: the discharge decides, both have twoDecidingKinds', () => {
    const out = decideMeasure([
      rc('d', '2026-01-08', 664, 'fast_track'),
      rc('p', '2026-01-14', 668, 'killing'),
    ]);
    expect(out.get('d')).toEqual({ isDecidingVote: true, twoDecidingKinds: true });
    expect(out.get('p')).toEqual({ isDecidingVote: false, twoDecidingKinds: true });
  });

  it('a point of order alone decides nothing', () => {
    expect(decideMeasure([rc('p', '2026-01-14', 1, 'killing')]).get('p')).toEqual({
      isDecidingVote: false,
      twoDecidingKinds: false,
    });
  });

  it('a fast-track roll call alone decides, without twoDecidingKinds', () => {
    expect(decideMeasure([rc('d', '2025-07-30', 454, 'fast_track')]).get('d')).toEqual({
      isDecidingVote: true,
      twoDecidingKinds: false,
    });
  });

  it('a cloture vote alone decides nothing', () => {
    expect(decideMeasure([rc('c', '2026-08-07', 885, 'procedure')]).get('c')).toEqual({
      isDecidingVote: false,
      twoDecidingKinds: false,
    });
  });

  it('a passage outranks a fast-track roll call', () => {
    const out = decideMeasure([
      rc('d', '2026-01-08', 1, 'fast_track'),
      rc('k', '2026-01-09', 2, 'killing'),
      rc('p', '2026-01-10', 3, 'passage'),
    ]);
    expect(out.get('p')).toEqual({ isDecidingVote: true, twoDecidingKinds: false });
    expect(out.get('d')).toEqual({ isDecidingVote: false, twoDecidingKinds: false });
  });
});
