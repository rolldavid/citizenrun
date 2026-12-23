import { mkdirSync, mkdtempSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  CloseGuardError,
  CloseStop,
  CloseUsageError,
  JOURNEY_EVAL,
  MODEL_GROUPS,
  MODEL_NAMES,
  assertE2eTarget,
  assertStandInTarget,
  canonicalJson,
  checkProbeAccount,
  chooseSources,
  closeLine,
  e2eTarget,
  emptyState,
  feedExpectation,
  journeyMetrics,
  judgeSearchProbes,
  metricsHash,
  modelKeys,
  parseCloseArgs,
  rankerVersionString,
  readState,
  readyVersions,
  sameJson,
  setProbeHandle,
  standInTarget,
  writeState,
} from './ml-close-check.ts';
import type { ProbeResult, ReadyVersion } from './ml-close-check.ts';

const ROOT = process.cwd();
const VERSION_A = '20270316-aaaaaaa';
const VERSION_B = '20270317-bbbbbbb';
const HASH = /^[0-9a-f]{64}$/;

let tmp: string;
beforeEach(() => {
  tmp = mkdtempSync(join(tmpdir(), 'close-check-'));
});
afterEach(() => {
  rmSync(tmp, { recursive: true, force: true });
});

/** The error `body` throws. */
function thrownBy(body: () => unknown): Error {
  try {
    body();
  } catch (error) {
    if (error instanceof Error) {
      return error;
    }
  }
  throw new Error('nothing was thrown');
}

function filesOf(folder: string, names: readonly string[]): string[] {
  return names.map((name) => `models/${folder}/${name}.json`);
}

function trained(names: readonly string[], version: string, fixture = false) {
  return names.map((name): ReadyVersion & { fixture: boolean } => ({ name, version, fixture }));
}

const FEED = ['feed_engage', 'feed_deep', 'feed_hide'];
const OTHERS = MODEL_NAMES.filter((name) => !FEED.includes(name));

/** `withOffices` probes that found offices, `unlogged` of them without a search id, then the rest without either. */
function probes(withOffices: number, unlogged = 0, without = 0): ProbeResult[] {
  return Array.from({ length: withOffices + without }, (_, index) => ({
    probe: `probe ${String(index)}`,
    officeHits: index < withOffices ? 3 : 0,
    searchId: index < withOffices && index >= unlogged ? `token-${String(index)}` : null,
  }));
}

describe('arguments', () => {
  it('parses the modes and phases', () => {
    const parse = (...argv: string[]) => parseCloseArgs(argv, ROOT);
    const standin = (...argv: string[]) => parse('standin', ...argv, '--state', tmp);
    const state = resolve(tmp);
    expect(parse('sources')).toEqual({ mode: 'sources' });
    expect(standin('--phase', 'prepare', '--account', 'load_41@example.test')).toEqual({
      mode: 'standin',
      phase: 'prepare',
      account: 'load_41@example.test',
      state,
    });
    expect(standin('--phase', 'feed', '--step', 'rollback')).toEqual({
      mode: 'standin',
      phase: 'feed',
      step: 'rollback',
      state,
    });
    expect(standin('--phase', 'search', '--step', 'model')).toEqual({
      mode: 'standin',
      phase: 'search',
      step: 'model',
      state,
    });
    expect(standin('--phase', 'ease', '--step', 'after')).toEqual({
      mode: 'standin',
      phase: 'ease',
      step: 'after',
      state,
    });
    expect(standin('--phase', 'window', '--group', 'matcher', '--step', 'open')).toEqual({
      mode: 'standin',
      phase: 'window',
      group: 'matcher',
      step: 'open',
      state,
    });
    expect(standin('--phase', 'teardown', '--out', '.review-evidence/x.json')).toEqual({
      mode: 'standin',
      phase: 'teardown',
      state,
      out: resolve('.review-evidence/x.json'),
    });
    expect(standin('--phase', 'teardown')).toMatchObject({ out: null });
    expect(parse('e2e-models', '--version', '20270316-a1b2c3d')).toEqual({
      mode: 'e2e-models',
      version: '20270316-a1b2c3d',
      remove: false,
    });
    expect(parse('e2e-models', '--version', '20270316-a1b2c3d', '--remove')).toEqual({
      mode: 'e2e-models',
      version: '20270316-a1b2c3d',
      remove: true,
    });
  });

  it.each<{ argv: string[]; names: string; hides?: string; noState?: boolean }>([
    { argv: [], names: 'mode', noState: true },
    { argv: ['--nope'], names: 'mode', hides: '--nope', noState: true },
    { argv: ['standin', '--phase', 'prepare'], names: '--account' },
    {
      argv: ['standin', '--phase', 'prepare', '--account', 'perf_01@example.test'],
      names: '--account',
      hides: 'perf_01',
    },
    {
      argv: ['standin', '--phase', 'prepare', '--account', 'load_47@example.test'],
      names: '--account',
      hides: 'load_47',
    },
    {
      argv: ['standin', '--phase', 'feed', '--step', 'activate_c'],
      names: '--step',
      hides: 'activate_c',
    },
    { argv: ['standin', '--phase', 'feed'], names: '--step' },
    { argv: ['standin', '--phase', 'window', '--step', 'open'], names: '--group' },
    { argv: ['standin', '--step', 'model'], names: '--phase' },
    {
      argv: ['standin', '--phase', 'feed', '--step', 'rollback', '--account', 'load_41'],
      names: '--account',
      hides: 'load_41',
    },
    {
      argv: ['standin', '--phase', 'teardown', '--state', './state'],
      names: '--state',
      hides: './state',
      noState: true,
    },
    {
      argv: ['standin', '--phase', 'prepare', '--account', 'load_41@example.test'],
      names: '--state',
      hides: 'load_41',
      noState: true,
    },
    {
      argv: ['standin', '--phase', 'teardown', '--out', './close.json'],
      names: '--out',
      hides: 'close.json',
    },
    {
      argv: ['e2e-models', '--version', '2027-03-16'],
      names: '--version',
      hides: '2027-03-16',
      noState: true,
    },
    { argv: ['e2e-models'], names: '--version', noState: true },
    { argv: ['sources', '--remove'], names: '--remove', noState: true },
    { argv: ['sources', '--token=secret'], names: '--token', hides: 'secret', noState: true },
  ])('refuses bad arguments: $argv', ({ argv, names, hides, noState }) => {
    const full = noState === true ? argv : [...argv, '--state', tmp];
    const error = thrownBy(() => parseCloseArgs(full, ROOT));
    expect(error).toBeInstanceOf(CloseUsageError);
    expect(error.message).toContain(names);
    if (hides !== undefined) {
      expect(error.message).not.toContain(hides);
    }
  });
});

describe('targets', () => {
  it('the stand-in only', () => {
    const target = standInTarget({});
    expect(() => {
      assertStandInTarget(target);
    }).not.toThrow();
    const at = (host: string, path: string): string =>
      `postgresql://citizenrun:citizenrun@${host}:5432/${path}`;
    const refused = [
      { ...target, databaseUrl: at('localhost', 'citizenrun_e2e') },
      { ...target, databaseUrl: at('db.example.test', 'citizenrun_standin') },
      { ...target, databaseUrl: at('localhost', 'citizenrun_standin?host=db.example.test') },
      { ...target, databaseUrl: 'not a url' },
      { ...target, store: { ...target.store, endpoint: 'https://t3.storageapi.dev' } },
    ];
    for (const entry of refused) {
      const error = thrownBy(() => {
        assertStandInTarget(entry);
      });
      expect(error).toBeInstanceOf(CloseGuardError);
      expect(error.message).not.toMatch(/:\/\/|example\.test|storageapi|citizenrun:/);
    }
  });

  it('the seeded stack only', () => {
    const local = e2eTarget({});
    const container = e2eTarget({
      TEST_DATABASE_URL: 'postgres://citizenrun:citizenrun@postgres:5432/postgres',
      TEST_S3_ENDPOINT: 'http://seaweedfs:8333',
    });
    expect(new URL(local.databaseUrl)).toMatchObject({
      hostname: 'localhost',
      pathname: '/citizenrun_e2e',
    });
    expect(local.store.endpoint).toBe('http://localhost:8333');
    expect(new URL(container.databaseUrl)).toMatchObject({
      hostname: 'postgres',
      pathname: '/citizenrun_e2e',
    });
    expect(container.store.endpoint).toBe('http://seaweedfs:8333');
    for (const target of [local, container]) {
      expect(() => {
        assertE2eTarget(target);
      }).not.toThrow();
    }
    const remote = e2eTarget({
      TEST_DATABASE_URL: 'postgres://citizenrun:citizenrun@db.example.test:5432/postgres',
    });
    expect(() => {
      assertE2eTarget(remote);
    }).toThrow(CloseGuardError);
  });
});

describe('sources', () => {
  it('ready versions from a listing', () => {
    const keys = [
      ...filesOf(`feed_engage/${VERSION_A}`, ['model', 'metrics', 'parity']),
      ...filesOf(`feed_deep/${VERSION_A}`, ['model', 'metrics']),
      ...filesOf('votes_share/20270316-bbbbbbb', ['model', 'metrics', 'parity', 'rejected']),
      ...filesOf('nope/20270316-ccccccc', ['model', 'metrics', 'parity']),
      ...filesOf('filing_matcher/latest', ['model', 'metrics', 'parity']),
    ];
    expect(readyVersions(keys)).toEqual([{ name: 'feed_engage', version: VERSION_A }]);
  });

  it('two feed versions present for all three names', () => {
    const chosen = chooseSources([
      ...trained(FEED, VERSION_B),
      ...trained(FEED, VERSION_A),
      ...trained(FEED.slice(0, 2), '20270318-ccccccc'),
      ...trained(FEED, '20270319-ddddddd', true),
      ...trained(OTHERS, VERSION_A),
      ...trained(['search_rerank'], VERSION_B),
    ]);
    expect(chosen).toEqual({
      feed: [VERSION_A, VERSION_B],
      votes: [VERSION_A],
      ease: [VERSION_A],
      matcher: [VERSION_A],
      search: [VERSION_B],
    });
  });

  it('too few versions', () => {
    expect(() =>
      chooseSources([...trained(FEED, VERSION_A), ...trained(OTHERS, VERSION_A)]),
    ).toThrow('too_few:feed');
  });

  it('model keys', () => {
    expect(modelKeys('search_rerank', VERSION_A)).toEqual([
      `models/search_rerank/${VERSION_A}/model.json`,
      `models/search_rerank/${VERSION_A}/metrics.json`,
      `models/search_rerank/${VERSION_A}/parity.json`,
    ]);
  });

  it('holds nine names, each in one group', () => {
    expect(MODEL_NAMES).toHaveLength(9);
    expect(new Set(MODEL_NAMES).size).toBe(9);
    expect(MODEL_GROUPS.map((group) => group.id)).toEqual([
      'feed',
      'votes',
      'ease',
      'matcher',
      'search',
    ]);
  });
});

describe('stored metrics', () => {
  it('stored metrics equal the file', () => {
    const metrics = { eval: { valid_auc: 0.7, valid_logloss: 0.2 }, gate: null };
    expect(sameJson(metrics, { gate: null, eval: { valid_logloss: 0.2, valid_auc: 0.7 } })).toBe(
      true,
    );
    expect(sameJson(metrics, { ...metrics, eval: { valid_auc: 0.71, valid_logloss: 0.2 } })).toBe(
      false,
    );
    expect(sameJson(metrics, { eval: metrics.eval })).toBe(false);
  });

  it('canonical metrics hash', () => {
    expect(canonicalJson({ b: 1, a: { d: [2, 1], c: null } })).toBe(
      '{"a":{"c":null,"d":[2,1]},"b":1}',
    );
    expect(canonicalJson({ '10': 1, '9': 2 })).toBe('{"10":1,"9":2}');
    const first = metricsHash({ a: 1, b: { c: 2, d: 3 } });
    expect(first).toMatch(HASH);
    expect(metricsHash({ b: { d: 3, c: 2 }, a: 1 })).toBe(first);
    expect(metricsHash({ a: 1, b: { c: 2, d: 4 } })).not.toBe(first);
  });

  it('journey metrics', () => {
    const text = journeyMetrics(
      JSON.stringify({ format: 'metrics-v1', fixture: 'synthetic', eval: {}, gate: {} }),
    );
    expect(JSON.parse(text)).toEqual({
      format: 'metrics-v1',
      fixture: 'synthetic',
      eval: JOURNEY_EVAL,
      gate: {},
    });
  });
});

describe('feed phases', () => {
  it('feed expectations', () => {
    const a = rankerVersionString(VERSION_A);
    const b = rankerVersionString(VERSION_B);
    expect(feedExpectation('activate_a', VERSION_A, VERSION_B)).toEqual({
      active: VERSION_A,
      retired: [],
      retiredAtCleared: [],
      arm: 'model',
      modelVersion: a,
    });
    expect(feedExpectation('activate_b', VERSION_A, VERSION_B)).toEqual({
      active: VERSION_B,
      retired: [VERSION_A],
      retiredAtCleared: [],
      arm: 'model',
      modelVersion: b,
    });
    expect(feedExpectation('rollback', VERSION_A, VERSION_B)).toEqual({
      active: VERSION_A,
      retired: [VERSION_B],
      retiredAtCleared: [VERSION_A],
      arm: 'model',
      modelVersion: a,
    });
    expect(feedExpectation('deactivate', VERSION_A, VERSION_B)).toEqual({
      active: null,
      retired: [VERSION_A],
      retiredAtCleared: [],
      arm: 'rules',
      modelVersion: null,
    });
  });

  it('the ranker version string', () => {
    expect(rankerVersionString(VERSION_A)).toBe(`${VERSION_A}+${VERSION_A}+${VERSION_A}`);
  });

  it('the probe account', () => {
    const holdout = '01960000-0000-7000-8000-000000000008';
    const other = '01960000-0000-7000-8000-000000000001';
    const stop = (id: string, personalize: boolean): Error =>
      thrownBy(() => {
        checkProbeAccount({ id, personalize });
      });
    expect(stop(holdout, true)).toBeInstanceOf(CloseStop);
    expect(stop(holdout, true)).toMatchObject({ reason: 'holdout_account' });
    expect(stop(other, false)).toMatchObject({ reason: 'personalize_off' });
    expect(() => {
      checkProbeAccount({ id: other, personalize: true });
    }).not.toThrow();
  });
});

describe('the probe handle', () => {
  const ACCOUNT = 'load_41@example.test';
  /** A handle route that answers 409 with `code` for the first `refusals` handles, then 200. */
  function route(refusals: number, code: string) {
    const tried: string[] = [];
    const put = (handle: string) => {
      tried.push(handle);
      return Promise.resolve(
        tried.length <= refusals ? { status: 409, code } : { status: 200, code: 'none' },
      );
    };
    return { tried, put };
  }

  it('uses the local part when it is free', async () => {
    const { tried, put } = route(0, '');
    await setProbeHandle(ACCOUNT, put);
    expect(tried).toEqual(['load_41']);
  });

  it('goes on to a numbered handle when one is held or taken', async () => {
    for (const code of ['handle_reserved', 'handle_taken']) {
      const { tried, put } = route(2, code);
      await setProbeHandle(ACCOUNT, put);
      expect(tried).toEqual(['load_41', 'load_41_2', 'load_41_3']);
    }
  });

  it('stops on another conflict and after six handles', async () => {
    const other = route(9, 'conflict');
    await expect(setProbeHandle(ACCOUNT, other.put)).rejects.toThrow();
    expect(other.tried).toHaveLength(1);
    const held = route(9, 'handle_reserved');
    await expect(setProbeHandle(ACCOUNT, held.put)).rejects.toThrow();
    expect(held.tried).toHaveLength(6);
  });
});

describe('the state folder', () => {
  it('state round trip', () => {
    const state = emptyState(new Date('2027-03-16T12:00:00Z'), 'abc');
    expect(readState(tmp)).toBeNull();
    writeState(tmp, state);
    expect(readState(tmp)).toEqual(state);
    expect(statSync(join(tmp, 'state.json')).mode & 0o777).toBe(0o600);
    const filled = {
      ...state,
      copiedKeys: modelKeys('filing_matcher', VERSION_A),
      windowStart: { votes: '2027-03-16T12:00:00.000Z' },
      checks: [{ name: 'feed_rollback', ok: false, facts: { arm: 'rules' }, failures: ['arm'] }],
    };
    writeState(tmp, filled);
    expect(readState(tmp)).toEqual(filled);
  });

  it('refuses a listed key outside the models folder', () => {
    const dir = join(tmp, 'state');
    mkdirSync(dir);
    writeState(dir, { ...emptyState(new Date(0), 'abc'), copiedKeys: ['bundles/latest.json'] });
    expect(() => readState(dir)).toThrow();
  });
});

describe('search probes', () => {
  it.each<{
    name: string;
    results: ProbeResult[];
    rows: number;
    phase: 'rules' | 'model';
    failures: string[];
  }>([
    { name: 'all logged', results: probes(20), rows: 20, phase: 'rules', failures: [] },
    { name: 'a share unlogged', results: probes(20, 3), rows: 17, phase: 'model', failures: [] },
    {
      name: 'no search re-ranked',
      results: probes(20),
      rows: 20,
      phase: 'model',
      failures: ['no_model_share'],
    },
    {
      name: 'a log row missing',
      results: probes(20),
      rows: 19,
      phase: 'rules',
      failures: ['log_count'],
    },
    {
      name: 'too few answers with offices',
      results: probes(9, 0, 11),
      rows: 9,
      phase: 'rules',
      failures: ['too_few_probes'],
    },
    {
      name: 'a rules search unlogged',
      results: probes(20, 1),
      rows: 19,
      phase: 'rules',
      failures: ['unlogged_rules_search'],
    },
  ])('search probes are judged: $name', ({ results, rows, phase, failures }) => {
    expect(judgeSearchProbes(results, rows, phase)).toEqual(failures);
  });
});

describe('output', () => {
  it('lines carry no personal value', () => {
    const version = rankerVersionString(VERSION_A);
    expect(closeLine('feed', { arm: 'model', version })).toBe(
      `close.feed arm=model version=${version}`,
    );
    const sha256 = metricsHash({});
    expect(closeLine('metrics', { sha256 })).toBe(`close.metrics sha256=${sha256}`);
    for (const value of [
      'a b',
      'x=y',
      'a\nb',
      'load_41@example.test',
      '01960000-0000-7000-8000-000000000001',
    ]) {
      expect(() => closeLine('feed', { value })).toThrow();
    }
    expect(() => closeLine('feed', { 'bad key': 1 })).toThrow();
  });
});
