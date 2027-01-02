// TEST-records-motion-rules: every body's rule file against its saved records, and the ten
// walked roll calls (PIPE-motion-rules "Fixtures"; D-783).
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type {
  FastTrackStatute,
  RollCallKind,
  RollCallNotCountedReason,
  YesRelation,
} from '@citizenrun/shared/record';
import { beforeAll, describe, expect, it } from 'vitest';
import { loadMotionRulesSync } from '../lib/data-files-records.ts';
import { repoRoot } from '../lib/paths.ts';
import { writeSavedSample } from '../testing/saved-sample.ts';
import { writeLocalDataTree } from './__fixtures__/local/zz-local.ts';
import { runLocalActionFixtures } from './local-fixtures.ts';
import { motionRulesPass, runMotionRuleFixtures } from './motion-rules.fixtures.ts';
import type { FixtureResult } from './motion-rules.fixtures.ts';

const BODIES = [
  'al-house',
  'al-senate',
  'az-house',
  'az-senate',
  'ca-house',
  'ca-senate',
  'co-house',
  'co-senate',
  'ct-house',
  'ct-senate',
  'dc-legislature',
  'de-house',
  'de-senate',
  'fl-house',
  'fl-senate',
  'ga-house',
  'ga-senate',
  'hi-house',
  'hi-senate',
  'ia-house',
  'ia-senate',
  'id-house',
  'id-senate',
  'il-house',
  'il-senate',
  'in-house',
  'in-senate',
  'ks-house',
  'ks-senate',
  'ky-house',
  'ky-senate',
  'legistar:chicago-elms',
  'legistar:columbus',
  'legistar:montgomery-md-votes',
  'legistar:nashville',
  'legistar:oakland',
  'legistar:phoenix',
  'legistar:sanantonio',
  'legistar:seattle',
  'legistar:socrata-austin',
  'legistar:socrata-dallas',
  'ma-house',
  'ma-senate',
  'md-house',
  'md-senate',
  'me-house',
  'me-senate',
  'mi-house',
  'mi-senate',
  'mn-house',
  'mn-senate',
  'ms-house',
  'ms-senate',
  'mt-house',
  'mt-senate',
  'nd-house',
  'nd-senate',
  'ne-legislature',
  'nh-house',
  'nh-senate',
  'nj-house',
  'nj-senate',
  'nm-house',
  'nm-senate',
  'nv-house',
  'nv-senate',
  'ny-house',
  'ny-senate',
  'oh-house',
  'oh-senate',
  'ok-house',
  'ok-senate',
  'or-house',
  'or-senate',
  'pa-house',
  'pa-senate',
  'ri-house',
  'ri-senate',
  'sc-house',
  'sc-senate',
  'sd-house',
  'sd-senate',
  'tn-house',
  'tn-senate',
  'us-house',
  'us-senate',
  'ut-house',
  'ut-senate',
  'vt-house',
  'vt-senate',
  'wa-house',
  'wi-house',
  'wi-senate',
  'wv-house',
  'wv-senate',
  'wy-house',
  'wy-senate',
] as const;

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

// Parsing the saved bill status files takes a few seconds here, so the runner runs once.
let loaded: readonly FixtureResult[] | null = null;
beforeAll(async () => {
  loaded = await runMotionRuleFixtures(repoRoot());
}, 120_000);

function results(): readonly FixtureResult[] {
  if (loaded === null) throw new Error('the fixtures were not run');
  return loaded;
}

function describeFailure(result: FixtureResult): string {
  return `${result.body}/${result.file}: ${result.problem ?? ''} expected ${JSON.stringify(result.expected)} got ${JSON.stringify(result.got)}`;
}

/** The walked roll call among a body's cases: same measure, date (or month) and tallies. */
function findWalked(walked: Walked): FixtureResult[] {
  return results().filter(
    (r) =>
      r.body === walked.body &&
      r.decided !== null &&
      r.decided.measure_key === walked.measureKey &&
      r.decided.vote_date.startsWith(walked.date) &&
      r.decided.yes_count === walked.yes &&
      r.decided.no_count === walked.no,
  );
}

describe('TEST-records-motion-rules', () => {
  it('runs a rule file for every body present', () => {
    expect([...new Set(results().map((r) => r.body))].sort()).toEqual([...BODIES]);
  });

  it.each(BODIES)("every fixture of every body's file passes: %s", (body) => {
    const own = results().filter((r) => r.body === body);
    expect(own.length).toBeGreaterThan(0);
    expect(own.filter((r) => !r.pass).map(describeFailure)).toEqual([]);
  });

  it('the ten roll calls come out as expected.yaml holds them', () => {
    const used = new Set<RulesDifference>();
    for (const walked of WALKED) {
      const found = findWalked(walked);
      expect(found, `${walked.measureKey} ${walked.date}`).toHaveLength(1);
      const got = found[0]?.decided;
      if (got === null || got === undefined) continue;
      // The case passes its expected.yaml row, and the row is the walk's value or a listed difference.
      expect(found[0]?.pass, `${walked.measureKey} ${walked.date}`).toBe(true);
      expect(got.fast_track_statute).toBe(walked.fastTrackStatute);
      const fields = {
        kind: [walked.kind, got.kind],
        yes_relation: [walked.yesRelation, got.yes_relation],
        not_counted_reason: [walked.reason, got.not_counted_reason],
      } as const;
      for (const [field, [appendix, rules]] of Object.entries(fields)) {
        const listed = RULES_DIFFER_FROM_APPENDIX.find(
          (d) => d.rollCall === got.source_key && d.field === field,
        );
        if (listed === undefined) {
          expect(rules, `${got.source_key} ${field}`).toBe(appendix);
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

  it('a rule file with a placeholder fails', () => {
    const dir = mkdtempSync(join(tmpdir(), 'motion-rules-'));
    try {
      mkdirSync(join(dir, 'records', 'motion-rules'), { recursive: true });
      writeFileSync(
        join(dir, 'records', 'motion-rules', 'us-house.yaml'),
        [
          'body: us-house',
          "version: '2026.1'",
          'rules:',
          '  - id: fixture-rule',
          '    match: { question_pattern: "<pattern>" }',
          '    kind: passage',
          'default: unknown',
          '',
        ].join('\n'),
      );
      expect(() => loadMotionRulesSync(dir)).toThrow();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('a body without a rule file does not pass', async () => {
    expect(await motionRulesPass(repoRoot(), 'nc-house')).toBe(false);
  });

  it('a body whose every case passes passes', async () => {
    expect(await motionRulesPass(repoRoot(), 'us-senate')).toBe(true);
    expect(await motionRulesPass(repoRoot(), 'legistar:oakland')).toBe(true);
    expect(await motionRulesPass(repoRoot(), 'legistar:phoenix')).toBe(true);
    expect(await motionRulesPass(repoRoot(), 'legistar:sanantonio')).toBe(true);
    expect(await motionRulesPass(repoRoot(), 'legistar:seattle')).toBe(true);
    expect(await motionRulesPass(repoRoot(), 'legistar:socrata-austin')).toBe(true);
    expect(await motionRulesPass(repoRoot(), 'legistar:socrata-dallas')).toBe(true);
  }, 60_000);
});

// --- a local client's action table ---

const LEGISTAR_SAVED = join(repoRoot(), 'pipeline', 'sources', '__fixtures__', 'legistar');
const CASE = 'legistar_fixture-city_81003';
const UNANIMOUS = 'legistar_fixture-city_81004';

/** A copy of a reader fixture, unchanged, with the sidecar a capture writes beside it. */
async function savedCopy(from: string, to: string): Promise<void> {
  const bytes = await readFile(join(LEGISTAR_SAVED, from));
  await writeSavedSample(to, new Uint8Array(bytes), {
    url: 'https://webapi.legistar.com/v1/fixture-city/Events',
    fetchedAt: '2025-12-20T12:00:00.000Z',
    contentType: 'application/json; charset=utf-8',
  });
}

/** A fixture repository root with the local data tree and fixture-city's two cases. */
async function localFixtureRoot(expected: string | null): Promise<string> {
  const root = mkdtempSync(join(tmpdir(), 'zz-local-fixtures-'));
  writeLocalDataTree(root);
  const dir = join(
    root,
    'data',
    'records',
    'motion-rules',
    '__fixtures__',
    'legistar_fixture-city',
  );
  mkdirSync(dir, { recursive: true });
  for (const name of [CASE, UNANIMOUS]) {
    await savedCopy('zz-seattle-eventitems.json', join(dir, `${name}.items.json`));
    await savedCopy('zz-seattle-events.json', join(dir, `${name}.event.json`));
  }
  await savedCopy('zz-seattle-votes-split.json', join(dir, `${CASE}.votes.json`));
  await savedCopy('zz-seattle-votes-unanimous.json', join(dir, `${UNANIMOUS}.votes.json`));
  if (expected !== null) writeFileSync(join(dir, 'expected.yaml'), expected);
  return root;
}

const LOCAL_EXPECTED = [
  '- roll_call: legistar:fixture-city:81003',
  '  kind: passage',
  '  yes_relation: for_measure',
  '  not_counted_reason: null',
  '- roll_call: legistar:fixture-city:81004',
  '  kind: unknown',
  '  yes_relation: none',
  '  not_counted_reason: motion_kind',
  '',
].join('\n');

describe('TEST-records-motion-rules: local action tables', () => {
  it("a local client's fixtures pass", async () => {
    const root = await localFixtureRoot(LOCAL_EXPECTED);
    try {
      const results = await runLocalActionFixtures(root, 'fixture-city');
      expect(results.map(describeFailure).filter((_, i) => results[i]?.pass !== true)).toEqual([]);
      expect(results.map((r) => r.rollCall)).toEqual([
        'legistar:fixture-city:81003',
        'legistar:fixture-city:81004',
      ]);
      expect(results[0]?.decided?.version_key).toBe('legistar:fixture-city:17002@tfixture');
      expect(await runMotionRuleFixtures(root)).toEqual(results);
      expect(await motionRulesPass(root, 'legistar:fixture-city')).toBe(true);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('a wrong expected kind fails', async () => {
    const root = await localFixtureRoot(
      LOCAL_EXPECTED.replace(
        '  kind: unknown\n  yes_relation: none',
        '  kind: passage\n  yes_relation: none',
      ),
    );
    try {
      const results = await runLocalActionFixtures(root, 'fixture-city');
      const wrong = results.find((r) => r.rollCall === 'legistar:fixture-city:81004');
      expect(wrong).toMatchObject({ pass: false, got: { kind: 'unknown' } });
      expect(await motionRulesPass(root, 'legistar:fixture-city')).toBe(false);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('a client with no fixtures does not pass', async () => {
    const root = await localFixtureRoot(null);
    try {
      expect(await runLocalActionFixtures(root, 'fixture-city')).toEqual([]);
      expect(await motionRulesPass(root, 'legistar:fixture-city')).toBe(false);
      expect(await motionRulesPass(root, 'legistar:seattle')).toBe(false);
      expect(await motionRulesPass(root, 'legistar:not-a-client')).toBe(false);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('a saved file that differs from its sidecar fails its case', async () => {
    const root = await localFixtureRoot(LOCAL_EXPECTED);
    try {
      const dir = join(
        root,
        'data',
        'records',
        'motion-rules',
        '__fixtures__',
        'legistar_fixture-city',
      );
      writeFileSync(join(dir, `${CASE}.votes.json`), '[]');
      const results = await runLocalActionFixtures(root, 'fixture-city');
      expect(results.find((r) => r.file === CASE)).toMatchObject({ pass: false });
      expect(await motionRulesPass(root, 'legistar:fixture-city')).toBe(false);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
