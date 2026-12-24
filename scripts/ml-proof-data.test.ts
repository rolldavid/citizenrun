import { readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import {
  AllowedFilingRowSchema,
  EASE_INPUT_KEYS,
  EASE_WEIGHTS,
  EaseInputsSchema,
  FEATURE_CODES,
  FEED_FEATURE_NAMES,
  FEED_RANKER_MODELS,
  ITEM_KEY_PATTERN,
  MATCHER_FEATURES,
  MATCHER_MODEL_NAME,
  VOTES_MODEL_ALPHAS,
  VOTES_MODEL_CODES,
  VOTES_MODEL_FEATURES,
  VOTES_MODEL_NAMES,
  civicId,
  compileVotesModels,
  decideFilingMatch,
  easeFeatureValues,
  isHoldout,
  linearPredict,
  linearRaw,
  looksLikeAddress,
  matcherFloorOf,
  normalizeQuery,
  recomputeEase,
} from '@citizenrun/shared';
import type {
  EaseWeights,
  LinearModelFile,
  OfficeLevel,
  ScoringElection,
  VotesModelSlot,
} from '@citizenrun/shared';
import { LAUNCH_EASE_WEIGHTS, eachZone, seededRandom } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import { repoRoot } from './lib/repo-root.ts';
import {
  DEFAULT_BASE_URL,
  EASE_PROOF_ELECTIONS,
  EASE_PROOF_HOLDER_SINCE,
  EASE_PROOF_HOLDER_UNTIL,
  EASE_PROOF_SEED,
  FEED_PHASES,
  MATCHER_PATTERNS,
  MATCHER_PROOF,
  ProofDataUsageError,
  ProofGuardError,
  REPLAY_PAIRS,
  SEARCH_PROOF_QUESTIONS,
  VOTES_PROOF_ELECTIONS,
  VOTES_PROOF_SEED,
  armMatches,
  assertLocalProofTarget,
  assertStandInTarget,
  expectedTargetVotes,
  pickVotesTargets,
  planVotesResults,
  proofShare,
  scoringBase,
  trainerBase,
  votesOfficeCount,
  changeTime,
  checkSearchPool,
  addDays,
  chooseProbes,
  compareOutcome,
  easeFixtureComparison,
  easeOfficeCount,
  easeProofInputs,
  easeStableWindow,
  expectedActive,
  expectedGateCounts,
  expectedItems,
  expectedMatcherGate,
  feedScaleRow,
  isOutsideRoot,
  linearParityReport,
  monthsTouched,
  mulberry32,
  parityReport,
  parseProofDataArgs,
  parseSearchProofState,
  planEaseProof,
  planReplayWorld,
  proofCandidate,
  proofDecisionRow,
  proofEnv,
  proofHandle,
  proofLine,
  proofNow,
  proofRejectedRow,
  proofSnapshot,
  proofUserRows,
  rankerVersionString,
  searchProofCounts,
  searchProofQuery,
  searchProofRow,
  snapshotUserOrdinal,
} from './ml-proof-data.ts';
import type {
  EaseProofOffice,
  EaseProofPlan,
  ProbeCandidate,
  ProofNameParts,
  ReplayOutcome,
  ProofOffice,
  ProofSearchItem,
  SearchProofPool,
  SearchProofRow,
} from './ml-proof-data.ts';

const NOW = new Date('2027-03-16T12:00:00.000Z');
const DAY = 86_400_000;
const HOUR = 3_600_000;
const V1 = '20270316-aaaaaaa';
const V2 = '20270316-bbbbbbb';
const UUID7 = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const SCRIPT = join(repoRoot(), 'scripts', 'ml-proof-data.ts');
const FIXTURES = join(repoRoot(), 'packages', 'shared', 'src', 'gbdt', '__fixtures__');

/** The millisecond time field of a version 7 uuid. */
function uuidTime(id: string): number {
  return parseInt(id.replaceAll('-', '').slice(0, 12), 16);
}

function guardMessage(env: Record<string, string>, base = DEFAULT_BASE_URL): string {
  try {
    assertLocalProofTarget(proofEnv(env, base));
  } catch (error) {
    expect(error).toBeInstanceOf(ProofGuardError);
    return (error as Error).message;
  }
  throw new Error('the guard did not refuse');
}

function usageMessage(argv: string[]): string {
  try {
    parseProofDataArgs(argv);
  } catch (error) {
    expect(error).toBeInstanceOf(ProofDataUsageError);
    return (error as Error).message;
  }
  throw new Error('the arguments were accepted');
}

describe('the guard', () => {
  it('refuses anything but the local seeded stack', () => {
    const cases: { env: Record<string, string>; base?: string; value: string }[] = [
      {
        env: {
          DATABASE_URL: 'postgresql://citizenrun:citizenrun@localhost:5432/citizenrun_standin',
        },
        value: 'citizenrun_standin',
      },
      {
        env: {
          DATABASE_URL: 'postgresql://citizenrun:citizenrun@db.example.test:5432/citizenrun_e2e',
        },
        value: 'db.example.test',
      },
      {
        env: {
          DATABASE_URL:
            'postgresql://citizenrun:citizenrun@localhost:5432/citizenrun_e2e?host=db.example.test',
        },
        value: 'db.example.test',
      },
      { env: { DATABASE_URL: 'not a url' }, value: 'not a url' },
      { env: { DATA_BUCKET: 'data' }, value: 'data' },
      { env: { DATA_BUCKET: 'e2e-data-x' }, value: 'e2e-data-x' },
      { env: { DATA_ENDPOINT: 'https://t3.storageapi.dev' }, value: 'storageapi' },
      { env: {}, base: 'https://staging.example.test', value: 'staging.example.test' },
    ];
    for (const entry of cases) {
      const message = guardMessage(entry.env, entry.base);
      // The bucket name `data` is also a part of the allowed name, so it is checked as a word.
      expect(message.split(/\s+/)).not.toContain(entry.value);
      if (entry.value !== 'data') {
        expect(message).not.toContain(entry.value);
      }
    }
  });

  it("accepts the seeded stack's values", () => {
    const empty = proofEnv({}, DEFAULT_BASE_URL);
    expect(() => {
      assertLocalProofTarget(empty);
    }).not.toThrow();
    expect(empty.data.forcePathStyle).toBe(true);
    const local = proofEnv(
      {
        DATABASE_URL: 'postgresql://citizenrun:citizenrun@127.0.0.1:5432/citizenrun_e2e',
        DATA_BUCKET: 'e2e-data',
        DATA_ENDPOINT: 'http://127.0.0.1:8333',
        DATA_REGION: 'us-east-1',
        DATA_ACCESS_KEY_ID: 'osdev',
        DATA_SECRET_ACCESS_KEY: 'osdev-secret-key',
        S3_FORCE_PATH_STYLE: 'true',
      },
      'http://127.0.0.1:8080',
    );
    expect(() => {
      assertLocalProofTarget(local);
    }).not.toThrow();
    expect(local.data.forcePathStyle).toBe(true);
  });
});

describe('arguments', () => {
  it('parses the five modes', () => {
    const sessions = join(tmpdir(), 'ml-proof-data-test', 'probes');
    expect(parseProofDataArgs(['--feed-scale'])).toEqual({
      mode: 'feed-scale',
      impressions: 210000,
      part: 'both',
      baseUrl: DEFAULT_BASE_URL,
    });
    expect(parseProofDataArgs(['--feed-scale', '--impressions', '199999'])).toEqual({
      mode: 'feed-scale',
      impressions: 199999,
      part: 'both',
      baseUrl: DEFAULT_BASE_URL,
    });
    expect(parseProofDataArgs(['--feed-scale', '--part', 'first'])).toMatchObject({
      part: 'first',
      impressions: 210000,
    });
    expect(parseProofDataArgs(['--feed-scale', '--part', 'second'])).toMatchObject({
      part: 'second',
    });
    expect(parseProofDataArgs(['--export'])).toEqual({ mode: 'export', baseUrl: DEFAULT_BASE_URL });
    expect(parseProofDataArgs(['--parity', '--versions', `${V1},${V2}`])).toEqual({
      mode: 'parity',
      versions: [V1, V2],
      names: FEED_RANKER_MODELS,
      baseUrl: DEFAULT_BASE_URL,
    });
    expect(
      parseProofDataArgs([
        '--feed-phase',
        'activate_v1',
        '--v1',
        V1,
        '--v2',
        V2,
        '--sessions',
        sessions,
      ]),
    ).toEqual({
      mode: 'feed-phase',
      phase: 'activate_v1',
      v1: V1,
      v2: V2,
      sessionsDir: sessions,
      baseUrl: DEFAULT_BASE_URL,
    });
    expect(parseProofDataArgs(['--clear-models'])).toEqual({
      mode: 'clear-models',
      names: ['feed_engage', 'feed_deep', 'feed_hide'],
      baseUrl: DEFAULT_BASE_URL,
    });
  });

  it('refuses bad arguments', () => {
    const sessions = join(tmpdir(), 'ml-proof-data-test', 'probes');
    const cases: { argv: string[]; flag: string }[] = [
      { argv: [], flag: '--feed-scale' },
      { argv: ['--export', '--parity'], flag: '--parity' },
      { argv: ['--feed-scale', '--impressions', '0'], flag: '--impressions' },
      { argv: ['--feed-scale', '--impressions', '1000001'], flag: '--impressions' },
      { argv: ['--feed-scale', '--impressions', '2.5'], flag: '--impressions' },
      { argv: ['--feed-scale', '--part', 'third'], flag: '--part' },
      { argv: ['--parity', '--versions', '2027-03-16'], flag: '--versions' },
      {
        argv: ['--feed-phase', 'activate_v1', '--v1', V1, '--sessions', sessions],
        flag: '--v2',
      },
      { argv: ['--feed-phase', 'activate_v1', '--v1', V1, '--v2', V2], flag: '--sessions' },
      {
        argv: ['--feed-phase', 'switch', '--v1', V1, '--v2', V2, '--sessions', sessions],
        flag: '--feed-phase',
      },
      {
        argv: ['--feed-phase', 'activate_v1', '--v1', V1, '--v2', V1, '--sessions', sessions],
        flag: '--v2',
      },
      { argv: ['--clear-models', '--names', 'Feed'], flag: '--names' },
      { argv: ['--feed-proof'], flag: '--feed-proof' },
      { argv: ['--activate', `feed_engage@${V1}`], flag: '--activate' },
      { argv: ['--nope'], flag: '--nope' },
      { argv: ['--export', '--impressions', '5'], flag: '--impressions' },
    ];
    for (const entry of cases) {
      expect(usageMessage(entry.argv)).toContain(entry.flag);
    }
  });

  it('the probe folder stays outside the repository', () => {
    expect(isOutsideRoot('/work/repo', '/tmp/x/probes')).toBe(true);
    expect(isOutsideRoot('/work/repo', '/work/repo/probes')).toBe(false);
    expect(isOutsideRoot('/work/repo', '/work/repo/scripts/p')).toBe(false);
    const inside = join(repoRoot(), 'probes');
    expect(
      usageMessage(['--feed-phase', 'baseline', '--v1', V1, '--v2', V2, '--sessions', './probes']),
    ).toContain('--sessions');
    expect(
      usageMessage(['--feed-phase', 'baseline', '--v1', V1, '--v2', V2, '--sessions', inside]),
    ).toContain('--sessions');
  });
});

describe('the generator', () => {
  it('rows are a function of their index', () => {
    const first = Array.from({ length: 3000 }, (_, i) => feedScaleRow(i, NOW));
    const again = Array.from({ length: 3000 }, (_, i) => feedScaleRow(i, NOW));
    const reverse: ReturnType<typeof feedScaleRow>[] = [];
    for (let i = 2999; i >= 0; i -= 1) {
      reverse[i] = feedScaleRow(i, NOW);
    }
    expect(again).toEqual(first);
    expect(reverse).toEqual(first);
  });

  it('weekly users are ordinals 1 to 1,000', () => {
    const weekly = new Set<number>();
    for (let s = 0; s < 7000; s += 1) {
      const ordinal = snapshotUserOrdinal(s);
      expect(ordinal).toBeGreaterThanOrEqual(1);
      expect(ordinal).toBeLessThanOrEqual(1050);
      if (s % 21 === 20) {
        expect(ordinal).toBeGreaterThanOrEqual(1001);
      } else {
        expect(ordinal).toBeLessThanOrEqual(1000);
        if (s <= 6666) {
          weekly.add(ordinal);
        }
      }
    }
    expect(weekly.size).toBe(1000);
    expect(Math.min(...weekly)).toBe(1);
    expect(Math.max(...weekly)).toBe(1000);
  });

  it('weekly rows lie in the last six days, older rows before eight days', async () => {
    await eachZone(() => {
      for (let s = 0; s < 2100; s += 1) {
        const snapshot = proofSnapshot(s, NOW);
        const at = snapshot.createdAt.getTime();
        if (snapshot.userOrdinal <= 1000) {
          expect(at).toBeGreaterThanOrEqual(NOW.getTime() - 6 * DAY);
          expect(at).toBeLessThanOrEqual(NOW.getTime() - HOUR);
        } else {
          expect(at).toBeGreaterThanOrEqual(NOW.getTime() - 27 * DAY);
          expect(at).toBeLessThanOrEqual(NOW.getTime() - 8 * DAY);
        }
      }
    });
  });

  it('the gate counts at both sides of 200,000', () => {
    expect(expectedGateCounts(199999, NOW)).toEqual({ impressions: 199999, weeklyUsers: 1000 });
    expect(expectedGateCounts(210000, NOW)).toEqual({ impressions: 210000, weeklyUsers: 1000 });
    const weekly = new Set<number>();
    for (let i = 0; i < 199999; i += 30) {
      const row = feedScaleRow(i, NOW);
      if (row.snapshot.createdAt.getTime() >= NOW.getTime() - 6 * DAY) {
        weekly.add(row.snapshot.userOrdinal);
      }
    }
    expect(weekly.size).toBe(1000);
  });

  it('features are numbers from the feed feature list', () => {
    const names = new Set<string>(FEED_FEATURE_NAMES);
    for (let i = 0; i < 5000; i += 1) {
      const row = feedScaleRow(i, NOW);
      const f = row.features;
      for (const [key, value] of Object.entries(f)) {
        expect(names.has(key)).toBe(true);
        expect(Number.isFinite(value)).toBe(true);
      }
      const codes: [string, number][] = [
        ['card_type', FEATURE_CODES.card_type.length],
        ['office_level', FEATURE_CODES.office_level.length],
        ['item_issue', FEATURE_CODES.item_issue.length],
        ['platform', FEATURE_CODES.platform.length],
        ['reason', 7],
      ];
      for (const [key, below] of codes) {
        const value = f[key];
        if (value !== undefined) {
          expect(Number.isInteger(value)).toBe(true);
          expect(value).toBeGreaterThanOrEqual(0);
          expect(value).toBeLessThan(below);
        }
      }
      if (row.cardType === 'post') {
        expect(f.age_hours).toBeDefined();
        expect(f.office_level).toBeUndefined();
      } else {
        expect(f.age_hours).toBeUndefined();
        expect(f.office_level).toBeDefined();
      }
      const deadline = row.cardType === 'deadline';
      expect(f.term_u !== undefined).toBe(deadline);
      expect(f.days_to_deadline !== undefined).toBe(deadline);
      expect(f.explore === 1).toBe(row.explore);
      if (row.explore) {
        expect(f.reason).toBe(6);
      }
      // Keys are in feature-list order.
      const order = Object.keys(f).map((key) => FEED_FEATURE_NAMES.indexOf(key as never));
      expect(order).toEqual([...order].sort((a, b) => a - b));
    }
  });

  it('every label takes both values', () => {
    const counts = { open: 0, follow: 0, hide: 0 };
    const total = 10000;
    for (let i = 0; i < total; i += 1) {
      const { labels } = feedScaleRow(i, NOW);
      counts.open += labels.open === null ? 0 : 1;
      counts.follow += labels.follow === null ? 0 : 1;
      counts.hide += labels.hide === null ? 0 : 1;
    }
    for (const count of Object.values(counts)) {
      expect(count).toBeGreaterThan(0);
      expect(count).toBeLessThan(total);
    }
    expect(counts.open / total).toBeGreaterThanOrEqual(0.15);
    expect(counts.open / total).toBeLessThanOrEqual(0.4);
    expect(counts.follow / total).toBeGreaterThanOrEqual(0.02);
    expect(counts.follow / total).toBeLessThanOrEqual(0.12);
    expect(counts.hide / total).toBeGreaterThanOrEqual(0.02);
    expect(counts.hide / total).toBeLessThanOrEqual(0.09);
  });

  it('label events follow their impression within seven days and before now', () => {
    for (let i = 0; i < 10000; i += 1) {
      const row = feedScaleRow(i, NOW);
      for (const at of [row.labels.open, row.labels.follow, row.labels.hide]) {
        if (at === null) continue;
        expect(at.getTime()).toBeGreaterThan(row.impressionAt.getTime());
        expect(at.getTime()).toBeLessThan(row.snapshot.createdAt.getTime() + 7 * DAY);
        expect(at.getTime()).toBeLessThan(NOW.getTime());
      }
    }
  });

  it('item keys follow the item-key pattern and are unique per snapshot', () => {
    const seen = new Map<string, Set<string>>();
    for (let i = 0; i < 3000; i += 1) {
      const row = feedScaleRow(i, NOW);
      expect(row.itemKey).toMatch(ITEM_KEY_PATTERN);
      const keys = seen.get(row.snapshot.snapshotId) ?? new Set<string>();
      expect(keys.has(row.itemKey)).toBe(false);
      keys.add(row.itemKey);
      seen.set(row.snapshot.snapshotId, keys);
    }
  });

  it('ids are version 7 uuids', () => {
    for (let i = 0; i < 1000; i += 1) {
      const row = feedScaleRow(i, NOW);
      const itemUuid = row.itemKey.slice(row.itemKey.indexOf(':') + 1);
      for (const id of [row.snapshot.snapshotId, row.snapshot.sessionId, itemUuid]) {
        expect(id).toMatch(UUID7);
      }
      expect(uuidTime(row.snapshot.snapshotId)).toBe(row.snapshot.createdAt.getTime());
    }
  });

  it('months touched', async () => {
    await eachZone(() => {
      expect(
        monthsTouched(new Date('2027-02-14T00:00:00Z'), new Date('2027-03-16T00:00:00Z')),
      ).toEqual(['202702', '202703']);
      expect(
        monthsTouched(new Date('2026-12-20T00:00:00Z'), new Date('2027-01-05T00:00:00Z')),
      ).toEqual(['202612', '202701']);
      expect(
        monthsTouched(new Date('2027-03-01T00:00:00Z'), new Date('2027-03-01T00:00:00Z')),
      ).toEqual(['202703']);
    });
  });

  it('handles are visibly fake', () => {
    expect(proofHandle(1)).toBe('test_mlproof_0001');
    expect(proofHandle(1050)).toBe('test_mlproof_1050');
    expect(proofHandle(1)).toMatch(/^[a-z0-9_.]{3,20}$/);
    expect(proofHandle(1050)).toMatch(/^[a-z0-9_.]{3,20}$/);
  });

  it('mulberry32 is seededRandom', () => {
    for (const seed of [0, 1, 20261115, 4294967295]) {
      const ours = mulberry32(seed);
      const theirs = seededRandom(seed);
      for (let draw = 0; draw < 1000; draw += 1) {
        expect(ours()).toBe(theirs());
      }
    }
  });

  it('proof users are a function of now', () => {
    const rows = proofUserRows(NOW);
    expect(proofUserRows(NOW)).toEqual(rows);
    expect(rows).toHaveLength(1050);
    expect(rows.map((row) => row.ordinal)).toEqual(Array.from({ length: 1050 }, (_, i) => i + 1));
    expect(rows[0]).toMatchObject({
      handle: 'test_mlproof_0001',
      name: 'Test ML Proof 0001',
      email: 'test_mlproof_0001@example.test',
    });
    expect(rows[1049]).toMatchObject({
      handle: 'test_mlproof_1050',
      name: 'Test ML Proof 1050',
      email: 'test_mlproof_1050@example.test',
    });
    for (const row of rows) {
      expect(row.createdAt.toISOString()).toBe('2027-02-04T12:00:00.000Z');
      expect(row.id).toMatch(UUID7);
      expect(uuidTime(row.id)).toBe(row.createdAt.getTime());
    }
    expect(new Set(rows.map((row) => row.id)).size).toBe(1050);
  });

  it("the second part's clock", () => {
    const [first] = proofUserRows(NOW);
    expect(first).toBeDefined();
    expect(proofNow(first?.createdAt ?? new Date(0)).getTime()).toBe(NOW.getTime());
  });
});

describe('the script file', () => {
  const text = readFileSync(SCRIPT, 'utf8');

  it('the script loads no testing entry', () => {
    expect(text).not.toMatch(/@citizenrun\/(shared|db)\/testing/);
    expect(text).not.toMatch(/from ['"]vitest['"]/);
  });

  it('the script makes no admin call', () => {
    expect(text).not.toMatch(/\/v1\/admin/);
    expect(text).not.toMatch(/ADMIN_EMAIL|ADMIN_ADDRESS|activateBody|findVersionId/);
  });
});

function candidate(id: string, overrides: Partial<ProbeCandidate> = {}): ProbeCandidate {
  return {
    id,
    handle: 'probe',
    personalize: true,
    hasLocation: true,
    status: 'active',
    ...overrides,
  };
}

const NOT_HOLDOUT = '01960000-0000-7000-8000-000000000001';
const HOLDOUT = '01960000-0000-7000-8000-000000000008';
const OFF = '01960000-0000-7000-8000-000000000003';

describe('probes and phases', () => {
  it('probe users', () => {
    expect(isHoldout(NOT_HOLDOUT)).toBe(false);
    expect(isHoldout(HOLDOUT)).toBe(true);
    expect(isHoldout(OFF)).toBe(false);
    const seed = [
      candidate(NOT_HOLDOUT),
      candidate(HOLDOUT),
      candidate(OFF, { personalize: false }),
    ];
    const probes = chooseProbes(seed, []);
    expect(probes.model.id).toBe(NOT_HOLDOUT);
    expect(probes.holdout.id).toBe(HOLDOUT);
    expect(probes.holdoutSource).toBe('seed');
    expect(probes.personalizeOff.id).toBe(OFF);
  });

  it('a holdout probe from the proof users', () => {
    const seed = [candidate(NOT_HOLDOUT), candidate(OFF, { personalize: false })];
    const probes = chooseProbes(seed, [candidate(HOLDOUT)]);
    expect(probes.holdout.id).toBe(HOLDOUT);
    expect(probes.holdoutSource).toBe('proof');
  });

  it('no probe for a role', () => {
    expect(() => chooseProbes([candidate(NOT_HOLDOUT), candidate(HOLDOUT)], [])).toThrow(
      ProofDataUsageError,
    );
  });

  it('phases and their versions', () => {
    expect(FEED_PHASES).toEqual([
      'baseline',
      'activate_v1',
      'activate_v2',
      'rollback',
      'deactivate',
    ]);
    expect(FEED_PHASES.map((phase) => expectedActive(phase, V1, V2))).toEqual([
      null,
      V1,
      V2,
      V1,
      null,
    ]);
  });

  it('the change time of a phase', () => {
    const at = (time: string): Date => new Date(`2027-03-16T${time}.000Z`);
    const rows = [
      { status: 'active', activatedAt: at('10:00:00'), retiredAt: null },
      { status: 'active', activatedAt: at('10:00:02'), retiredAt: null },
      { status: 'active', activatedAt: at('10:00:04'), retiredAt: null },
      { status: 'retired', activatedAt: at('09:00:00'), retiredAt: at('10:00:03') },
      { status: 'retired', activatedAt: at('09:00:01'), retiredAt: at('10:00:05') },
    ];
    for (const phase of ['activate_v1', 'activate_v2', 'rollback'] as const) {
      expect(changeTime(phase, rows)).toEqual(at('10:00:04'));
    }
    expect(changeTime('deactivate', rows)).toEqual(at('10:00:05'));
    expect(changeTime('baseline', rows)).toBeNull();
  });

  it('ranker version and arm', () => {
    expect(rankerVersionString(V1)).toBe(`${V1}+${V1}+${V1}`);
    const model = { arm: 'model' as const, modelVersion: rankerVersionString(V1) };
    expect(armMatches(model, { arm: 'model', modelVersion: rankerVersionString(V1) })).toBe(true);
    expect(armMatches(model, { arm: 'rules', modelVersion: rankerVersionString(V1) })).toBe(false);
    expect(armMatches(model, { arm: 'model', modelVersion: rankerVersionString(V2) })).toBe(false);
    expect(
      armMatches({ arm: 'rules', modelVersion: null }, { arm: 'rules', modelVersion: V1 }),
    ).toBe(false);
  });
});

describe('parity and lines', () => {
  const modelJson = readFileSync(join(FIXTURES, 'fixture_binary.model.json'), 'utf8');
  const parityJson = readFileSync(join(FIXTURES, 'fixture_binary.parity.json'), 'utf8');
  const file = JSON.parse(modelJson) as {
    feature_names: string[];
    categories: Record<string, string[]>;
  };
  const expected = {
    featureNames: file.feature_names,
    categories: file.categories,
    format: 'gbdt-v1' as const,
  };

  it('parity report on the committed fixture', () => {
    const report = parityReport(modelJson, '{}', parityJson, expected);
    expect(report.validate).toBeNull();
    expect(report.rows).toBe(200);
    expect(report.maxRawDiff).toBeLessThanOrEqual(1e-9);
    expect(report.maxPredictionDiff).toBeLessThanOrEqual(1e-9);
    expect(report.trees).toBe(50);
    expect(report.maxLeaves).toBeLessThanOrEqual(15);
    expect(report.minLeaves).toBeGreaterThanOrEqual(1);
    expect(report.bytes).toBe(Buffer.byteLength(modelJson, 'utf8'));
  });

  it('parity report sees a difference', () => {
    const parity = JSON.parse(parityJson) as { rows: { raw: number }[] };
    const row = parity.rows[0];
    if (row === undefined) throw new Error('the fixture has no parity row');
    row.raw += 1e-8;
    const report = parityReport(modelJson, '{}', JSON.stringify(parity), expected);
    expect(report.validate).toBe('parity_failed');
    expect(report.maxRawDiff).toBeGreaterThanOrEqual(9e-9);
  });

  it('lines carry no private value', () => {
    expect(proofLine('gate', { impressions: 210000, passes: 1 })).toBe(
      'ml-proof.gate impressions=210000 passes=1',
    );
    expect(() => proofLine('probe', { who: 'seed_user_01@example.test' })).toThrow(RangeError);
    expect(() => proofLine('probe', { id: '019b76da-a800-7abc-8e91-ee2b462e1571' })).toThrow(
      RangeError,
    );
    expect(() => proofLine('probe', { text: 'two words' })).toThrow(RangeError);
    expect(() =>
      proofLine('export', { export_id: '019b76da-a800-7abc-8e91-ee2b462e1571' }),
    ).not.toThrow();
  });
});

// ---------------------------------------------------------------------------------------------
// The votes-to-win proof.

const SEEDED_STACK = {
  DATA_BUCKET: 'e2e-data',
  DATA_ENDPOINT: 'http://localhost:8333',
  DATA_REGION: 'us-east-1',
  DATA_ACCESS_KEY_ID: 'osdev',
  DATA_SECRET_ACCESS_KEY: 'osdev-secret-key',
  S3_FORCE_PATH_STYLE: 'true',
};
const STANDIN_URL = 'postgresql://citizenrun:citizenrun@localhost:5432/citizenrun_standin';
const VOTES_VERSION = '20270301-abcdef0';
const TODAY = '2027-03-16';

function fixtureId(n: number): string {
  return `01960000-0000-7000-8000-${String(n).padStart(12, '0')}`;
}

function daysFrom(date: string, days: number): string {
  return new Date(Date.parse(`${date}T00:00:00.000Z`) + days * DAY).toISOString().slice(0, 10);
}

function fixtureElection(
  n: number,
  electionDate: string,
  filingDeadline: string | null,
  turnoutClass: ScoringElection['turnoutClass'] = 'midterm_general',
): ScoringElection {
  return {
    id: fixtureId(1000 + n),
    electionDate,
    kind: 'general',
    party: null,
    filingOpens: null,
    filingDeadline,
    filingDeadlineTime: null,
    turnoutClass,
  };
}

/** A fixture office: a public electorate of 12,000 adults on exact geometry, a table estimate and one general election 200 days on. */
function fixtureOffice(n: number, overrides: Partial<ProofOffice> = {}): ProofOffice {
  return {
    id: fixtureId(n),
    slug: `fixture-office-${String(n)}`,
    officeTypeId: 'city-council',
    state: 'ZZ',
    electorate: null,
    electorateKind: 'public',
    population18: 12_000,
    geometryQuality: 'exact',
    decidedIn: 'general',
    votesToWin: 1_000,
    votesEstimated: true,
    elections: [fixtureElection(n, daysFrom(TODAY, 200), daysFrom(TODAY, 120))],
    zone: 'America/New_York',
    ...overrides,
  };
}

function leafModel(slot: VotesModelSlot, leaf: number): unknown {
  const alpha = VOTES_MODEL_ALPHAS[slot];
  return {
    format: 'gbdt-v1',
    name: VOTES_MODEL_NAMES[slot],
    version: VOTES_VERSION,
    lightgbm_version: '4.7.0',
    objective: alpha === null ? 'regression' : 'quantile',
    sigmoid: null,
    quantile_alpha: alpha,
    num_tree_per_iteration: 1,
    average_output: false,
    feature_names: [...VOTES_MODEL_FEATURES],
    categories: {
      office_type: [...VOTES_MODEL_CODES.office_type],
      state: [...VOTES_MODEL_CODES.state],
      turnout_class: [...VOTES_MODEL_CODES.turnout_class],
    },
    trees: [{ leaf_value: leaf }],
  };
}

function counterIds(): () => string {
  let n = 0;
  return () => {
    n += 1;
    return fixtureId(5000 + n);
  };
}

describe('the votes-to-win proof', () => {
  it('parses the votes modes', () => {
    expect(parseProofDataArgs(['--votes', '--state', 's.json'])).toEqual({
      mode: 'votes',
      statePath: 's.json',
      baseUrl: DEFAULT_BASE_URL,
    });
    expect(parseProofDataArgs(['--votes-check', '--phase', 'model', '--state', 's.json'])).toEqual({
      mode: 'votes-check',
      phase: 'model',
      statePath: 's.json',
      baseUrl: DEFAULT_BASE_URL,
    });
    expect(parseProofDataArgs(['--votes-check', '--phase', 'table', '--state', 's.json'])).toEqual({
      mode: 'votes-check',
      phase: 'table',
      statePath: 's.json',
      baseUrl: DEFAULT_BASE_URL,
    });
    expect(parseProofDataArgs(['--score-timing', '--version', VOTES_VERSION])).toEqual({
      mode: 'score-timing',
      version: VOTES_VERSION,
      baseUrl: DEFAULT_BASE_URL,
    });
    expect(
      parseProofDataArgs([
        '--parity',
        '--versions',
        VOTES_VERSION,
        '--names',
        'votes_share,votes_share_q10,votes_share_q90',
      ]),
    ).toEqual({
      mode: 'parity',
      versions: [VOTES_VERSION],
      names: ['votes_share', 'votes_share_q10', 'votes_share_q90'],
      baseUrl: DEFAULT_BASE_URL,
    });
    expect(parseProofDataArgs(['--parity', '--versions', VOTES_VERSION])).toMatchObject({
      names: FEED_RANKER_MODELS,
    });
    expect(
      parseProofDataArgs(['--parity', '--versions', VOTES_VERSION, '--names', 'votes_share']),
    ).toMatchObject({ names: ['votes_share'] });

    const refused: { argv: string[]; flag: string }[] = [
      { argv: ['--votes'], flag: '--state' },
      { argv: ['--votes-check', '--state', 's.json'], flag: '--phase' },
      { argv: ['--votes-check', '--phase', 'model'], flag: '--state' },
      { argv: ['--votes-check', '--phase', 'both', '--state', 's.json'], flag: '--phase' },
      { argv: ['--score-timing', '--version', '2027-03-01'], flag: '--version' },
      { argv: ['--score-timing'], flag: '--version' },
      {
        argv: ['--parity', '--versions', VOTES_VERSION, '--names', 'feed_engage,votes_share'],
        flag: '--names',
      },
      {
        argv: ['--parity', '--versions', VOTES_VERSION, '--names', 'votes_point'],
        flag: '--names',
      },
      {
        argv: ['--parity', '--versions', VOTES_VERSION, '--names', 'votes_share,votes_share'],
        flag: '--names',
      },
      { argv: ['--votes-gate'], flag: '--votes-gate' },
      {
        argv: ['--votes', '--state', 's.json', '--session-file', '/tmp/s'],
        flag: '--session-file',
      },
      { argv: ['--votes', '--state', 's.json', '--version', VOTES_VERSION], flag: '--version' },
    ];
    for (const entry of refused) {
      expect(usageMessage(entry.argv)).toContain(entry.flag);
    }
  });

  it('the stand-in guard', () => {
    expect(() => {
      assertStandInTarget(
        proofEnv({ ...SEEDED_STACK, DATABASE_URL: STANDIN_URL }, DEFAULT_BASE_URL),
      );
    }).not.toThrow();
    const refused: Record<string, string>[] = [
      {
        ...SEEDED_STACK,
        DATABASE_URL: 'postgresql://citizenrun:citizenrun@localhost:5432/citizenrun_e2e',
      },
      {
        ...SEEDED_STACK,
        DATABASE_URL: 'postgresql://citizenrun:citizenrun@db.example.test:5432/citizenrun_standin',
      },
      { ...SEEDED_STACK, DATABASE_URL: STANDIN_URL, DATA_BUCKET: 'data' },
    ];
    for (const env of refused) {
      expect(() => {
        assertStandInTarget(proofEnv(env, DEFAULT_BASE_URL));
      }).toThrow(ProofGuardError);
    }
    expect(() => {
      assertLocalProofTarget(
        proofEnv({ ...SEEDED_STACK, DATABASE_URL: STANDIN_URL }, DEFAULT_BASE_URL),
      );
    }).toThrow(ProofGuardError);
  });

  it('two bases', () => {
    const zero = fixtureOffice(1, { electorate: 0, population18: 9_000 });
    expect(trainerBase(zero)).toBe(9_000);
    expect(scoringBase(zero)).toBe(0);
    const members = fixtureOffice(2, { electorate: null, electorateKind: 'members' });
    expect(trainerBase(members)).toBeNull();
    expect(scoringBase(members)).toBeNull();
    const approximate = fixtureOffice(3, {
      geometryQuality: 'county_approx',
      population18: 40_000,
    });
    expect(trainerBase(approximate)).toBeNull();
    expect(scoringBase(approximate)).toBeNull();
    const exact = fixtureOffice(4);
    expect(trainerBase(exact)).toBe(12_000);
    expect(scoringBase(exact)).toBe(12_000);
  });

  it('proof shares stay in range and fall with the electorate', () => {
    const mean = (base: number): number => {
      const rnd = seededRandom(VOTES_PROOF_SEED);
      let sum = 0;
      for (let draw = 0; draw < 1000; draw += 1) {
        const share = proofShare(base, draw, 1.0, rnd);
        expect(share).toBeGreaterThanOrEqual(0.02);
        expect(share).toBeLessThanOrEqual(0.9);
        sum += share;
      }
      return sum / 1000;
    };
    expect(mean(1_000)).toBeGreaterThan(mean(1_000_000));
    for (const base of [10, 1_000, 1e12]) {
      const full = seededRandom(VOTES_PROOF_SEED);
      const scaled = seededRandom(VOTES_PROOF_SEED);
      for (let draw = 0; draw < 50; draw += 1) {
        expect(proofShare(base, draw, 0.8, scaled)).toBeCloseTo(
          0.8 * proofShare(base, draw, 1.0, full),
          12,
        );
      }
    }
    // The clamp comes before the factor: 0.94 clamps at 0.9 and 0.002 at 0.02, then 0.8 scales them.
    expect(proofShare(0.001, 2, 0.8, () => 1)).toBeCloseTo(0.8 * 0.9, 12);
    expect(proofShare(1e12, 0, 0.8, () => 0)).toBeCloseTo(0.8 * 0.02, 12);
  });

  it('plans three general results per office', () => {
    const offices = [fixtureOffice(1), fixtureOffice(2, { electorate: 400 })];
    const rows = planVotesResults(offices, seededRandom(VOTES_PROOF_SEED), counterIds());
    expect(rows).toHaveLength(6);
    expect(rows.map((r) => [r.officeId, r.electionDate, r.turnoutClass])).toEqual(
      offices.flatMap((o) => VOTES_PROOF_ELECTIONS.map((e) => [o.id, e.date, e.turnoutClass])),
    );
    let contested = 0;
    for (const row of rows) {
      const base = row.officeId === offices[0]?.id ? 12_000 : 400;
      expect(row.sourceKey).toBe(`proof:votes:${row.officeId}:${row.electionDate}`);
      expect(row).toMatchObject({ kind: 'general', party: null, certified: true });
      expect(row.totalVotes).toBeGreaterThanOrEqual(1);
      expect(row.totalVotes).toBeLessThanOrEqual(base);
      if (row.contested) {
        contested += 1;
        expect(row.winnerVotes).toBe(Math.ceil(row.totalVotes * 0.55));
        expect(row.marginVotes).toBe(2 * row.winnerVotes - row.totalVotes);
      } else {
        expect(row.winnerVotes).toBe(row.totalVotes);
        expect(row.marginVotes).toBeNull();
      }
    }
    expect(contested).toBeGreaterThan(0);
    expect(planVotesResults(offices, seededRandom(VOTES_PROOF_SEED), counterIds())).toEqual(rows);
    // The script's own source gives the same plan as the testing entry's.
    expect(planVotesResults(offices, mulberry32(VOTES_PROOF_SEED), counterIds())).toEqual(rows);
    expect(() =>
      planVotesResults(
        [fixtureOffice(3, { electorateKind: 'members' })],
        seededRandom(1),
        counterIds(),
      ),
    ).toThrow(RangeError);
  });

  it("synthetic lines outnumber the sample's", () => {
    expect(votesOfficeCount(10, 2000)).toEqual({ count: 50 });
    expect(votesOfficeCount(500, 2000)).toEqual({ count: 500 });
    expect(votesOfficeCount(500, 400)).toEqual({ error: 'too_few_offices', needed: 500 });
    expect(votesOfficeCount(0, 49)).toEqual({ error: 'too_few_offices', needed: 50 });
    expect(votesOfficeCount(0, 50)).toEqual({ count: 50 });
  });

  it('targets are general-decided estimates away from any deadline', () => {
    const offices = [
      fixtureOffice(6),
      fixtureOffice(1, { decidedIn: 'primary' }),
      fixtureOffice(2, { votesEstimated: false }),
      fixtureOffice(3, {
        elections: [fixtureElection(3, daysFrom(TODAY, 200), daysFrom(TODAY, 2))],
      }),
      fixtureOffice(4, { electorate: 0, population18: 9_000 }),
      fixtureOffice(5),
    ];
    expect(pickVotesTargets(offices, TODAY)).toEqual([fixtureId(5), fixtureId(6)]);
    // An election day near today is as unsafe as a deadline; a past-only office has no target.
    const near = fixtureOffice(7, { elections: [fixtureElection(7, daysFrom(TODAY, -3), null)] });
    const past = fixtureOffice(8, { elections: [fixtureElection(8, daysFrom(TODAY, -40), null)] });
    expect(pickVotesTargets([near, past], TODAY)).toEqual([]);

    const twelve = Array.from({ length: 12 }, (_, i) => fixtureOffice(100 - i));
    expect(pickVotesTargets(twelve, TODAY)).toEqual(
      Array.from({ length: 10 }, (_, i) => fixtureId(89 + i)),
    );
  });

  it("expected votes rebuild the job's inputs", () => {
    const now = new Date(`${TODAY}T15:00:00.000Z`);
    const models = compileVotesModels({
      point: leafModel('point', 0.23),
      q10: leafModel('q10', 0.11),
      q90: leafModel('q90', 0.41),
    });
    const office = fixtureOffice(1, {
      elections: [fixtureElection(1, daysFrom(TODAY, 200), null, 'standalone_local')],
    });
    expect(expectedTargetVotes(models, office, now)).toEqual({
      votesToWin: 1518,
      votesLow: 726,
      votesHigh: 2706,
      votesEstimated: true,
    });
    const pastOnly = fixtureOffice(2, {
      elections: [fixtureElection(2, daysFrom(TODAY, -30), null, 'standalone_local')],
    });
    expect(expectedTargetVotes(models, pastOnly, now)).toBeNull();
    expect(expectedTargetVotes(models, fixtureOffice(3, { electorate: 0 }), now)).toBeNull();
  });
});

// ---------------------------------------------------------------------------------------------
// The Ease calibration proof.

const EV = '20270401-abcdef0';
const ML_OUT = join(repoRoot(), 'ml', 'out');

function counterId(): () => string {
  let n = 0;
  return () => {
    n += 1;
    return `00000000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`;
  };
}

function fixtureOffices(count: number): EaseProofOffice[] {
  return Array.from({ length: count }, (_, i) => ({
    id: `0196ffff-0000-7000-8000-${(i + 1).toString(16).padStart(12, '0')}`,
    slug: `fixture-office-${String(i + 1)}`,
  }));
}

function plan(count: number, rnd = mulberry32(EASE_PROOF_SEED)): EaseProofPlan {
  return planEaseProof(fixtureOffices(count), rnd, counterId());
}

/** A sign-fixed calibration's weights, as the calibration tests use them. */
const CAL: EaseWeights = {
  ...LAUNCH_EASE_WEIGHTS,
  version: 'calibrated-20281212-abc1234',
  intercept: 0.9,
  weights: {
    votes_to_win: -1.3,
    uncontested: 0.6,
    open_seat: 0,
    margin: 0.4,
    incumbent_cash: -0.2,
    cash_advantage: -0.25,
    ballot_cost: -0.35,
    deadline_pressure: -0.5,
  },
};

const RANGES: Readonly<Record<string, (v: number) => boolean>> = {
  votes_to_win: (v) => Number.isInteger(v) && v >= 100 && v <= 100_000,
  uncontested: (v) => [0, 0.5, 1].includes(v),
  open_seat: (v) => v === 0 || v === 1,
  margin_pct: (v) => v >= 0 && v <= 60 && Math.abs(v * 10 - Math.round(v * 10)) < 1e-9,
  incumbent_cash: (v) => Number.isInteger(v) && v >= 1000 && v <= 1_000_000_000,
  ballot_cost: (v) => v >= 0 && v <= 1,
  deadline_pressure: (v) => [0, 0.5, 1].includes(v),
};
const WEIGHT_OF: Readonly<Record<string, keyof EaseWeights['weights']>> = {
  votes_to_win: 'votes_to_win',
  uncontested: 'uncontested',
  open_seat: 'open_seat',
  margin_pct: 'margin',
  incumbent_cash: 'incumbent_cash',
  ballot_cost: 'ballot_cost',
  deadline_pressure: 'deadline_pressure',
};

describe('the Ease calibration proof', () => {
  it('parses the Ease modes', () => {
    const out = join(ML_OUT, 'ease-calibration', EV);
    const weights = join(tmpdir(), 'ml-proof-data-test', 'ease-weights.json');
    expect(parseProofDataArgs(['--ease', '--state', 's.json'])).toEqual({
      mode: 'ease',
      statePath: resolve('s.json'),
      baseUrl: DEFAULT_BASE_URL,
    });
    expect(parseProofDataArgs(['--ease-files', '--version', EV, '--out', out])).toEqual({
      mode: 'ease-files',
      version: EV,
      outDir: out,
      baseUrl: DEFAULT_BASE_URL,
    });
    expect(parseProofDataArgs(['--ease-compare', '--weights', weights])).toEqual({
      mode: 'ease-compare',
      weightsPath: weights,
      baseUrl: DEFAULT_BASE_URL,
    });
    expect(parseProofDataArgs(['--ease-check', '--phase', 'active', '--state', 's.json'])).toEqual({
      mode: 'ease-check',
      phase: 'active',
      statePath: resolve('s.json'),
      baseUrl: DEFAULT_BASE_URL,
    });
    expect(
      parseProofDataArgs(['--parity', '--versions', EV, '--names', 'ease_calibration']),
    ).toMatchObject({ mode: 'parity', versions: [EV], names: ['ease_calibration'] });
    expect(parseProofDataArgs(['--clear-models', '--names', 'ease_calibration'])).toMatchObject({
      mode: 'clear-models',
      names: ['ease_calibration'],
    });
    const cases: { argv: string[]; flag: string }[] = [
      { argv: ['--ease'], flag: '--state' },
      { argv: ['--ease-check', '--phase', 'both', '--state', 's.json'], flag: '--phase' },
      { argv: ['--ease-files', '--version', '2027-04-01', '--out', out], flag: '--version' },
      {
        argv: ['--ease-files', '--version', EV, '--out', join(repoRoot(), 'packages')],
        flag: '--out must be under ml/out',
      },
      { argv: ['--ease-files', '--version', EV, '--out', ML_OUT], flag: '--out' },
      { argv: ['--ease-compare'], flag: '--weights' },
      {
        argv: ['--parity', '--versions', EV, '--names', 'ease_calibration,votes_share'],
        flag: '--names',
      },
      { argv: ['--ease-gate', '--state', 's.json'], flag: '--ease-gate' },
      { argv: ['--ease', '--state', 's.json', '--session-file', '/tmp/s'], flag: '--session-file' },
    ];
    for (const entry of cases) {
      expect(usageMessage(entry.argv)).toContain(entry.flag);
    }
  });

  it('Ease proof inputs are stored rows', () => {
    const rows = easeProofInputs(mulberry32(EASE_PROOF_SEED));
    expect(rows.map((row) => row.key)).toEqual([...EASE_INPUT_KEYS]);
    expect(() => EaseInputsSchema.parse(rows)).not.toThrow();
    const rnd = mulberry32(EASE_PROOF_SEED);
    const seen = new Map<string, { known: number; unknown: number }>();
    for (let i = 0; i < 1000; i += 1) {
      const drawn = easeProofInputs(rnd);
      expect(() => EaseInputsSchema.parse(drawn)).not.toThrow();
      const x = easeFeatureValues(drawn, EASE_WEIGHTS);
      for (const row of drawn) {
        const weight = WEIGHT_OF[row.key];
        if (weight === undefined) {
          expect(row.known, row.key).toBe(false);
        }
        if (!row.known) {
          expect(row.value).toBeNull();
          expect(row.contribution).toBe(0);
        } else {
          if (weight === undefined) throw new Error(`${row.key} has no weight`);
          expect(row.value).not.toBeNull();
          expect(RANGES[row.key]?.(row.value ?? Number.NaN), row.key).toBe(true);
          expect(row.contribution).toBe(EASE_WEIGHTS.weights[weight] * x[weight] + 0);
        }
        expect(row.source_url).toBeNull();
        expect(row.checked_at).toBeNull();
        expect(row).not.toHaveProperty('note');
        const count = seen.get(row.key) ?? { known: 0, unknown: 0 };
        count[row.known ? 'known' : 'unknown'] += 1;
        seen.set(row.key, count);
      }
    }
    for (const key of Object.keys(WEIGHT_OF)) {
      expect(seen.get(key)?.known, key).toBeGreaterThan(0);
      expect(seen.get(key)?.unknown, key).toBeGreaterThan(0);
    }
    expect(seen.get('lean')?.known).toBe(0);
  });

  it('plans three decided elections per office', () => {
    const two = plan(2);
    expect(two.people.filter((p) => p.role === 'holder')).toHaveLength(2);
    expect(two.elections).toHaveLength(6);
    const offices = fixtureOffices(2);
    const windows: Record<string, [string, string]> = {
      '2020-11-03': ['2020-08-25', '2020-07-26'],
      '2022-11-08': ['2022-08-30', '2022-07-31'],
      '2024-11-05': ['2024-08-27', '2024-07-28'],
    };
    two.elections.forEach((e, i) => {
      const office = offices[Math.floor(i / 3)];
      const planned = EASE_PROOF_ELECTIONS[i % 3];
      if (office === undefined || planned === undefined) throw new Error('bad index');
      expect(e.officeId).toBe(office.id);
      expect(e.date).toBe(planned.date);
      expect(e.turnoutClass).toBe(planned.turnoutClass);
      expect(e.sourceKey).toBe(`proof:ease:${office.id}:${planned.date}`);
      expect([e.filingDeadline, e.filingOpens]).toEqual(windows[planned.date]);
      expect(e.ease).toBe(recomputeEase(e.inputs, EASE_WEIGHTS).ease);
      expect(e.totalVotes).toBe(2 * (e.votesToWin ?? 1000));
      expect(e.winnerVotes).toBe(Math.floor((e.totalVotes * 3) / 5));
      expect(e.marginVotes).toBe(e.winnerVotes - (e.totalVotes - e.winnerVotes));
    });
    expect(plan(2)).toEqual(two);
    expect(plan(2, seededRandom(EASE_PROOF_SEED))).toEqual(two);
    expect(plan(60, seededRandom(EASE_PROOF_SEED))).toEqual(plan(60));
  });

  it('newcomer labels follow the holder rule', () => {
    const p = plan(20);
    const people = new Map(p.people.map((person) => [person.id, person]));
    const wins = new Map<string, number>();
    for (const e of p.elections) {
      const winner = people.get(e.winnerPersonId);
      if (winner === undefined) throw new Error('no winner');
      wins.set(winner.id, (wins.get(winner.id) ?? 0) + 1);
      expect(winner.officeId).toBe(e.officeId);
      if (e.newcomer) {
        expect(winner.role).toBe('newcomer');
      } else {
        expect(winner.role).toBe('holder');
        expect(EASE_PROOF_HOLDER_SINCE <= e.filingDeadline).toBe(true);
        expect(EASE_PROOF_HOLDER_UNTIL >= e.filingDeadline).toBe(true);
      }
    }
    const holders = p.people.filter((person) => person.role === 'holder');
    const newcomers = p.people.filter((person) => person.role === 'newcomer');
    expect(holders.map((h) => h.ordinal)).toEqual(Array.from({ length: 20 }, (_, i) => i + 1));
    expect(newcomers.map((n) => n.ordinal)).toEqual(
      Array.from({ length: newcomers.length }, (_, i) => i + 1),
    );
    expect(newcomers.length).toBeGreaterThan(0);
    for (const n of newcomers) {
      expect(wins.get(n.id)).toBe(1);
    }
  });

  it('the generator gives open seats a negative effect', () => {
    const p = plan(1000);
    const rate = (open: number): number => {
      const chosen = p.elections.filter((e) =>
        e.inputs.some((row) => row.key === 'open_seat' && row.known && row.value === open),
      );
      return chosen.filter((e) => e.newcomer).length / chosen.length;
    };
    expect(rate(1)).toBeLessThan(rate(0));
  });

  it('ease office count', () => {
    expect(easeOfficeCount(60)).toEqual({ count: 60 });
    expect(easeOfficeCount(500)).toEqual({ count: 60 });
    expect(easeOfficeCount(59)).toEqual({ error: 'too_few_offices', needed: 60 });
  });

  it('calendar days', () => {
    expect(addDays('2024-03-01', -1)).toBe('2024-02-29');
    expect(addDays('2020-11-03', -70)).toBe('2020-08-25');
    expect(easeStableWindow('2027-03-01')).toEqual({ from: '2027-02-28', to: '2027-04-02' });
    expect(easeStableWindow('2028-02-28')).toEqual({ from: '2028-02-27', to: '2028-03-31' });
  });

  it('hand-worked fixtures under both weight files', () => {
    const lines = easeFixtureComparison(LAUNCH_EASE_WEIGHTS, CAL);
    const expected = [
      ['E3', -0.16909681234384455, 46, -0.34111834698136106, 42],
      ['E4', 2.4347805529783737, 92, 1.5713883807926234, 83],
      ['E6', -2.6230792572765065, 7, -3.2795482131449623, 4],
    ] as const;
    expect(lines.map((l) => l.name)).toEqual(['E3', 'E4', 'E6']);
    expected.forEach(([name, bz, be, az, ae], i) => {
      const line = lines[i];
      if (line === undefined) throw new Error(name);
      expect(Math.abs(line.beforeZ - bz), name).toBeLessThan(1e-9);
      expect(line.beforeEase, name).toBe(be);
      expect(Math.abs(line.afterZ - az), name).toBeLessThan(1e-9);
      expect(line.afterEase, name).toBe(ae);
    });
  });

  it('linear parity report', () => {
    const signs = {
      votes_to_win: -1,
      uncontested: 1,
      open_seat: 1,
      margin: 1,
      incumbent_cash: -1,
      cash_advantage: -1,
      ballot_cost: -1,
      deadline_pressure: -1,
    } as const;
    const model: LinearModelFile = {
      format: 'linear-v1',
      name: 'ease_calibration',
      version: EV,
      link: 'logit',
      intercept: 0.9,
      features: Object.entries(CAL.weights).map(([name, coef]) => ({
        name,
        coef,
        mean: 0,
        scale: 1,
        sign: signs[name as keyof typeof signs],
      })),
      metrics: {},
    };
    const rnd = seededRandom(7);
    const rows = Array.from({ length: 200 }, () => {
      const features: Record<string, number> = {};
      for (const name of Object.keys(CAL.weights)) {
        features[name] = rnd() * 2 - 1;
      }
      return {
        features,
        raw: linearRaw(model, features),
        prediction: linearPredict(model, features),
      };
    });
    const parity = { format: 'parity-v1', model: { name: model.name, version: EV }, rows };
    const expected = {
      featureNames: Object.keys(CAL.weights),
      categories: {},
      format: 'linear-v1' as const,
    };
    const modelJson = JSON.stringify(model);
    const report = linearParityReport(modelJson, '{}', JSON.stringify(parity), expected);
    expect(report.validate).toBeNull();
    expect(report.rows).toBe(200);
    expect(report.maxRawDiff).toBe(0);
    expect(report.maxPredictionDiff).toBe(0);
    expect(report.features).toBe(8);
    expect(report.bytes).toBe(Buffer.byteLength(modelJson, 'utf8'));
    const first = rows[0];
    if (first === undefined) throw new Error('no row');
    first.raw += 1e-8;
    const moved = linearParityReport(modelJson, '{}', JSON.stringify(parity), expected);
    expect(moved.validate).toBe('parity_failed');
    expect(moved.maxRawDiff).toBeGreaterThanOrEqual(1e-8 * 0.99);
    const empty = linearParityReport('{}', '{}', JSON.stringify(parity), expected);
    expect(empty).toMatchObject({
      rows: 0,
      maxRawDiff: 0,
      maxPredictionDiff: 0,
      features: 0,
      bytes: 0,
    });
    expect(empty.validate).not.toBeNull();
  });
});

// ---------------------------------------------------------------------------------------------
// The filing matcher proof.

const FEATURE_KEYS = [
  'name_sim',
  'same_office',
  'same_place',
  'alias_hit',
  'party_match',
  'last_sim',
  'first_sim',
  'nickname_hit',
  'suffix_conflict',
];

function range(count: number): number[] {
  return Array.from({ length: count }, (_, i) => i);
}

function named(first: string, last: string, suffix: ProofNameParts['suffix'] = null) {
  return { first, middle: null, last, suffix };
}

const FLAGS = { sameOffice: true, aliasHit: false, partyMatch: null };

/** The L2 logistic fit of ML-train-matcher (C = 1) over all the rows, by gradient descent. */
function fittedMatcher(rows: readonly ReturnType<typeof proofDecisionRow>[]): LinearModelFile {
  const n = rows.length;
  const columns = MATCHER_FEATURES.map((name) => {
    const raw = rows.map((r) => {
      const value = r.features?.[name] ?? null;
      return value === null ? null : Number(value);
    });
    const known = raw.filter((v) => v !== null);
    const fill = known.reduce((sum, v) => sum + v, 0) / known.length;
    const filled = raw.map((v) => v ?? fill);
    const deviation = Math.sqrt(filled.reduce((sum, v) => sum + (v - fill) ** 2, 0) / n);
    const scale = deviation === 0 ? 1 : deviation;
    return { name, mean: fill, scale, x: filled.map((v) => (v - fill) / scale), coef: 0 };
  });
  let intercept = 0;
  for (let step = 0; step < 3000; step += 1) {
    const errors = rows.map((r, i) => {
      const z = columns.reduce((sum, c) => sum + c.coef * (c.x[i] ?? 0), intercept);
      return 1 / (1 + Math.exp(-z)) - (r.resolution === 'matched' ? 1 : 0);
    });
    intercept -= errors.reduce((sum, e) => sum + e, 0) / n;
    for (const c of columns) {
      c.coef -= (errors.reduce((sum, e, i) => sum + e * (c.x[i] ?? 0), 0) + c.coef) / n;
    }
  }
  return {
    format: 'linear-v1',
    name: MATCHER_MODEL_NAME,
    version: V1,
    link: 'logit',
    intercept,
    features: columns.map(({ name, coef, mean, scale }) => ({ name, coef, mean, scale, sign: 0 })),
    metrics: {},
  };
}

describe('the filing matcher proof', () => {
  it('parses the matcher modes', () => {
    expect(parseProofDataArgs(['--matcher', '--part', 'one'])).toEqual({
      mode: 'matcher',
      decisions: 520,
      part: 'one',
      baseUrl: DEFAULT_BASE_URL,
    });
    expect(parseProofDataArgs(['--matcher', '--part', 'two', '--decisions', '499'])).toEqual({
      mode: 'matcher',
      decisions: 499,
      part: 'two',
      baseUrl: DEFAULT_BASE_URL,
    });
    for (const phase of ['model', 'rules']) {
      expect(
        parseProofDataArgs(['--matcher-replay', '--phase', phase, '--state', 's.json']),
      ).toEqual({
        mode: 'matcher-replay',
        phase,
        statePath: resolve('s.json'),
        baseUrl: DEFAULT_BASE_URL,
      });
    }
    expect(
      parseProofDataArgs(['--parity', '--versions', EV, '--names', 'filing_matcher']),
    ).toMatchObject({ mode: 'parity', versions: [EV], names: ['filing_matcher'] });
  });

  it('refuses bad matcher arguments', () => {
    const cases: { argv: string[]; flag: string }[] = [
      { argv: ['--matcher', '--part', 'one', '--decisions', '0'], flag: '--decisions' },
      { argv: ['--matcher', '--part', 'one', '--decisions', '5001'], flag: '--decisions' },
      { argv: ['--matcher', '--part', 'one', '--decisions', '2.5'], flag: '--decisions' },
      { argv: ['--matcher-replay', '--phase', 'model'], flag: '--state' },
      { argv: ['--matcher-replay', '--phase', 'both', '--state', 's.json'], flag: '--phase' },
      {
        argv: ['--parity', '--versions', EV, '--names', 'filing_matcher,feed_engage'],
        flag: '--names',
      },
      { argv: ['--matcher'], flag: '--part' },
      { argv: ['--matcher', '--part', 'three'], flag: '--part' },
      {
        argv: ['--matcher', '--part', 'one', '--session-file', '/tmp/s'],
        flag: '--session-file is not a flag',
      },
    ];
    for (const entry of cases) {
      expect(usageMessage(entry.argv)).toContain(entry.flag);
    }
  });

  it('decision rows are a function of their index', () => {
    const decided = range(600).map(proofDecisionRow);
    expect(range(600).map(proofDecisionRow)).toEqual(decided);
    expect(range(600).reverse().map(proofDecisionRow).reverse()).toEqual(decided);
    const rejected = range(80).map(proofRejectedRow);
    expect(range(80).map(proofRejectedRow)).toEqual(rejected);
    expect(range(80).reverse().map(proofRejectedRow).reverse()).toEqual(rejected);
  });

  it('patterns follow their weights', () => {
    expect(MATCHER_PATTERNS.reduce((sum, p) => sum + p.weight, 0)).toBeCloseTo(1, 12);
    const counts = new Map<string, number>();
    for (const i of range(5000)) {
      const { pattern } = proofDecisionRow(i);
      counts.set(pattern, (counts.get(pattern) ?? 0) + 1);
    }
    for (const { pattern, weight } of MATCHER_PATTERNS) {
      expect(Math.abs((counts.get(pattern) ?? 0) / 5000 - weight), pattern).toBeLessThan(0.02);
    }
    expect(new Set(range(520).map((i) => proofDecisionRow(i).pattern)).size).toBe(12);
  });

  it('both labels and every flag occur', () => {
    const rows = range(520).map(proofDecisionRow);
    expect(rows.filter((r) => r.resolution === 'matched').length).toBeGreaterThanOrEqual(150);
    expect(rows.filter((r) => r.resolution === 'created').length).toBeGreaterThanOrEqual(150);
    const values = (key: 'same_office' | 'alias_hit' | 'party_match') =>
      new Set(rows.map((r) => r.features?.[key]));
    expect(values('same_office')).toEqual(new Set([true, false]));
    expect(values('alias_hit').has(true)).toBe(true);
    expect(values('party_match')).toEqual(new Set([null, true, false]));
  });

  it('a matcher fitted on the decisions meets the replay floor', () => {
    const model = fittedMatcher(range(MATCHER_PROOF.defaultDecisions).map(proofDecisionRow));
    expect(matcherFloorOf(model)).toEqual({ matched: 6, needed: 6 });
    // It is no yes to everything: a similar name of the same office still goes to review.
    const similar = proofCandidate(named('Anne', 'Lee'), named('Ann', 'Lee'), FLAGS);
    expect(similar.sameOffice).toBe(true);
    expect(decideFilingMatch([similar], model).decision).toBe('queue');
  });

  it('features are the nine stored values', () => {
    for (const i of range(520)) {
      const { features } = proofDecisionRow(i);
      if (features === null) throw new Error('a decided row has no features');
      expect(Object.keys(features)).toEqual(FEATURE_KEYS);
      for (const key of ['name_sim', 'last_sim', 'first_sim'] as const) {
        const value = features[key];
        expect(value).toBeGreaterThanOrEqual(0);
        expect(value).toBeLessThanOrEqual(1);
        expect(Number(value.toFixed(4))).toBe(value);
      }
      for (const key of [
        'same_office',
        'same_place',
        'alias_hit',
        'nickname_hit',
        'suffix_conflict',
      ] as const) {
        expect(typeof features[key]).toBe('boolean');
      }
      expect([null, true, false]).toContain(features.party_match);
    }
    for (const r of range(80)) {
      expect(proofRejectedRow(r)).toMatchObject({ features: null, resolution: 'rejected' });
    }
  });

  it('candidates follow the measured pairs', () => {
    const john = named('John', 'Smith');
    expect(proofCandidate(john, john, FLAGS).nameSim).toBe(1);
    expect(proofCandidate(named('John', 'Smith', 'iii'), john, FLAGS).suffixConflict).toBe(true);
    const bill = proofCandidate(named('Bill', 'Johnson'), named('William', 'Johnson'), FLAGS);
    expect(bill.nicknameHit).toBe(true);
    expect(bill.nameSim).toBeCloseTo(0.45, 2);
    const joan = proofCandidate(named('Joan', 'Smith'), john, FLAGS);
    expect(joan.nameSim).toBeCloseTo(0.5714, 4);
    expect(joan.sameFirstInitial).toBe(true);
  });

  it('raw rows are allow-listed', () => {
    const rows = [...range(520).map(proofDecisionRow), ...range(80).map(proofRejectedRow)];
    for (const { raw } of rows) {
      expect(AllowedFilingRowSchema.parse(raw)).toEqual(raw);
      for (const [key, value] of Object.entries(raw)) {
        expect(value ?? '').not.toContain('@');
        if (key !== 'election_date' && key !== 'source_url') {
          expect(value ?? '').not.toMatch(/[0-9]/);
        }
      }
    }
  });

  it('filing keys are proof keys', () => {
    const decided = range(520).map((i) => proofDecisionRow(i).filingKey);
    const rejected = range(80).map((r) => proofRejectedRow(r).filingKey);
    expect(decided).toEqual(range(520).map((i) => `proof:matcher:${String(i).padStart(4, '0')}`));
    expect(rejected).toEqual(
      range(80).map((r) => `proof:matcher-rejected:${String(r).padStart(2, '0')}`),
    );
    expect(new Set([...decided, ...rejected]).size).toBe(600);
  });

  it('the gate expectation', () => {
    expect(expectedMatcherGate(MATCHER_PROOF.firstReading)).toEqual({ decisions: 499, passes: 0 });
    expect(expectedMatcherGate(500).passes).toBe(1);
    expect(expectedMatcherGate(MATCHER_PROOF.defaultDecisions)).toEqual({
      decisions: 520,
      passes: 1,
    });
  });

  it('the replay table is the fixture table', () => {
    expect(REPLAY_PAIRS.map((p) => p.row)).toEqual(range(24).map((i) => i + 1));
    const rowsWhere = (test: (p: (typeof REPLAY_PAIRS)[number]) => boolean) =>
      REPLAY_PAIRS.filter(test).map((p) => p.row);
    expect(rowsWhere((p) => p.expected === 'match')).toEqual([1, 2, 3, 5, 9, 16]);
    expect(rowsWhere((p) => p.expected === 'new')).toEqual([12, 15, 21, 24]);
    expect(rowsWhere((p) => p.setup === 'other_office')).toEqual([15, 20]);
    expect(rowsWhere((p) => p.setup === 'split')).toEqual([21]);
    expect(rowsWhere((p) => p.setup === 'empty')).toEqual([24]);
    expect(rowsWhere((p) => p.people.length === 2)).toEqual([22]);
    expect(rowsWhere((p) => p.people.length === 0)).toEqual([24]);
  });

  it('outcomes compare', () => {
    const queued = (score: number, reasons: string[]): ReplayOutcome => ({
      decision: 'queue',
      personId: null,
      confidence: null,
      suggested: [{ personId: 'p', score, reasons }],
    });
    const base = queued(0.7, ['a', 'b']);
    expect(compareOutcome(base, queued(0.7, ['a', 'b']), 1e-12)).toBeNull();
    const fresh: ReplayOutcome = {
      decision: 'new',
      personId: null,
      confidence: null,
      suggested: [],
    };
    expect(compareOutcome(base, fresh, 1e-12)).toBe('decision');
    expect(compareOutcome(base, queued(0.7 + 2e-12, ['a', 'b']), 1e-12)).toBe('score');
    expect(compareOutcome(base, queued(0.7 + 5e-13, ['a', 'b']), 1e-12)).toBeNull();
    expect(compareOutcome(base, queued(0.7, ['b', 'a']), 1e-12)).toBe('reasons');
    expect(compareOutcome(base, { ...base, suggested: [] }, 1e-12)).toBe('suggested.length');
    const match = (personId: string, confidence: number | null): ReplayOutcome => ({
      decision: 'match',
      personId,
      confidence,
      suggested: [],
    });
    expect(compareOutcome(match('p', 0.95), match('q', 0.95), 1e-12)).toBe('personId');
    expect(compareOutcome(match('p', 0.95), match('p', null), 1e-12)).toBe('confidence');
  });

  it('the replay world is one plan', () => {
    const date = '2027-06-01';
    const plan = planReplayWorld('model', date);
    expect(planReplayWorld('model', date)).toEqual(plan);
    expect(plan.map((w) => w.row)).toEqual(range(24).map((i) => i + 1));

    const keys: string[] = [];
    const slugs: string[] = [];
    for (const w of [...plan, ...planReplayWorld('rules', date)]) {
      const offices = w.officeB === null ? [w.officeA] : [w.officeA, w.officeB];
      const tables = [
        ['jurisdictions', [w.jurisdiction]],
        ['districts', [w.district]],
        ['offices', offices],
        ['elections', [w.election]],
        ['people', w.people],
        ['officeholders', w.holders],
      ] as const;
      for (const [table, rows] of tables) {
        for (const row of rows) {
          expect(row.id).toBe(civicId(table, row.sourceKey));
          keys.push(row.sourceKey);
        }
      }
      slugs.push(...offices.map((o) => o.slug), ...w.people.map((p) => p.slug));
    }
    expect(new Set(keys).size).toBe(keys.length);
    expect(new Set(slugs).size).toBe(slugs.length);
    for (const slug of slugs) {
      expect(slug).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/);
      expect(slug.length).toBeLessThanOrEqual(120);
    }

    for (const w of plan) {
      expect(w.election.electionDate).toBe(date);
      expect(w.officeB !== null).toBe(w.row === 15 || w.row === 20);
      if (w.officeB !== null) {
        expect(w.holders.map((h) => h.officeId)).toEqual([w.officeB.id]);
      } else {
        expect(w.holders.every((h) => h.officeId === w.officeA.id)).toBe(true);
      }
      if (w.row === 21) {
        const [from, to] = w.people;
        expect(w.people.map((p) => p.name)).toEqual(['John Smith', 'John Smith']);
        expect(w.holders).toMatchObject([{ personId: from?.id, seatLabel: null }]);
        expect(w.split).toEqual({
          fromPersonId: from?.id,
          toPersonId: to?.id,
          moved: {
            candidacy_ids: [],
            officeholder_ids: [],
            aliases: ['John Smith'],
            follower_ids: [],
            tag_post_ids: [],
            claim_id: null,
          },
        });
      } else {
        expect(w.split).toBeNull();
        expect(w.holders.map((h) => h.seatLabel)).toEqual(
          w.row === 22 ? ['1', '2'] : w.row === 24 ? [] : [null],
        );
        expect(w.holders.map((h) => h.personId)).toEqual(w.people.map((p) => p.id));
      }
    }
    expect(plan[23]?.people).toEqual([]);
    expect(plan[22]?.people[0]?.suffix).toBe('jr');
  });

  it('lines carry no names', () => {
    expect(
      proofLine('matcher_pair', {
        phase: 'model',
        row: 4,
        decision: 'queue',
        reasons: 'name_similar_in_jurisdiction+conflict_on_exact_match',
      }),
    ).toBe(
      'ml-proof.matcher_pair phase=model row=4 decision=queue reasons=name_similar_in_jurisdiction+conflict_on_exact_match',
    );
    expect(() => proofLine('matcher_pair', { person: 'John Smith' })).toThrow(RangeError);
  });
});

/** A pool of fixture ids: 6 powers with 10 holders each at relevance 1 to 3, and 300 other offices. */
function searchPool(prefix: string): SearchProofPool {
  const levelCycle: readonly OfficeLevel[] = ['local', 'county', 'state', 'federal', 'special'];
  const powers = Array.from({ length: 6 }, (_, i) => `${prefix}-power-${String(i)}`);
  const holders = new Map<string, readonly string[]>();
  const relevance = new Map<string, number>();
  const held: string[] = [];
  for (const power of powers) {
    const ids = Array.from({ length: 10 }, (_, i) => `${power}-holder-${String(i)}`);
    holders.set(power, ids);
    ids.forEach((id, i) => relevance.set(`${id}|${power}`, 1 + (i % 3)));
    held.push(...ids);
  }
  const others = Array.from(
    { length: 300 },
    (_, i) => `${prefix}-other-${String(i).padStart(3, '0')}`,
  );
  const levels = new Map(
    [...held, ...others].map((id, i) => [id, levelCycle[i % 5] ?? 'local'] as const),
  );
  return { powers, holders, relevance, levels, others };
}

describe('the search re-rank proof', () => {
  const now = new Date('2027-03-06T12:00:00.000Z');
  const pool = searchPool('fixture');
  const version = '20270306-abcdef0';
  const statePath = join(tmpdir(), 'ml-proof-search', 'state.json');
  const sessionsDir = join(tmpdir(), 'ml-proof-search', 'sessions');
  const count = 1500;
  const rows: SearchProofRow[] = Array.from({ length: count }, (_, i) =>
    searchProofRow(i, pool, now),
  );
  /** The largest relevance the shown office has over the row's logged powers. */
  const relevanceOf = (row: SearchProofRow, id: string): number =>
    Math.max(...row.powerScores.map((s) => pool.relevance.get(`${id}|${s.power_id}`) ?? 0));

  it('parses the search modes', () => {
    expect(parseProofDataArgs(['--search'])).toEqual({
      mode: 'search',
      baseUrl: DEFAULT_BASE_URL,
    });
    for (const phase of ['baseline', 'active', 'deactivated']) {
      expect(
        parseProofDataArgs([
          '--search-proof',
          '--phase',
          phase,
          '--version',
          version,
          '--state',
          statePath,
          '--sessions',
          sessionsDir,
        ]),
      ).toEqual({
        mode: 'search-proof',
        phase,
        version,
        statePath,
        sessionsDir,
        baseUrl: DEFAULT_BASE_URL,
      });
    }
    expect(
      parseProofDataArgs(['--parity', '--versions', version, '--names', 'search_rerank']),
    ).toEqual({
      mode: 'parity',
      versions: [version],
      names: ['search_rerank'],
      baseUrl: DEFAULT_BASE_URL,
    });
  });

  it('refuses bad search arguments', () => {
    const proof = (options: Record<string, string>): string[] => [
      '--search-proof',
      ...Object.entries({
        '--phase': 'baseline',
        '--version': version,
        '--state': statePath,
        '--sessions': sessionsDir,
        ...options,
      }).flatMap(([flag, value]) => (value === '' ? [] : [flag, value])),
    ];
    const cases: { argv: string[]; message: string }[] = [
      { argv: proof({ '--version': '' }), message: '--version is required' },
      { argv: proof({ '--phase': '' }), message: '--phase is required' },
      { argv: proof({ '--state': '' }), message: '--state is required' },
      { argv: proof({ '--sessions': '' }), message: '--sessions is required' },
      { argv: proof({ '--phase': 'both' }), message: '--phase must be' },
      { argv: proof({ '--version': '2027-03-06' }), message: '--version must be' },
      { argv: proof({ '--state': join(repoRoot(), 's') }), message: '--state must be' },
      { argv: proof({ '--sessions': join(repoRoot(), 'p') }), message: '--sessions must be' },
      {
        argv: ['--parity', '--versions', version, '--names', 'search_rerank,feed_engage'],
        message: '--names must be',
      },
      { argv: ['--search', '--version', version], message: '--version is not an option' },
      { argv: ['--search-gate'], message: '--search-gate is not a flag' },
      { argv: ['--search', '--session-file', '/tmp/s'], message: '--session-file is not a flag' },
    ];
    for (const entry of cases) {
      expect(usageMessage(entry.argv)).toContain(entry.message);
    }
  });

  it('the proof queries', () => {
    expect([searchProofQuery(0), searchProofQuery(1), searchProofQuery(59)]).toEqual([
      'who proof search topic 01',
      'proof search topic 02',
      'proof search topic 60',
    ]);
    for (let q = 0; q < 60; q += 1) {
      expect(normalizeQuery(searchProofQuery(q))).toBe(searchProofQuery(q));
      expect(looksLikeAddress(searchProofQuery(q))).toBe(false);
    }
  });

  it('rows are a function of their index', () => {
    const reversed = Array.from({ length: count }, (_, i) =>
      searchProofRow(count - 1 - i, pool, now),
    ).reverse();
    expect(reversed).toEqual(rows);
  });

  it('every query is seen 25 times', () => {
    const seen = new Map<string, number>();
    for (const row of rows) {
      seen.set(row.query, (seen.get(row.query) ?? 0) + 1);
    }
    expect(seen.size).toBe(60);
    expect([...new Set(seen.values())]).toEqual([25]);
    expect(
      rows.every(
        (row) =>
          row.resultOfficeIds.length >= 12 &&
          row.resultOfficeIds.length <= 20 &&
          new Set(row.resultOfficeIds).size === row.resultOfficeIds.length &&
          (row.clickedOfficeId === null || row.resultOfficeIds.includes(row.clickedOfficeId)),
      ),
    ).toBe(true);
    for (const row of rows) {
      const scores = row.powerScores.map((s) => s.score);
      expect(scores.length === 1 || scores.length === 2).toBe(true);
      expect(scores).toEqual([...scores].sort((a, b) => b - a));
      expect(scores.map((score) => Number(score.toFixed(4)))).toEqual(scores);
    }
    expect(new Set(rows.map((row) => row.powerScores.length))).toEqual(new Set([1, 2]));
  });

  it('enough clicks', () => {
    const clicked = rows.filter((row) => row.clickedOfficeId !== null).length;
    expect(searchProofCounts(pool, now)).toEqual({ rows: count, clicked });
    expect(clicked).toBeGreaterThanOrEqual(1200);
    expect(searchProofCounts(searchPool('second'), now)).toEqual({ rows: count, clicked });
  });

  it('clicks follow relevance', () => {
    let shown = 0;
    let shownDeciding = 0;
    let clicks = 0;
    let clicksDeciding = 0;
    let reciprocal = 0;
    for (const row of rows) {
      if (row.clickedOfficeId === null) {
        continue;
      }
      clicks += 1;
      clicksDeciding += relevanceOf(row, row.clickedOfficeId) === 3 ? 1 : 0;
      reciprocal += 1 / (row.resultOfficeIds.indexOf(row.clickedOfficeId) + 1);
      shown += row.resultOfficeIds.length;
      shownDeciding += row.resultOfficeIds.filter((id) => relevanceOf(row, id) === 3).length;
    }
    expect(clicksDeciding / clicks).toBeGreaterThan((2 * shownDeciding) / shown);
    expect(reciprocal / clicks).toBeLessThan(0.35);
  });

  it('rows stay inside retention', () => {
    for (const row of rows) {
      const age = now.getTime() - row.createdAt.getTime();
      expect(age >= DAY && age <= 61 * DAY).toBe(true);
    }
  });

  it('a pool that is too small', () => {
    expect(checkSearchPool({ ...pool, powers: pool.powers.slice(0, 2) })).toBe('too_few_powers');
    expect(checkSearchPool({ ...pool, others: pool.others.slice(0, 39) })).toBe('too_few_offices');
    expect(checkSearchPool(pool)).toBe('ok');
  });

  it('expected items', () => {
    type Item = ProofSearchItem & { powerId: string | null };
    const office = (id: string, via: 'power' | 'name'): Item => ({
      kind: 'office',
      id,
      via,
      powerId: via === 'power' ? `power-of-${id}` : null,
    });
    const o1 = office('o1', 'power');
    const o2 = office('o2', 'power');
    const o3 = office('o3', 'power');
    const o4 = office('o4', 'name');
    const o5 = office('o5', 'name');
    const person: Item = { kind: 'person', id: 'P1', via: null, powerId: null };
    const user: Item = { kind: 'user', id: 'U1', via: null, powerId: null };
    const scores = new Map([
      ['o1', 0.1],
      ['o2', 0.9],
      ['o3', 0.5],
      ['o4', 0.2],
      ['o5', 0.8],
    ]);
    const input = [o1, o2, o3, person, o4, o5, user];
    expect(expectedItems(input, scores, new Set(['o3']))).toEqual([
      o3,
      o2,
      o1,
      person,
      o5,
      o4,
      user,
    ]);
    expect(input).toEqual([o1, o2, o3, person, o4, o5, user]);
    expect(expectedItems([o4, o5, person, o1, o2], scores, new Set())).toEqual([
      o5,
      o4,
      person,
      o2,
      o1,
    ]);
  });

  it("the proof questions are the fixture's", () => {
    const text = readFileSync(
      join(repoRoot(), 'apps/api/src/services/search/__fixtures__/questions.fixtures.ts'),
      'utf8',
    );
    const places = SEARCH_PROOF_QUESTIONS.map((question) => text.indexOf(question));
    expect(places).toHaveLength(47);
    expect(places.every((place, i) => place > (places[i - 1] ?? 0))).toBe(true);
  });

  it('the state file is read back whole or not at all', () => {
    const state = {
      format: 'search-proof-state-v1',
      utcDate: '2027-03-06',
      version,
      probes: [
        {
          question: 'a fixture question',
          holdout: true,
          items: [{ kind: 'office', id: 'o1', via: 'power' }],
          row: {
            powerScores: [{ power_id: 'fixture-power', score: 0.5 }],
            resultOfficeIds: ['o1'],
            resultCount: 1,
          },
        },
      ],
    };
    expect(parseSearchProofState(JSON.stringify(state))).toEqual(state);
    expect(parseSearchProofState(JSON.stringify({ ...state, probes: [] }))).toBeNull();
    expect(parseSearchProofState(JSON.stringify({ ...state, format: 'other' }))).toBeNull();
    expect(parseSearchProofState('not json')).toBeNull();
  });

  it('search lines carry no private value', () => {
    expect(proofLine('search_phase', { name: 'active', probes: 10, reranked: 8 })).toBe(
      'ml-proof.search_phase name=active probes=10 reranked=8',
    );
    expect(() => proofLine('search_phase', { name: 'who sets my electric rates' })).toThrow(
      RangeError,
    );
  });
});
