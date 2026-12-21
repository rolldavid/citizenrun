import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { MotionRuleRowSchema } from '@citizenrun/shared/kinds';
import { ROLL_CALL_KINDS, congressMeasureKey } from '@citizenrun/shared/record';
import type {
  CongressMeasureType,
  FastTrackStatute,
  RollCallKind,
} from '@citizenrun/shared/record';
import { beforeAll, describe, expect, it } from 'vitest';
import { MotionRulesFileSchema, loadMotionRules } from '../lib/data-files-records.ts';
import { parseBillStatus } from '../sources/govinfo.ts';
import type { BillStatus } from '../sources/govinfo.ts';
import type { VoteviewRollCall } from '../sources/voteview.ts';
import { fixturesDir } from './motion-rules.fixtures.ts';
import { classifiedRow, ingestRow, mapRow } from './motion-rules.rows.fixtures.ts';
import {
  classifyRollCalls,
  contestOf,
  decideRollCalls,
  motionRuleSummary,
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
  const question = partial.question ?? '';
  return {
    question,
    motionText: question,
    measureType: null,
    measureTitle: null,
    procedure: [],
    ...partial,
  };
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

/** The statute each Senate fixture measure is under, from the inventory; null for none. */
const STATUTE_OF_FIXTURE: Readonly<Record<string, FastTrackStatute | null>> = Object.fromEntries([
  ...[59, 83, 90, 98, 104, 114, 116, 118, 123, 163, 172, 180, 181, 184, 185].map((n) => [
    `congress:119:sjres:${String(n)}`,
    'war_powers',
  ]),
  ...[26, 32, 33, 34, 41, 53, 54, 138].map((n) => [`congress:119:sjres:${String(n)}`, 'aeca_36b']),
  ...[
    12, 60, 69, 76, 84, 86, 89, 91, 95, 99, 103, 107, 130, 132, 139, 141, 187, 188, 190, 196, 197,
    198, 199,
  ].map((n) => [`congress:119:sjres:${String(n)}`, 'cra']),
  ...[195, 616, 852, 377, 412, 532, 690, 817].map((n) => [`congress:119:sres:${String(n)}`, null]),
  ...[6, 9, 2806].map((n) => [`congress:119:s:${String(n)}`, null]),
]);

/** The title of every saved bill status of a body's fixtures, by measure key. */
async function fixtureTitles(body: string): Promise<ReadonlyMap<string, string>> {
  const dir = join(fixturesDir(body), 'measures');
  const out = new Map<string, string>();
  for (const name of await readdir(dir)) {
    const match = /^BILLSTATUS-(\d+)([a-z]+)(\d+)\.xml$/.exec(name);
    if (match === null) continue;
    const key = congressMeasureKey(
      Number(match[1]),
      match[2] as CongressMeasureType,
      Number(match[3]),
    );
    out.set(key, parseBillStatus(await readFile(join(dir, name), 'utf8'), key).title);
  }
  return out;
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
    // The motion is right for a special rule but the measure is a bill, so the next rule decides.
    const motionText =
      'On Agreeing to the Resolution: Providing for consideration of the bill (H.R. 1) to fixture';
    const asBill = classifyRollCall(
      house,
      input({ question: 'On Agreeing to the Resolution', motionText, measureType: 'bill' }),
    );
    expect(asBill.ruleId).not.toBe('house-special-rule');
    const asRule = classifyRollCall(
      house,
      input({ question: 'On Agreeing to the Resolution', motionText, measureType: 'resolution' }),
    );
    expect(asRule).toEqual({
      kind: 'special_rule',
      fastTrackStatute: null,
      ruleId: 'house-special-rule',
    });
    // Without the description, the same question on a simple resolution is its passage.
    expect(
      classifyRollCall(
        house,
        input({ question: 'On Agreeing to the Resolution', measureType: 'resolution' }),
      ),
    ).toEqual({ kind: 'passage', fastTrackStatute: null, ruleId: 'house-agree-resolution' });
  });

  it.each(['Adopted', 'Resolution for Immediate Adoption - Agreed To'])(
    'distinguishes an appointment from another resolution on %s',
    (question) => {
      const match = { question, measure_types: ['resolution'] };
      const title = { measure_title_pattern: '^confirm the appointment of\\b' };
      const config = (qualifiers: object) => ({
        body: 'zz-house',
        version: '2026.1',
        default: 'unknown',
        rules: [
          { id: 'confirmation', kind: 'nomination', match: qualifiers },
          { id: 'adoption', kind: 'passage', match },
        ],
      });
      expect(MotionRulesFileSchema.safeParse(config(title)).success).toBe(false);
      const file = MotionRulesFileSchema.parse(config({ ...match, ...title }));
      const row = ingestRow({
        question,
        motion_text: question,
        measure_type: 'resolution',
        measure_title: '  CONFIRM  the appointment of a board member  ',
      });
      const calls = classifyRollCalls(file, [
        row,
        { ...row, measure_title: 'Confirm the appointment process' },
        { ...row, measure_title: 'Change the appointment process' },
        { ...row, measure_title: null },
        { ...row, question: 'Reported' },
        { ...row, measure_type: 'bill' },
      ]);
      expect(calls.map((c) => c.kind)).toEqual([
        'nomination',
        'passage',
        'passage',
        'passage',
        'unknown',
        'unknown',
      ]);
      expect(decideRollCalls(calls.slice(0, 1), [])[0]).toMatchObject({
        yes_relation: 'none',
        not_counted_reason: 'motion_kind',
      });
      expect(motionRuleSummary(file).rows.find((r) => r.kind === 'nomination')?.examples).toEqual(
        [],
      );
    },
  );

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
      motionText: 'Fixture motion',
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
      motionText: 'On the Joint Resolution: Fixture purpose',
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

// --- The records method over ingest rows ---

describe('classifyRollCalls', () => {
  it('first match wins: a special rule above the resolution rule', () => {
    const house = files?.get('us-house') ?? null;
    const [rule, resolution] = classifyRollCalls(house, [
      ingestRow({
        question: 'On Agreeing to the Resolution',
        motion_text:
          'On Agreeing to the Resolution: Providing for consideration of the bill (H.R. 1) to fixture',
        measure_key: 'congress:119:hres:1',
        measure_type: 'resolution',
      }),
      ingestRow({
        source_key: 'house:119:1:2',
        question: 'On Agreeing to the Resolution',
        motion_text: 'On Agreeing to the Resolution: Expressing a fixture view',
        measure_key: 'congress:119:hres:2',
        measure_type: 'resolution',
      }),
    ]);
    expect(rule).toMatchObject({
      kind: 'special_rule',
      yes_relation: 'none',
      rule_id: 'house-special-rule',
    });
    expect(resolution).toMatchObject({
      kind: 'passage',
      yes_relation: 'for_measure',
      rule_id: 'house-agree-resolution',
    });
  });

  it('the en bloc nominations resolution sits above the Senate resolution rule', () => {
    const senate = files?.get('us-senate') ?? null;
    const [enBloc, plain] = classifyRollCalls(senate, [
      ingestRow({
        source_key: 'senate:119:1:1',
        body_key: 'us-senate',
        question: 'On the Resolution',
        motion_text:
          'On the Resolution: An executive resolution authorizing the en bloc consideration in Executive Session of certain nominations on the Executive Calendar.',
        measure_key: 'congress:119:sres:1',
        measure_type: 'resolution',
      }),
      ingestRow({
        source_key: 'senate:119:1:2',
        body_key: 'us-senate',
        question: 'On the Resolution',
        motion_text: 'On the Resolution: A resolution designating a fixture week.',
        measure_key: 'congress:119:sres:2',
        measure_type: 'resolution',
      }),
    ]);
    expect(enBloc?.kind).toBe('nomination');
    expect(plain?.kind).toBe('passage');
  });

  it("statute patterns: each statute's pattern matches its fixture titles and no other's", async () => {
    const senate = files?.get('us-senate');
    if (senate === undefined) throw new Error('no us-senate rule file');
    const statutes = Object.entries(senate.statutes ?? {}).map(([code, patterns]) => ({
      code,
      patterns: (patterns ?? []).map((pattern) => new RegExp(pattern, 'iu')),
    }));
    const titles = await fixtureTitles('us-senate');
    for (const [measure, statute] of Object.entries(STATUTE_OF_FIXTURE)) {
      const title = titles.get(measure);
      expect(title, measure).toBeDefined();
      const matched = statutes
        .filter(({ patterns }) => patterns.some((p) => p.test(title ?? '')))
        .map(({ code }) => code);
      expect(matched, measure).toEqual(statute === null ? [] : [statute]);
    }
  }, 60_000);

  it('nea unit case: a fixture discharge on a national emergency is fast_track under nea', () => {
    const senate = files?.get('us-senate') ?? null;
    const [row] = classifyRollCalls(senate, [
      ingestRow({
        source_key: 'senate:119:1:1',
        body_key: 'us-senate',
        question: 'On the Motion to Discharge',
        motion_text: 'On the Motion to Discharge: Fixture',
        measure_key: 'congress:119:sjres:1',
        measure_type: 'joint_resolution',
        measure_title:
          'A joint resolution terminating the national emergency declared with respect to a Fixture.',
      }),
    ]);
    expect(row).toMatchObject({
      kind: 'fast_track',
      fast_track_statute: 'nea',
      yes_relation: 'for_measure',
      rule_id: 'senate-discharge-nea',
    });
  });

  it('discharge without a statute is procedure', () => {
    const senate = files?.get('us-senate') ?? null;
    const [row] = classifyRollCalls(senate, [
      ingestRow({
        source_key: 'senate:119:1:1',
        body_key: 'us-senate',
        question: 'On the Motion to Discharge',
        motion_text: 'On the Motion to Discharge: A resolution requesting a fixture report.',
        measure_key: 'congress:119:sres:1',
        measure_type: 'resolution',
        measure_title:
          'A resolution requesting information on a fixture country pursuant to section 502B(c) of the Foreign Assistance Act of 1961.',
      }),
    ]);
    expect(row).toMatchObject({
      kind: 'procedure',
      fast_track_statute: null,
      rule_id: 'senate-discharge',
    });
  });

  it('table an amendment is amendment, table a measure is killing', () => {
    const senate = files?.get('us-senate') ?? null;
    const house = files?.get('us-house') ?? null;
    const senateKinds = classifyRollCalls(
      senate,
      [
        'On the Motion to Table: To improve the bill.',
        'On the Motion to Table: In the nature of a substitute.',
        'On the Motion to Table S.Amdt. 12 to H.R. 1',
        'On the Motion to Table: A bill to make a fixture appropriation.',
      ].map((motion, i) =>
        ingestRow({
          source_key: `senate:119:1:${String(i + 1)}`,
          body_key: 'us-senate',
          question: 'On the Motion to Table',
          motion_text: motion,
        }),
      ),
    ).map((row) => row.kind);
    expect(senateKinds).toEqual(['amendment', 'amendment', 'amendment', 'killing']);
    const houseKinds = classifyRollCalls(house, [
      ingestRow({
        question: 'On Motion to Table the Amendment',
        motion_text: 'On Motion to Table the Amendment',
      }),
      ingestRow({
        source_key: 'house:119:1:2',
        question: 'On Motion to Table',
        motion_text: 'On Motion to Table: Censuring a fixture member',
      }),
      ingestRow({
        source_key: 'house:119:1:3',
        question: 'On Motion to Table the Motion to Reconsider',
        motion_text: 'On Motion to Table the Motion to Reconsider',
      }),
    ]).map((row) => [row.kind, row.yes_relation]);
    expect(houseKinds).toEqual([
      ['amendment', 'none'],
      ['killing', 'stopped_measure'],
      ['procedure', 'none'],
    ]);
  });

  it('no rule file classifies unknown', () => {
    const [row] = classifyRollCalls(null, [ingestRow()]);
    expect(row).toMatchObject({
      kind: 'unknown',
      yes_relation: 'none',
      rule_id: null,
      fast_track_statute: null,
    });
  });

  it('procedure matches one element', () => {
    const file = MotionRulesFileSchema.parse({
      body: 'wa-house',
      version: '2026.1',
      rules: [
        { id: 'committee', match: { procedure: '^committee-' }, kind: 'committee' },
        {
          id: 'special',
          match: { procedure: '^Providing for (the )?consideration' },
          kind: 'special_rule',
        },
      ],
      default: 'unknown',
    });
    const [committee, special, none] = classifyRollCalls(file, [
      ingestRow({ procedure: ['passage', 'committee-passage'] }),
      ingestRow({ procedure: ['providing for consideration of the bill (H.R. 1)'] }),
      ingestRow({ procedure: [] }),
    ]);
    expect(committee?.kind).toBe('committee');
    expect(special?.kind).toBe('special_rule');
    expect(none?.kind).toBe('unknown');
    // Tested against each value, never the values joined.
    const [joined] = classifyRollCalls(file, [
      ingestRow({ procedure: ['passage,committee-passage'] }),
    ]);
    expect(joined?.kind).toBe('unknown');
  });
});

describe('contestOf: contest arithmetic', () => {
  it.each([
    [211, 213, 'contested'],
    [412, 10, 'lopsided'],
    [50, 50, 'contested'],
    [100, 0, 'unanimous'],
    [90, 10, 'contested'],
    [91, 10, 'lopsided'],
  ] as const)('%i-%i is %s', (yes, no, contest) => {
    expect(contestOf(yes, no)).toBe(contest);
    expect(classifyRollCalls(null, [ingestRow({ yes_count: yes, no_count: no })])[0]?.contest).toBe(
      contest,
    );
  });
});

describe('decideRollCalls', () => {
  it('deciding vote: of two passage votes the earlier is not_deciding', () => {
    const rows = decideRollCalls(
      [
        classifiedRow({ source_key: 'house:119:1:1', vote_date: '2025-03-01' }),
        classifiedRow({ source_key: 'house:119:1:9', vote_date: '2025-06-01', roll_number: '9' }),
      ],
      [
        mapRow('house:119:1:1', 'congress:119:hr:1@eh'),
        mapRow('house:119:1:9', 'congress:119:hr:1@enr'),
      ],
    );
    expect(rows.map((r) => r.not_counted_reason)).toEqual(['not_deciding', null]);
    expect(rows.map((r) => r.version_key)).toEqual([
      'congress:119:hr:1@eh',
      'congress:119:hr:1@enr',
    ]);
  });

  it('deciding vote: the last fast_track decides when there is no passage', () => {
    const rows = decideRollCalls(
      [
        classifiedRow({
          source_key: 'senate:119:1:1',
          body_key: 'us-senate',
          kind: 'fast_track',
          fast_track_statute: 'war_powers',
          vote_date: '2025-03-01',
        }),
        classifiedRow({
          source_key: 'senate:119:1:5',
          body_key: 'us-senate',
          kind: 'fast_track',
          fast_track_statute: 'war_powers',
          vote_date: '2025-04-01',
          roll_number: '5',
        }),
      ],
      [
        mapRow('senate:119:1:1', 'congress:119:hr:1@ih'),
        mapRow('senate:119:1:5', 'congress:119:hr:1@ih'),
      ],
    );
    expect(rows.map((r) => r.not_counted_reason)).toEqual(['not_deciding', null]);
  });

  it('deciding vote: a fast_track and a killing roll call read two_deciding_kinds', () => {
    const rows = decideRollCalls(
      [
        classifiedRow({
          source_key: 'senate:119:2:5',
          body_key: 'us-senate',
          kind: 'fast_track',
          fast_track_statute: 'war_powers',
          vote_date: '2026-01-08',
          yes_count: 52,
          no_count: 47,
        }),
        classifiedRow({
          source_key: 'senate:119:2:9',
          body_key: 'us-senate',
          kind: 'killing',
          vote_date: '2026-01-14',
          yes_count: 50,
          no_count: 50,
        }),
      ],
      [
        mapRow('senate:119:2:5', 'congress:119:hr:1@is'),
        mapRow('senate:119:2:9', 'congress:119:hr:1@is'),
      ],
    );
    expect(rows.map((r) => r.not_counted_reason)).toEqual(['two_deciding_kinds', 'motion_kind']);
  });

  it('reason order', () => {
    const rows = decideRollCalls(
      [
        // Not deciding and uncontested: not_deciding first.
        classifiedRow({
          source_key: 'house:119:1:1',
          vote_date: '2025-03-01',
          yes_count: 400,
          no_count: 2,
        }),
        classifiedRow({ source_key: 'house:119:1:2', vote_date: '2025-04-01', roll_number: '2' }),
        // A contested deciding passage with no version: no_version.
        classifiedRow({ source_key: 'house:119:1:3', measure_key: 'congress:119:hr:3' }),
        // A contested deciding passage tied to a version whose map row reads text_changed.
        classifiedRow({ source_key: 'house:119:1:4', measure_key: 'congress:119:hr:4' }),
      ],
      [
        mapRow('house:119:1:1', 'congress:119:hr:1@eh'),
        mapRow('house:119:1:2', 'congress:119:hr:1@eh'),
        mapRow('house:119:1:3', null, 'no_version', 'congress:119:hr:3'),
        mapRow('house:119:1:4', 'congress:119:hr:4@eh', 'text_changed', 'congress:119:hr:4'),
      ],
    );
    expect(rows.map((r) => r.not_counted_reason)).toEqual([
      'not_deciding',
      null,
      'no_version',
      'text_changed',
    ]);
  });

  it('awaiting_text stored as no_version', () => {
    const [row] = decideRollCalls(
      [classifiedRow()],
      [mapRow('house:119:1:1', null, 'awaiting_text')],
    );
    expect(row).toMatchObject({ version_key: null, not_counted_reason: 'no_version' });
  });

  it('a roll call with no measure reads motion_kind, or no_version for a passage kind', () => {
    const rows = decideRollCalls(
      [
        classifiedRow({ measure_key: null, measure_type: null, kind: 'procedure' }),
        classifiedRow({ source_key: 'house:119:1:2', measure_key: null, measure_type: null }),
      ],
      [],
    );
    expect(rows.map((r) => [r.not_counted_reason, r.version_key])).toEqual([
      ['motion_kind', null],
      ['no_version', null],
    ]);
  });
});

describe('motionRuleSummary', () => {
  it.each(['us-house', 'us-senate', 'wa-house'])(
    'rows of %s parse with MotionRuleRowSchema',
    (body) => {
      const file = files?.get(body);
      if (file === undefined) throw new Error(`no rule file for ${body}`);
      const summary = motionRuleSummary(file);
      expect(summary.version).toBe(file.version);
      for (const row of summary.rows) {
        expect(MotionRuleRowSchema.safeParse(row).success).toBe(true);
        expect(row.counted).toBe(row.kind === 'passage' || row.kind === 'fast_track');
        expect(row.fast_track_statute !== null).toBe(row.kind === 'fast_track');
      }
      expect(summary.rows.some((row) => row.kind === 'unknown')).toBe(true);
    },
  );

  it("names each statute of the Senate's fast-track kind once", () => {
    const file = files?.get('us-senate');
    if (file === undefined) throw new Error('no us-senate rule file');
    const statutes = motionRuleSummary(file)
      .rows.filter((row) => row.kind === 'fast_track')
      .map((row) => row.fast_track_statute);
    expect(statutes).toEqual(['aeca_36b', 'war_powers', 'nea', 'cra']);
    const passage = motionRuleSummary(file).rows.find((row) => row.kind === 'passage');
    expect(passage?.examples).toContain('On the Joint Resolution');
  });
});
