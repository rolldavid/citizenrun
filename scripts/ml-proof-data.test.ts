import { readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  FEATURE_CODES,
  FEED_FEATURE_NAMES,
  FEED_RANKER_MODELS,
  ITEM_KEY_PATTERN,
  VOTES_MODEL_ALPHAS,
  VOTES_MODEL_CODES,
  VOTES_MODEL_FEATURES,
  VOTES_MODEL_NAMES,
  compileVotesModels,
  isHoldout,
} from '@citizenrun/shared';
import type { ScoringElection, VotesModelSlot } from '@citizenrun/shared';
import { eachZone, seededRandom } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import { repoRoot } from './lib/repo-root.ts';
import {
  DEFAULT_BASE_URL,
  FEED_PHASES,
  ProofDataUsageError,
  ProofGuardError,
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
  chooseProbes,
  expectedActive,
  expectedGateCounts,
  feedScaleRow,
  isOutsideRoot,
  monthsTouched,
  mulberry32,
  parityReport,
  parseProofDataArgs,
  proofEnv,
  proofHandle,
  proofLine,
  proofNow,
  proofSnapshot,
  proofUserRows,
  rankerVersionString,
  snapshotUserOrdinal,
} from './ml-proof-data.ts';
import type { ProbeCandidate, ProofOffice } from './ml-proof-data.ts';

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
