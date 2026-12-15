import { beforeAll, describe, expect, it } from 'vitest';
import { loadMotionRules } from '../lib/data-files-records.ts';
import type { BillStatus } from '../sources/govinfo.ts';
import type { DumpRow } from '../sources/openstates-dump/tables.ts';
import type { VoteviewRollCall } from '../sources/voteview.ts';
import { classifyRollCalls, compileMotionRules } from './motion-rules.ts';
import { classifiedRow, ingestRow } from './motion-rules.rows.fixtures.ts';
import type { CompiledMotionRules } from './motion-rules.ts';
import { localFiles } from './__fixtures__/local/zz-local.ts';
import {
  labelVersionOf,
  selectByRules,
  selectionReasonOf,
  selectionRoute,
  selectLocalMeasures,
  selectMeasures,
  congressRollCallFacts,
  contestOf,
  rollCallStoredReason,
  stateRollCallFacts,
  toCountabilityRollCall,
} from './select.ts';
import type { SelectionRow } from './types.ts';

let files: Awaited<ReturnType<typeof loadMotionRules>> | null = null;
beforeAll(async () => {
  files = await loadMotionRules();
}, 30_000);

function committed(body: string): CompiledMotionRules {
  return compileMotionRules(committedFile(body));
}

function committedFile(body: string) {
  const file = files?.get(body);
  if (file === undefined) throw new Error(`no rule file for ${body}`);
  return file;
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
    // A point of order is killing on a measure under a fast-track statute, procedure otherwise.
    const bill = {
      measureKey: 'congress:119:sjres:1',
      title:
        'A joint resolution to direct the removal of United States Armed Forces from hostilities within or against a Fixture.',
      officialTitle: null,
      versions: [],
    } as unknown as BillStatus;
    const [facts] = congressRollCallFacts({ rules: senate, rollCalls: [rollCall({})], bill });
    expect(
      congressRollCallFacts({ rules: senate, rollCalls: [rollCall({})], bill: null })[0]?.kind,
    ).toBe('procedure');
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

describe('selectMeasures (PIPE-records-select rules 2 and 3)', () => {
  it('412-10 is lopsided and listed in Congress', () => {
    const [row] = selectMeasures('congress', 'us-house', [
      classifiedRow({ yes_count: 412, no_count: 10 }),
    ]);
    expect(row).toEqual({
      body_key: 'us-house',
      measure_key: 'congress:119:hr:1',
      selected: true,
      basis: 'non_unanimous_deciding',
      lopsided_only: true,
      screen: null,
    });
  });

  it('412-10 is not labelled in a state', () => {
    const [row] = selectMeasures('state', 'wa-house', [
      classifiedRow({ body_key: 'wa-house', yes_count: 412, no_count: 10 }),
    ]);
    expect(row).toMatchObject({ selected: false, basis: null, lopsided_only: true });
  });

  it('211-213 is contested', () => {
    const rollCall = classifiedRow({ yes_count: 211, no_count: 213 });
    expect(rollCall.contest).toBe('contested');
    expect(selectMeasures('congress', 'us-house', [rollCall])[0]).toMatchObject({
      selected: true,
      basis: 'non_unanimous_deciding',
      lopsided_only: false,
    });
    expect(
      selectMeasures('state', 'wa-house', [{ ...rollCall, body_key: 'wa-house' }])[0],
    ).toMatchObject({ selected: true, basis: 'contested_floor', lopsided_only: false });
  });

  it('a 50-50 point of order is contested and killing, and its measure is selected', () => {
    const [pointOfOrder] = classifyRollCalls(committedFile('us-senate'), [
      ingestRow({
        source_key: 'senate:119:2:9',
        body_key: 'us-senate',
        question: 'On the Point of Order',
        motion_text:
          'On the Point of Order: A joint resolution to direct the removal of a fixture.',
        measure_key: 'congress:119:sjres:98',
        measure_type: 'joint_resolution',
        measure_title:
          'A joint resolution to direct the removal of United States Armed Forces from hostilities within or against a Fixture.',
        yes_count: 50,
        no_count: 50,
      }),
    ]);
    expect(pointOfOrder).toMatchObject({ kind: 'killing', contest: 'contested' });
    expect(
      selectMeasures('congress', 'us-senate', pointOfOrder === undefined ? [] : [pointOfOrder]),
    ).toEqual([
      {
        body_key: 'us-senate',
        measure_key: 'congress:119:sjres:98',
        selected: true,
        basis: 'non_unanimous_deciding',
        lopsided_only: false,
        screen: null,
      },
    ]);
  });

  it('procedural-only measure selected', () => {
    const rows = [
      classifiedRow({
        source_key: 'senate:119:1:1',
        body_key: 'us-senate',
        kind: 'procedure',
        yes_count: 99,
        no_count: 0,
      }),
      classifiedRow({
        source_key: 'senate:119:1:2',
        body_key: 'us-senate',
        kind: 'procedure',
        yes_count: 52,
        no_count: 47,
      }),
    ];
    expect(selectMeasures('congress', 'us-senate', rows)[0]).toMatchObject({
      selected: true,
      basis: 'procedural_only',
      lopsided_only: false,
    });
    // Unanimous procedure alone selects nothing.
    expect(selectMeasures('congress', 'us-senate', rows.slice(0, 1))[0]).toMatchObject({
      selected: false,
      basis: null,
    });
  });

  it('committee votes do not select a state measure', () => {
    const [row] = selectMeasures('state', 'wa-house', [
      classifiedRow({ body_key: 'wa-house', kind: 'committee', yes_count: 7, no_count: 6 }),
    ]);
    expect(row).toMatchObject({ selected: false, basis: null, lopsided_only: false });
  });

  it('unknown kinds select a state measure (a body with no rule file yet)', () => {
    const rows = classifyRollCalls(null, [
      ingestRow({ body_key: 'nc-house', yes_count: 60, no_count: 55 }),
    ]);
    expect(rows[0]?.kind).toBe('unknown');
    expect(selectMeasures('state', 'nc-house', rows)[0]).toMatchObject({
      selected: true,
      basis: 'contested_floor',
    });
  });

  it('one row per measure with a roll call in the body; none for a roll call with no measure', () => {
    const rows = selectMeasures('congress', 'us-house', [
      classifiedRow({ source_key: 'house:119:1:1' }),
      classifiedRow({ source_key: 'house:119:1:2', roll_number: '2' }),
      classifiedRow({ source_key: 'house:119:1:3', measure_key: null, measure_type: null }),
      classifiedRow({
        source_key: 'senate:119:1:4',
        body_key: 'us-senate',
        measure_key: 'congress:119:s:4',
      }),
      classifiedRow({
        source_key: 'house:119:1:5',
        measure_key: 'congress:119:hr:5',
        kind: 'amendment',
      }),
    ]);
    expect(rows.map((row) => [row.measure_key, row.selected])).toEqual([
      ['congress:119:hr:1', true],
      ['congress:119:hr:5', false],
    ]);
  });
});

describe('selection rule 4 (local bodies)', () => {
  const salience = localFiles().localSalience ?? [];
  const local = (item: string, matter: string, yes: number, no: number) =>
    classifiedRow({
      source_key: `legistar:fixture-city:${item}`,
      body_key: 'legistar:fixture-city',
      measure_key: `legistar:fixture-city:${matter}`,
      measure_type: 'local_matter',
      yes_count: yes,
      no_count: no,
      kind: 'unknown',
    });
  const titles = new Map([
    ['legistar:fixture-city:1', 'Approve a tax abatement agreement with Fixture Corp'],
    ['legistar:fixture-city:2', 'Fixture ordinance'],
    ['legistar:fixture-city:3', 'Appointment of Fixture Member 4 to the Fixture Board'],
  ]);

  it('a Seattle-style unanimous tax abatement matched by the salience list is selected', () => {
    const rows = selectLocalMeasures(
      'legistar:fixture-city',
      [local('11', '1', 9, 0)],
      titles,
      salience,
    );
    expect(rows).toEqual([
      {
        body_key: 'legistar:fixture-city',
        measure_key: 'legistar:fixture-city:1',
        selected: true,
        basis: 'local_salience',
        lopsided_only: false,
        screen: null,
      },
    ]);
  });

  it('a 7-2 vote is selected for its dissent, whatever its kind', () => {
    const rows = selectLocalMeasures(
      'legistar:fixture-city',
      [local('21', '2', 9, 0), local('22', '2', 7, 2), local('11', '1', 8, 1)],
      titles,
      salience,
    );
    expect(rows.map((row) => [row.measure_key, row.selected, row.basis])).toEqual([
      ['legistar:fixture-city:1', true, 'local_dissent'],
      ['legistar:fixture-city:2', true, 'local_dissent'],
    ]);
  });

  it('a 9-0 appointment is not selected', () => {
    const rows = selectLocalMeasures(
      'legistar:fixture-city',
      [local('31', '3', 9, 0)],
      titles,
      salience,
    );
    expect(rows[0]).toMatchObject({ selected: false, basis: null, lopsided_only: false });
  });

  it('roll calls of another body are left out, and a local body is never selected by rules 2 and 3', () => {
    expect(
      selectLocalMeasures('legistar:other-city', [local('11', '1', 7, 2)], titles, salience),
    ).toEqual([]);
    expect(() => selectMeasures('local', 'legistar:fixture-city', [])).toThrow(RangeError);
  });
});

describe('rules 6 and 7 after rules 1 to 5', () => {
  const BODIES = [
    { key: 'us-house', tier: 'congress', screen: null },
    { key: 'nc-house', tier: 'state', screen: 'on' },
    { key: 'tx-house', tier: 'state', screen: 'off' },
    { key: 'legistar:fixture-city', tier: 'local', screen: null },
  ] as const;
  const NC_BILL = 'openstates:ocd-bill/00000000-0000-4000-8000-0000000000a1';
  const NC_LOPSIDED = 'openstates:ocd-bill/00000000-0000-4000-8000-0000000000a2';
  const TX_BILL = 'openstates:ocd-bill/00000000-0000-4000-8000-0000000000a3';
  const HR = (n: number) => `congress:119:hr:${String(n)}`;
  const row = (
    body: string,
    measure: string,
    selected: boolean,
    lopsided = false,
  ): SelectionRow => ({
    body_key: body,
    measure_key: measure,
    selected,
    basis: selected ? 'contested_floor' : null,
    lopsided_only: lopsided,
    screen: null,
  });
  const bodyOf = new Map<string, string>([
    [HR(1), 'us-house'],
    [HR(2), 'us-house'],
    [NC_LOPSIDED, 'nc-house'],
    ['legistar:fixture-city:44', 'legistar:fixture-city'],
  ]);
  const ruled = () =>
    selectByRules({
      bodies: BODIES,
      voted: [
        { ...row('us-house', HR(1), true), basis: 'non_unanimous_deciding' },
        row('nc-house', NC_LOPSIDED, false, true),
      ],
      sponsored: [
        { measureKey: HR(3), bodyKey: 'us-house', reason: 'sponsorship' },
        { measureKey: NC_BILL, bodyKey: 'nc-house', reason: 'sponsorship' },
        { measureKey: TX_BILL, bodyKey: 'tx-house', reason: 'sponsorship' },
      ],
      executive: [
        // Already selected by its roll call: it keeps `vote`.
        { measureKey: HR(1), reason: 'executive', versionHint: 'enrolled' },
        { measureKey: HR(2), reason: 'executive', versionHint: 'enrolled' },
        // Already selected as sponsored: it keeps `sponsorship`.
        { measureKey: HR(3), reason: 'executive', versionHint: 'enrolled' },
        { measureKey: NC_LOPSIDED, reason: 'executive', versionHint: 'newest' },
        { measureKey: 'legistar:fixture-city:44', reason: 'executive', versionHint: 'newest' },
        // A measure whose body is not known is counted and never placed.
        { measureKey: HR(9), reason: 'executive', versionHint: 'newest' },
      ],
      bodyOfMeasure: (key) => bodyOf.get(key) ?? null,
    });

  it('a state sponsored-only bill reaches the screen; with the screen off, the label call', () => {
    const out = ruled().selected;
    expect(out.find((s) => s.measureKey === NC_BILL)).toEqual({
      bodyKey: 'nc-house',
      measureKey: NC_BILL,
      reason: 'sponsorship',
      route: 'issue_screen',
      versionHint: 'newest',
    });
    expect(out.find((s) => s.measureKey === TX_BILL)?.route).toBe('label_a');
  });

  it('a Congress one goes straight to label_a', () => {
    expect(ruled().selected.find((s) => s.measureKey === HR(3))).toEqual({
      bodyKey: 'us-house',
      measureKey: HR(3),
      reason: 'sponsorship',
      route: 'label_a',
      versionHint: 'newest',
    });
    expect(selectionRoute({ tier: 'congress', screen: null })).toBe('label_a');
  });

  it('a local matter of rule 7 is queued tag_only', () => {
    expect(ruled().selected.find((s) => s.measureKey === 'legistar:fixture-city:44')).toEqual({
      bodyKey: 'legistar:fixture-city',
      measureKey: 'legistar:fixture-city:44',
      reason: 'executive',
      route: 'tag_only',
      versionHint: 'newest',
    });
  });

  it('a measure selected by several rules keeps the first reason and is listed once', () => {
    const out = ruled();
    const reasons = out.selected.map((s) => [s.measureKey, s.reason, s.versionHint]);
    expect(reasons).toContainEqual([HR(1), 'vote', 'voted']);
    expect(reasons).toContainEqual([HR(2), 'executive', 'enrolled']);
    expect(reasons).toContainEqual([HR(3), 'sponsorship', 'newest']);
    expect(new Set(out.selected.map((s) => s.measureKey)).size).toBe(out.selected.length);
    expect(out.unplaced).toBe(1);
  });

  it('an unselected lopsided state bill an executive acted on is selected, its mark kept', () => {
    expect(ruled().rows.find((r) => r.measure_key === NC_LOPSIDED)).toEqual({
      body_key: 'nc-house',
      measure_key: NC_LOPSIDED,
      selected: true,
      basis: 'executive',
      reason: 'executive',
      lopsided_only: true,
      screen: null,
    });
  });

  it('every selected row carries its reason; an older row with none reads vote', () => {
    const rows = ruled().rows;
    expect(rows.filter((r) => r.selected).every((r) => r.reason !== undefined)).toBe(true);
    expect(rows.find((r) => r.measure_key === HR(1))?.reason).toBe('vote');
    expect(selectionReasonOf({})).toBe('vote');
    const keys = rows.map((r) => `${r.body_key}|${r.measure_key}`);
    expect(keys).toEqual([...keys].sort());
  });
});

describe('labelVersionOf (the text rules 6 and 7 label)', () => {
  const M = 'congress:119:hr:5';
  const v = (code: string, date: string | null) => ({
    source_key: `${M}@${code}`,
    measure_key: M,
    version_code: code,
    version_date: date,
  });
  const versions = [v('ih', '2025-01-10'), v('rh', '2025-03-01'), v('eh', '2025-04-01')];

  it('the newest dated version; an undated one only when none is dated', () => {
    expect(labelVersionOf(versions, M, 'newest')).toBe(`${M}@eh`);
    expect(labelVersionOf([v('ih', '2025-01-10'), v('xx', null)], M, 'newest')).toBe(`${M}@ih`);
    expect(labelVersionOf([v('xx', null)], M, 'newest')).toBe(`${M}@xx`);
  });

  it('the enrolled version when the source lists one, undated as GovInfo leaves it', () => {
    expect(labelVersionOf([...versions, v('enr', null)], M, 'enrolled')).toBe(`${M}@enr`);
    expect(labelVersionOf(versions, M, 'enrolled')).toBe(`${M}@eh`);
  });

  it('none for a measure with no version', () => {
    expect(labelVersionOf(versions, 'congress:119:hr:6', 'newest')).toBeNull();
  });
});
