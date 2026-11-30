// TEST-records-motion-rules: every body's rule file against its saved records, and the ten
// walked roll calls (PIPE-motion-rules "Fixtures"; D-783).
import type {
  FastTrackStatute,
  RollCallKind,
  RollCallNotCountedReason,
  YesRelation,
} from '@citizenrun/shared/record';
import { beforeAll, describe, expect, it } from 'vitest';
import { loadMotionRules } from '../lib/data-files-records.ts';
import { compileMotionRules } from './motion-rules.ts';
import { readBodyFixtures } from './motion-rules.fixtures.ts';
import type { BodyFixtures } from './motion-rules.fixtures.ts';

const BODIES = ['us-house', 'us-senate', 'wa-house'] as const;

type Walked = {
  readonly body: (typeof BODIES)[number];
  readonly measureKey: string;
  /** The vote's day, or its month where the walk names only the month. */
  readonly date: string;
  readonly yes: number;
  readonly no: number;
  readonly kind: RollCallKind;
  readonly fastTrackStatute: FastTrackStatute | null;
  readonly yesRelation: YesRelation;
  readonly reason: RollCallNotCountedReason | null;
};

const E2SHB_1110 = 'openstates:ocd-bill/fec5d690-b840-494a-af94-9a0ffef2a20b';

/** The walked roll calls and the outcome the walk gives each (D-100 row 22). */
export const WALKED: readonly Walked[] = [
  {
    body: 'us-house',
    measureKey: 'congress:118:hr:6126',
    date: '2023-11-02',
    yes: 226,
    no: 196,
    kind: 'passage',
    fastTrackStatute: null,
    yesRelation: 'for_measure',
    reason: null,
  },
  {
    body: 'us-house',
    measureKey: 'congress:118:hres:771',
    date: '2023-10-25',
    yes: 412,
    no: 10,
    kind: 'passage',
    fastTrackStatute: null,
    yesRelation: 'for_measure',
    reason: 'not_contested',
  },
  {
    body: 'us-senate',
    measureKey: 'congress:119:sjres:41',
    date: '2025-07-30',
    yes: 27,
    no: 70,
    kind: 'fast_track',
    fastTrackStatute: 'aeca_36b',
    yesRelation: 'for_measure',
    reason: null,
  },
  {
    body: 'us-house',
    measureKey: 'congress:119:hconres:64',
    date: '2025-12-17',
    yes: 211,
    no: 213,
    kind: 'passage',
    fastTrackStatute: null,
    yesRelation: 'for_measure',
    reason: null,
  },
  {
    body: 'us-house',
    measureKey: 'congress:119:hr:1834',
    date: '2026-01-08',
    yes: 230,
    no: 196,
    kind: 'passage',
    fastTrackStatute: null,
    yesRelation: 'for_measure',
    reason: null,
  },
  {
    body: 'us-house',
    measureKey: 'congress:119:hr:1',
    date: '2025-05-22',
    yes: 215,
    no: 214,
    kind: 'passage',
    fastTrackStatute: null,
    yesRelation: 'for_measure',
    reason: null,
  },
  {
    body: 'us-house',
    measureKey: 'congress:119:hjres:35',
    date: '2025-02-26',
    yes: 220,
    no: 206,
    kind: 'passage',
    fastTrackStatute: null,
    yesRelation: 'for_measure',
    reason: null,
  },
  {
    body: 'us-house',
    measureKey: 'congress:119:hr:6500',
    date: '2026-09-01',
    yes: 370,
    no: 48,
    kind: 'passage',
    fastTrackStatute: null,
    yesRelation: 'for_measure',
    reason: null,
  },
  {
    body: 'us-house',
    measureKey: 'congress:119:hr:6500',
    date: '2026-01',
    yes: 340,
    no: 54,
    kind: 'passage',
    fastTrackStatute: null,
    yesRelation: 'for_measure',
    reason: 'not_deciding',
  },
  {
    body: 'us-senate',
    measureKey: 'congress:119:sjres:98',
    date: '2026-01-08',
    yes: 52,
    no: 47,
    kind: 'fast_track',
    fastTrackStatute: 'war_powers',
    yesRelation: 'for_measure',
    reason: 'two_deciding_kinds',
  },
  {
    body: 'us-senate',
    measureKey: 'congress:119:sjres:98',
    date: '2026-01-14',
    yes: 50,
    no: 50,
    kind: 'killing',
    fastTrackStatute: null,
    yesRelation: 'stopped_measure',
    reason: 'motion_kind',
  },
  {
    body: 'wa-house',
    measureKey: E2SHB_1110,
    date: '2023-04-18',
    yes: 79,
    no: 18,
    kind: 'passage',
    fastTrackStatute: null,
    yesRelation: 'for_measure',
    reason: null,
  },
];

export type RulesDifference = {
  readonly rollCall: string;
  readonly field: 'kind' | 'yes_relation' | 'not_counted_reason';
  readonly appendix: string | null;
  readonly rules: string | null;
  /** The saved record that causes the difference. */
  readonly record: string;
};

/**
 * Where the rules give another value on the saved records than the walk (PIPE-motion-rules
 * "Fixtures"; D-783). The rules' value stands in expected.yaml.
 */
export const RULES_DIFFER_FROM_APPENDIX: readonly RulesDifference[] = [
  {
    rollCall: 'house:119:1:145',
    field: 'not_counted_reason',
    appendix: null,
    rules: 'not_deciding',
    record:
      "us-house/house_119_1_190.csv: the House's 'On Motion to Concur in the Senate Amendment' of 2025-07-03 (218-214) is H.R. 1's later passage-kind vote",
  },
  {
    rollCall: 'house:119:1:346',
    field: 'not_counted_reason',
    appendix: null,
    rules: 'no_version',
    record:
      'us-house/measures/BILLSTATUS-119hconres64.xml: its one text version is ih; the resolution failed 211-213, so it has no engrossed text (eh) to tie the vote to',
  },
  {
    rollCall: 'openstates:ocd-vote/8bc548e9-a8e0-468a-910e-900c169df463',
    field: 'not_counted_reason',
    appendix: null,
    rules: 'no_version',
    record:
      'wa-house/openstates_ocd-vote_8bc548e9-a8e0-468a-910e-900c169df463.json: every billversion row of the bill has an empty date, so no version can be tied',
  },
];

async function allFixtures(): Promise<ReadonlyMap<string, BodyFixtures>> {
  const files = await loadMotionRules();
  const out = new Map<string, BodyFixtures>();
  for (const [body, file] of files) {
    out.set(body, await readBodyFixtures(body, compileMotionRules(file)));
  }
  return out;
}

// Parsing the saved bill status files takes about a second here, so it runs once per file.
let loaded: ReadonlyMap<string, BodyFixtures> | null = null;
beforeAll(async () => {
  loaded = await allFixtures();
}, 60_000);

function fixtures(): ReadonlyMap<string, BodyFixtures> {
  if (loaded === null) throw new Error('the fixtures were not read');
  return loaded;
}

describe('TEST-records-motion-rules', () => {
  it("every fixture of every body's file passes", () => {
    const bodies = fixtures();
    expect([...bodies.keys()].sort()).toEqual([...BODIES]);
    for (const [body, { facts, expected }] of bodies) {
      // A fixture without a row, or a row without a fixture, fails.
      expect([...facts.keys()].sort(), body).toEqual(Object.keys(expected).sort());
      for (const [name, row] of Object.entries(expected)) {
        const got = facts.get(name);
        expect(got, name).toBeDefined();
        if (got === undefined) continue;
        if (body.startsWith('us-')) {
          // A Voteview excerpt's row names its roll call, and it must be the fixture's.
          expect(row.roll_call, name).toBe(got.key);
        } else {
          expect(row.roll_call, name).toBeUndefined();
        }
        expect(
          { kind: got.kind, yes_relation: got.yesRelation, not_counted_reason: got.storedReason },
          name,
        ).toEqual({
          kind: row.kind,
          yes_relation: row.yes_relation,
          not_counted_reason: row.not_counted_reason,
        });
      }
    }
  });

  it('the walked roll calls are in the fixtures', () => {
    const bodies = fixtures();
    for (const walked of WALKED) {
      const found = [...(bodies.get(walked.body)?.facts.values() ?? [])].filter(
        (f) =>
          f.measureKey === walked.measureKey &&
          f.date.startsWith(walked.date) &&
          f.yes === walked.yes &&
          f.no === walked.no,
      );
      expect(found, `${walked.measureKey} ${walked.date}`).toHaveLength(1);
    }
  });

  it("the ten roll calls come out as the appendix's right-hand column", () => {
    const bodies = fixtures();
    const used = new Set<RulesDifference>();
    for (const walked of WALKED) {
      const got = [...(bodies.get(walked.body)?.facts.values() ?? [])].find(
        (f) =>
          f.measureKey === walked.measureKey &&
          f.date.startsWith(walked.date) &&
          f.yes === walked.yes &&
          f.no === walked.no,
      );
      expect(got).toBeDefined();
      if (got === undefined) continue;
      expect(got.fastTrackStatute).toBe(walked.fastTrackStatute);
      const fields = {
        kind: [walked.kind, got.kind],
        yes_relation: [walked.yesRelation, got.yesRelation],
        not_counted_reason: [walked.reason, got.storedReason],
      } as const;
      for (const [field, [appendix, rules]] of Object.entries(fields)) {
        const listed = RULES_DIFFER_FROM_APPENDIX.find(
          (d) => d.rollCall === got.key && d.field === field,
        );
        if (listed === undefined) {
          expect(rules, `${got.key} ${field}`).toBe(appendix);
        } else {
          // A listed difference is real: the walk's value and the rules' value are the ones named.
          expect({ appendix: listed.appendix, rules: listed.rules }).toEqual({ appendix, rules });
          expect(rules).not.toBe(appendix);
          used.add(listed);
        }
      }
    }
    expect(used.size).toBe(RULES_DIFFER_FROM_APPENDIX.length);
  });
});
