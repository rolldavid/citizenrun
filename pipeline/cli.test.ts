import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, sep } from 'node:path';
import { gzipSync } from 'node:zlib';
import { AI_SHARE_USD } from '@citizenrun/ai';
import type { BResult } from '@citizenrun/shared';
import { BOfficeholderSchema, BPersonSchema, RunRecordSchema } from '@citizenrun/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SampleTooLarge } from './bundle/sample.ts';
import type { SampleOptions } from './bundle/sample.ts';
import { defaultBundleDeps, runBundle } from './bundle/writer.ts';
import type { BundleRunResult } from './bundle/writer.ts';
import {
  certifiedResultsDigest,
  collectLocalRepoOptions,
  commandNames,
  defaultCliDeps,
  main,
  moneyLobbyingArgs,
  renderBoundarySources,
} from './cli.ts';
import { COLLECT_RECIPES } from './collect/registry.ts';
import type { BundleOptions, CliDeps, CollectLocalArgs, WardsDiscoverOptions } from './cli.ts';
import { SourceEntrySchema, loadBoundarySources } from './lib/data-files.ts';
import type { BoundarySource } from './lib/data-files.ts';
import type { SourceEntry } from './lib/data-files.ts';
import { loadEnv } from './env.ts';
import { aiCommands } from './extract/commands.ts';
import { fixtureEntry, fixtureSha } from './extract/queue.fixtures.ts';
import { writeQueue } from './extract/queue.ts';
import { phrasesDraftCommand } from './extract/phrases-draft.ts';
import type * as BucketModule from './lib/bucket.ts';
import { bucketKeys } from './lib/bucket.ts';
import type { DataBucket } from './lib/bucket.ts';
import { parseArgs } from './lib/args.ts';
import { validateDataFiles } from './lib/data-files.ts';
import { dataDir, repoRoot } from './lib/paths.ts';
import type { RunContext, StageModule, StageOptions } from './lib/runner.ts';
import type { OpenstatesStageOptions } from './records/openstates.ts';
import type { LocalRunOptions } from './records/local.ts';
import type { MinutesDiscoveryOptions, MinutesRunOptions } from './records/minutes.ts';
import type { LocalDiscoverOptions } from './records/local-discover.ts';
import type { IntakeReport, LocalIntakeOptions } from './records/local-intake.ts';
import { localFiles } from './records/__fixtures__/local/zz-local.ts';
import type { RecordsBundleOptions } from './records/bundle.ts';
import { makeDocumentsStage } from './records/documents.ts';
import type { DocumentsStageOptions } from './records/documents.ts';
import type { RecordsExecutiveOptions, RecordsExecutiveStage } from './records/executive.ts';
import type { ExecutiveReport } from './records/executive-types.ts';
import { fixtureDocumentsDeps } from './records/__fixtures__/documents/zz-documents.ts';
import { loadReferenceIds } from './stages/shared/reference.ts';
import { captureLogger } from './testing/capture-log.ts';
import { FakeAi } from './testing/fakes/ai.ts';
import { createMemoryBucket as newMemoryBucket } from './testing/memory-bucket.ts';
import type { MemoryBucket } from './testing/memory-bucket.ts';
import type { PipelineFetcher } from './lib/fetch/fetcher.ts';
import type { FetchRequest } from './lib/fetch/types.ts';
import { holder, person } from './bundle/testing/rows.ts';
import { StageMetaSchema } from './lib/runner.ts';
import { holderBaselineKey } from './stages/derive/baseline.ts';
import { rosterSnapshotKey, rosterStateKey } from './stages/local/state.ts';
import { dueStates, sortedStateCodes } from './stages/s06-crawl.ts';
import { PIPELINE_STATES } from './lib/states.ts';
import type * as MeasureModule from './stages/contests/measure.ts';
import { MedslHeaderError } from './sources/medsl.ts';
import type { LobbyingDraftDeps } from './money/lobbying-state/draft.ts';
import type { StateLobbyingDeps } from './money/lobbying-state/run.ts';
import {
  employerYear,
  fixturePeople,
  fixtureReview,
  officialRecord,
  scriptedAdapter,
} from './money/lobbying-state/testing.ts';
import type { ScriptedAdapterInput } from './money/lobbying-state/testing.ts';

// Every bucket the command line makes records each call made on it. With `memory` set, the command
// line gets an empty memory bucket in place of the store, kept in `made`. A run record's write
// (PIPE-run-records) is kept in `records` and reaches no bucket, so each case sees the command's own
// calls; with `failRecords` set it fails.
const bucketCalls = vi.hoisted(() => ({
  calls: [] as string[],
  memory: false,
  made: [] as MemoryBucket[],
  records: [] as { key: string; record: unknown }[],
  failRecords: false,
  /** With `memory` set, the bucket the command line gets in place of an empty one. */
  preset: null as MemoryBucket | null,
}));
vi.mock('./lib/bucket.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof BucketModule>();
  const { createMemoryBucket } = await import('./testing/memory-bucket.ts');
  return {
    ...actual,
    createDataBucket: (...args: Parameters<typeof actual.createDataBucket>): DataBucket => {
      let inner: DataBucket;
      if (bucketCalls.memory) {
        const memory = bucketCalls.preset ?? createMemoryBucket({ dryRun: args[1].dryRun });
        bucketCalls.made.push(memory);
        inner = memory;
      } else {
        inner = actual.createDataBucket(...args);
      }
      return new Proxy(inner, {
        get(target, prop, receiver) {
          const value: unknown = Reflect.get(target, prop, receiver);
          if (typeof prop === 'string' && prop !== 'dryRunCounts' && typeof value === 'function') {
            return (...callArgs: unknown[]) => {
              const [key] = callArgs;
              if (
                prop === 'putJson' &&
                typeof key === 'string' &&
                key.startsWith('reports/runs/')
              ) {
                if (bucketCalls.failRecords) {
                  return Promise.reject(new Error('fixture store failure'));
                }
                bucketCalls.records.push({ key, record: callArgs[1] });
                return Promise.resolve();
              }
              bucketCalls.calls.push(prop);
              return (value as (...a: unknown[]) => unknown).apply(target, callArgs);
            };
          }
          return value;
        },
      });
    },
  };
});

// `contests-measure` runs this stand-in for the measure: each state is recorded, and a state in
// `headerErrors` fails its header.
const measureCalls = vi.hoisted(() => ({
  states: [] as string[],
  headerErrors: new Set<string>(),
}));
vi.mock('./stages/contests/measure.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof MeasureModule>();
  return {
    ...actual,
    measureLocalCoverage: (_ctx: unknown, state: string) => {
      measureCalls.states.push(state);
      if (measureCalls.headerErrors.has(state)) {
        return Promise.reject(new MedslHeaderError(['jurisdiction_fips']));
      }
      const year = (value: number, status: 'ok' | 'needs_seed', contests: number) => ({
        year: value,
        status,
        rows: contests * 4,
        contests,
        jurisdictions: 1,
        withMagnitude: contests,
        subdivisionContests: 0,
      });
      return Promise.resolve({
        state,
        years: [
          year(2018, 'needs_seed', 0),
          year(2020, 'needs_seed', 0),
          year(2022, 'ok', 2),
          year(2024, 'ok', 3),
        ],
        offices: [],
        distinctOffices: 4,
      });
    },
  };
});

const FIXTURE_ENV: Readonly<Record<string, string>> = {
  DATA_BUCKET: 'fixture-bucket',
  DATA_ENDPOINT: 'http://localhost:8333',
  DATA_REGION: 'us-east-1',
  DATA_ACCESS_KEY_ID: 'fixture-access-id',
  DATA_SECRET_ACCESS_KEY: 'fixture-secret-value',
  S3_FORCE_PATH_STYLE: 'true',
  FEC_API_KEY: 'fixture-key',
};

let dir: string;
let printed: string[];

/** The AI commands, as the command line registers them; a later one needs no edit here. */
const AI_COMMAND_NAMES = [
  ...aiCommands({ aiFor: () => new FakeAi() }),
  phrasesDraftCommand({ aiFor: () => new FakeAi() }),
].map((command) => command.name);
/** The words an AI command needs besides its name. */
const AI_COMMAND_ARGS: Readonly<Record<string, readonly string[]>> = {
  'ai-calibrate': ['--pages', '200'],
};

function aiArgv(name: string): string[] {
  return [name, ...(AI_COMMAND_ARGS[name] ?? [])];
}

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'pipeline-cli-'));
  printed = [];
  bucketCalls.calls.length = 0;
  bucketCalls.memory = false;
  bucketCalls.made.length = 0;
  bucketCalls.records.length = 0;
  bucketCalls.failRecords = false;
  bucketCalls.preset = null;
  measureCalls.states.length = 0;
  measureCalls.headerErrors.clear();
  vi.spyOn(console, 'log').mockImplementation((...parts: unknown[]) => {
    printed.push(parts.map(String).join(' '));
  });
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

afterEach(async () => {
  vi.restoreAllMocks();
  await rm(dir, { recursive: true, force: true });
});

// The commands in this suite all use the same checked-out data. Share the real
// validation within this file. Cases that modify copies inject their own reader.
let validatedCheckout: Promise<void> | undefined;

/** The repository's deps with a fixture environment, a kept log and no fetcher. */
function fixtureDeps(overrides: Partial<CliDeps> = {}) {
  const { log, lines } = captureLogger();
  const deps: CliDeps = {
    ...defaultCliDeps(),
    validateDataFiles: () => (validatedCheckout ??= validateDataFiles()),
    loadEnv: (envLog) => loadEnv(FIXTURE_ENV, envLog),
    makeLogger: () => log,
    makeFetcher: () => Promise.resolve(null),
    ...overrides,
  };
  return { deps, lines };
}

/** A stage module whose states are given and whose run must never be called. */
function stubStage(states: readonly string[]): { module: StageModule; runs: () => number } {
  let runs = 0;
  const module: StageModule = {
    id: 's02-known',
    milestone: 2,
    blockingChecks: [],
    states: () => Promise.resolve(states),
    run() {
      runs += 1;
      throw new Error('run is not called with --plan-out');
    },
  };
  return { module, runs: () => runs };
}

function events(lines: readonly { parsed: Record<string, unknown> }[], event: string) {
  return lines.filter((line) => line.parsed.event === event).map((line) => line.parsed);
}

describe('the command line', () => {
  it('registers exactly the listed commands', () => {
    expect([...commandNames()].sort()).toEqual(
      [
        'base',
        'known',
        'coops',
        'templates',
        'contests',
        'expand',
        'deadlines',
        'finance-reports',
        'contacts',
        'campaign-links',
        'people',
        'local-bodies',
        'bodies-discover',
        'results',
        'clarity-discover',
        'nj-nonpartisan-calendar',
        'fac-audits',
        'tribal-leaders',
        'wards discover',
        'money',
        'lean',
        'registration',
        'forms',
        'forms seed',
        'forms fields',
        'derive',
        'bundle',
        'sample-bundle',
        'snapshots',
        'year-end-snapshots',
        'spike-labels',
        'spike-donors',
        'spike-fec-selftest',
        'summary-measure',
        'summaries-due',
        'reachability',
        'browser-probe',
        'fetch',
        'collect-local',
        'collect',
        'housekeeping',
        'daily-plan',
        'adapter-health',
        'daily-exception-report',
        'office-watch-check',
        'results-rekey',
        'home-copy',
        'law-watch',
        'mn-filing-notices',
        'mo-filing-notices',
        'ar-counties-local',
        'datasets seed',
        'crawl',
        ...AI_COMMAND_NAMES,
        'waves',
        'freshness',
        'contests-measure',
        'filings',
        'filings office-watch',
        'filings publish',
        'filings special-watch',
        'filings replay',
        'filings seed',
        'money-bulk',
        'money-links',
        'money-conduits',
        'money-raw',
        'money-build',
        'money-bundle',
        'money-lobbying',
        'money-window',
        'money-state-due',
        'money-spending-purposes',
        'money-exports pull',
        'money-exports push',
        'money-exports fetch',
        'money-state',
        'money-categories',
        'promote',
        'weekly-sweep',
        'engine-dispatch',
        'exa-pilot',
        'coverage',
        'coverage-diff',
        'office-coverage',
        'replay plan',
        'replay shadow',
        'replay execute',
        'replay stop',
        'replay resume',
        'crawl-size',
        'crawl-inventory',
        'crawl-registry',
        'crawl-daily',
        'pay-discover',
        'pay',
        'templates-reground',
        'local-cycles',
        'second-pass',
        'field-reports',
        'field-reports pull',
        'field-reports push',
        'field-reports fetch',
        'legistar-discover',
        'owner-saves load',
        'owner-saves list',
        'ops-snapshot',
        'job-alarms',
        'ops-reconcile',
        'snapshot-rosters',
        'records-congress',
        'records-openstates',
        'records-intake',
        'records-daily-plan',
        'records-local',
        'records-minutes',
        'records-build',
        'records-bundle',
        'records-audit',
        'own-words',
        'records-notice-list',
        'money-notice-list',
        'records-dump-check',
        'records-documents',
        'records-executive',
        'records-committees',
        'ai-forecast',
      ].sort(),
    );
  });

  it('--help lists every command with its options and needs no environment', async () => {
    const { deps } = fixtureDeps({
      loadEnv: () => {
        throw new Error('help reads no environment');
      },
    });
    expect(await main(['--help'], deps)).toBe(0);
    const help = printed.join('\n');
    for (const name of commandNames()) {
      expect(help).toContain(`  ${name}`);
    }
    expect(help).toContain('templates --check');
    expect(help).toContain(
      'bundle [--kind full|geometry] [--state <ST,ST|all>] [--plan-out <path> | --stages-ran <run id>] [--withhold <file,file>] [--artifact-dir <dir> [--artifact-all]] [--dry-run]',
    );
    expect(help).toContain('--plan-out <path>');
  });

  it('--plan-out writes the states and runs nothing', async () => {
    const stub = stubStage(['NC', 'TX', 'WA']);
    const { deps } = fixtureDeps({ stages: { ...defaultCliDeps().stages, known: stub.module } });
    const out = join(dir, 'plan.json');
    expect(await main(['known', '--state', 'WA,NC', '--plan-out', out], deps)).toBe(0);
    expect(JSON.parse(await readFile(out, 'utf8'))).toEqual({ states: ['NC', 'WA'] });
    expect(stub.runs()).toBe(0);
  });

  it('--plan-out with --state all writes every state of the stage', async () => {
    const stub = stubStage(['AK', 'AL', 'US']);
    const { deps } = fixtureDeps({ stages: { ...defaultCliDeps().stages, people: stub.module } });
    const out = join(dir, 'plan.json');
    expect(await main(['people', '--state', 'all', '--plan-out', out], deps)).toBe(0);
    expect(await readFile(out, 'utf8')).toBe('{"states":["AK","AL","US"]}\n');
    expect(stub.runs()).toBe(0);
  });

  it('money-links builds the fetcher, since sponsor proposals make requests', async () => {
    let built = 0;
    const { deps } = fixtureDeps({
      makeFetcher: () => {
        built += 1;
        return Promise.resolve(null);
      },
    });
    await main(['money-links', '--dry-run'], deps);
    expect(built).toBe(1);
  });

  it('--plan-out does not build the fetcher', async () => {
    const stub = stubStage(['NC']);
    const { deps } = fixtureDeps({
      stages: { ...defaultCliDeps().stages, base: stub.module },
      makeFetcher: () => Promise.reject(new Error('no fetcher for a plan')),
    });
    expect(await main(['base', '--plan-out', join(dir, 'plan.json')], deps)).toBe(0);
  });

  it('results is registered', async () => {
    expect(commandNames()).toContain('results');
    expect(defaultCliDeps().stages.results.id).toBe('s07-results');
    const { deps } = fixtureDeps();
    expect(await main(['--help'], deps)).toBe(0);
    expect(printed.join('\n')).toContain(
      '  results [--state <ST,ST|all>] [--dry-run] [--plan-out <path>]',
    );
  });

  it('results --plan-out writes the states and runs nothing', async () => {
    const stub = stubStage(['NC', 'TX', 'WA']);
    const { deps } = fixtureDeps({
      stages: { ...defaultCliDeps().stages, results: stub.module },
      makeFetcher: () => Promise.reject(new Error('no fetcher for a plan')),
    });
    const out = join(dir, 'plan.json');
    // An empty home: no state has an election or a stored export.
    bucketCalls.memory = true;
    // The Monday run (11:37 UTC): with no election near, each state's mode is weekly (D-945).
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      vi.setSystemTime(new Date('2026-12-07T11:37:00.000Z'));
      expect(await main(['results', '--state', 'WA,NC', '--plan-out', out], deps)).toBe(0);
      expect(JSON.parse(await readFile(out, 'utf8'))).toEqual({
        states: ['NC', 'WA'],
        modes: [
          { state: 'NC', mode: 'weekly' },
          { state: 'WA', mode: 'weekly' },
        ],
      });
      // Tuesday carries over Monday's missed weekly run when no weekly finish is recorded yet.
      vi.setSystemTime(new Date('2026-12-08T13:37:00.000Z'));
      expect(await main(['results', '--state', 'WA,NC', '--plan-out', out], deps)).toBe(0);
      expect(JSON.parse(await readFile(out, 'utf8'))).toEqual({
        states: ['NC', 'WA'],
        modes: [
          { state: 'NC', mode: 'weekly' },
          { state: 'WA', mode: 'weekly' },
        ],
      });
      // Before 06:00 local in WA on Wednesday (13:37 UTC = 05:37 PST): no mode is due.
      vi.setSystemTime(new Date('2026-12-09T13:37:00.000Z'));
      expect(await main(['results', '--state', 'WA,NC', '--plan-out', out], deps)).toBe(0);
      expect(JSON.parse(await readFile(out, 'utf8'))).toEqual({ states: ['NC', 'WA'], modes: [] });
      // At 07:37 local in WA (15:37 UTC), WA's uncertified 2026-11-03 election still needs today's canvass run.
      vi.setSystemTime(new Date('2026-12-09T15:37:00.000Z'));
      expect(await main(['results', '--state', 'WA,NC', '--plan-out', out], deps)).toBe(0);
      expect(JSON.parse(await readFile(out, 'utf8'))).toEqual({
        states: ['NC', 'WA'],
        modes: [{ state: 'WA', mode: 'canvass' }],
      });
    } finally {
      vi.useRealTimers();
    }
    expect(stub.runs()).toBe(0);
  });

  it('results --date parses: the history run reads one past date of the state part', async () => {
    const dates: string[] = [];
    const ran: string[] = [];
    const history = (date: string): StageModule => {
      dates.push(date);
      return {
        id: 's07-results',
        milestone: 3,
        blockingChecks: [],
        states: () => Promise.resolve(['CO', 'TX']),
        run(_ctx, state, opts: StageOptions) {
          ran.push(`${state}:${opts.part ?? 'all'}`);
          return Promise.resolve({ files: [], checks: [], datasets: {} });
        },
      };
    };
    const stub = stubStage(['CO']);
    // The data files are checked by their own tests; skipping the check keeps each call quick.
    const { deps } = fixtureDeps({
      stages: { ...defaultCliDeps().stages, results: stub.module },
      resultsForDate: history,
      validateDataFiles: () => Promise.resolve(),
    });
    bucketCalls.memory = true;
    const argv = ['results', '--part', 'state', '--date', '2022-11-08', '--state', 'CO'];
    expect(await main([...argv, '--dry-run'], deps)).toBe(0);
    expect(dates).toEqual(['2022-11-08']);
    expect(ran).toEqual(['CO:state']);
    // The date needs the state part, a real past calendar day, no plan and no --from.
    for (const bad of [
      ['results', '--date', '2022-11-08', '--state', 'CO'],
      ['results', '--part', 'medsl', '--date', '2022-11-08', '--state', 'CO'],
      ['results', '--part', 'all', '--date', '2022-11-08', '--state', 'CO'],
      ['results', '--part', 'state', '--date', '2022-02-30', '--state', 'CO'],
      ['results', '--part', 'state', '--date', '20221108', '--state', 'CO'],
      ['results', '--part', 'state', '--date', '2999-11-05', '--state', 'CO'],
      ['results', '--part', 'state', '--date', '2022-11-08', '--plan-out', join(dir, 'p.json')],
      ['results', '--part', 'state', '--date', '2022-11-08', '--from', '2018', '--state', 'CO'],
    ]) {
      expect(await main(bad, deps), bad.join(' ')).toBe(2);
    }
    expect(dates).toEqual(['2022-11-08']);
    expect(stub.runs()).toBe(0);
    const { deps: helpDeps } = fixtureDeps();
    expect(await main(['--help'], helpDeps)).toBe(0);
    expect(printed.join('\n')).toContain('[--date <YYYY-MM-DD> with --part state]');
  });

  it('results --certified-out reports only states whose certified results changed', async () => {
    let rowsToWrite: BResult[] = [];
    const makeRow = (overrides: Partial<BResult> = {}): BResult => ({
      source_key: 'nc:2026-11-03:general:nc-governor',
      office_key: 'nc-governor',
      election_key: 'nc:2026-11-03:general',
      election_date: '2026-11-03',
      kind: 'general',
      party: null,
      turnout_class: 'midterm_general',
      total_votes: 1000,
      winner_votes: 550,
      margin_votes: 100,
      contested: true,
      yes_votes: null,
      no_votes: null,
      retained: null,
      candidates: [
        { name: 'Alice', party: 'democratic', votes: 550, winner: true },
        { name: 'Bob', party: 'republican', votes: 450, winner: false },
      ],
      certified: false,
      source_url: 'https://er.ncsbe.gov/contest',
      checked_at: '2026-11-04T06:00:00.000Z',
      takes_office_on: null,
      takes_office_basis: null,
      ...overrides,
    });
    const resultsModule: StageModule = {
      id: 's07-results',
      milestone: 3,
      blockingChecks: [],
      states: () => Promise.resolve(['NC', 'US']),
      async run(_ctx, _state, opts) {
        return {
          files: [await opts.out.writeRows('results', rowsToWrite)],
          checks: [],
          datasets: {},
        };
      },
    };
    const { deps } = fixtureDeps({
      stages: { ...defaultCliDeps().stages, results: resultsModule },
      validateDataFiles: () => Promise.resolve(),
    });
    bucketCalls.memory = true;
    bucketCalls.preset = newMemoryBucket();
    const out = join(dir, 'certified.json');
    try {
      // --certified-out cannot combine with --plan-out.
      expect(
        await main(
          [
            'results',
            '--state',
            'NC',
            '--plan-out',
            join(dir, 'plan.json'),
            '--certified-out',
            out,
          ],
          deps,
        ),
      ).toBe(2);

      // Uncertified results alone never trigger lean.
      rowsToWrite = [makeRow({ certified: false })];
      expect(
        await main(['results', '--state', 'NC', '--part', 'state', '--certified-out', out], deps),
      ).toBe(0);
      expect(JSON.parse(await readFile(out, 'utf8'))).toEqual({ states: [] });

      // Dry run writes no certified state even when certified rows are produced.
      rowsToWrite = [makeRow({ certified: true })];
      expect(
        await main(
          ['results', '--state', 'NC', '--part', 'state', '--dry-run', '--certified-out', out],
          deps,
        ),
      ).toBe(0);
      expect(JSON.parse(await readFile(out, 'utf8'))).toEqual({ states: [] });

      // A new certified edition reports the state.
      expect(
        await main(['results', '--state', 'NC', '--part', 'state', '--certified-out', out], deps),
      ).toBe(0);
      expect(JSON.parse(await readFile(out, 'utf8'))).toEqual({ states: ['NC'] });

      // Re-reading the exact same certified rows with a newer checked_at does not retrigger.
      rowsToWrite = [makeRow({ certified: true, checked_at: '2026-11-10T06:00:00.000Z' })];
      expect(
        await main(['results', '--state', 'NC', '--part', 'state', '--certified-out', out], deps),
      ).toBe(0);
      expect(JSON.parse(await readFile(out, 'utf8'))).toEqual({ states: [] });

      // Adding an uncertified row beside unchanged certified rows does not retrigger.
      rowsToWrite = [
        makeRow({ certified: true, checked_at: '2026-11-11T06:00:00.000Z' }),
        makeRow({
          source_key: 'nc:2026-11-03:general:nc-lt-governor',
          office_key: 'nc-lt-governor',
          certified: false,
        }),
      ];
      expect(
        await main(['results', '--state', 'NC', '--part', 'state', '--certified-out', out], deps),
      ).toBe(0);
      expect(JSON.parse(await readFile(out, 'utf8'))).toEqual({ states: [] });

      // Certifying that second contest reports NC again.
      rowsToWrite = [
        makeRow({ certified: true, checked_at: '2026-11-12T06:00:00.000Z' }),
        makeRow({
          source_key: 'nc:2026-11-03:general:nc-lt-governor',
          office_key: 'nc-lt-governor',
          certified: true,
        }),
      ];
      expect(
        await main(['results', '--state', 'NC', '--part', 'state', '--certified-out', out], deps),
      ).toBe(0);
      expect(JSON.parse(await readFile(out, 'utf8'))).toEqual({ states: ['NC'] });

      // National US runs never emit a state for lean.
      expect(
        await main(['results', '--state', 'US', '--part', 'all', '--certified-out', out], deps),
      ).toBe(0);
      expect(JSON.parse(await readFile(out, 'utf8'))).toEqual({ states: [] });
    } finally {
      bucketCalls.preset = null;
    }

    // Pure digest ignores checked_at and uncertified rows.
    const a = certifiedResultsDigest([
      makeRow({ certified: true, checked_at: '2026-11-04T06:00:00.000Z' }),
      makeRow({ source_key: 'nc:2026-11-03:general:other', certified: false }),
    ]);
    const b = certifiedResultsDigest([
      makeRow({ certified: true, checked_at: '2026-12-01T06:00:00.000Z' }),
    ]);
    expect(a).toEqual(b);
    expect(a.count).toBe(1);
    expect(a.sha256).toMatch(/^[0-9a-f]{64}$/);
  });

  it('crawl-daily caps --budget-minutes at SHARD_BUDGET_MINUTES (140)', async () => {
    const { deps } = fixtureDeps();
    bucketCalls.memory = true;
    expect(
      await main(['crawl-daily', '--shard', 'NC-0', '--budget-minutes', '141', '--dry-run'], deps),
    ).toBe(2);
    // 140 passes argument validation (exit 1 only because the memory bucket has no stored plan).
    expect(
      await main(['crawl-daily', '--shard', 'NC-0', '--budget-minutes', '140', '--dry-run'], deps),
    ).toBe(1);
  });

  it('wards discover parses its states and dry run, and refuses anything else', async () => {
    const calls: WardsDiscoverOptions[] = [];
    // The data files are checked by their own tests; skipping the check keeps each call quick.
    const { deps } = fixtureDeps({
      validateDataFiles: () => Promise.resolve(),
      wardsDiscover: (_ctx, opts) => {
        calls.push(opts);
        return Promise.resolve({
          lines: opts.states.map((state) =>
            state === 'AZ'
              ? { state, candidates: 3, accepted: 1, rejected: 2 }
              : { state, skipped: 'no_base' as const },
          ),
          added: opts.dryRun ? 0 : 1,
        });
      },
    });
    bucketCalls.memory = true;
    expect(await main(['wards', 'discover', '--state', 'CO,AZ', '--dry-run'], deps)).toBe(0);
    expect(calls).toEqual([
      { states: ['AZ', 'CO'], dryRun: true, kinds: ['city', 'county', 'school_district'] },
    ]);
    expect(printed).toContain('wards discover AZ: candidates=3 accepted=1 rejected=2');
    expect(printed).toContain('wards discover CO: skipped no_base');
    expect(printed).toContain('wards discover: 0 entries added');
    expect(await main(['wards', 'discover', '--state', 'all'], deps)).toBe(0);
    const all = calls[1];
    expect(all?.dryRun).toBe(false);
    expect(all?.states).toHaveLength(51);
    expect(all?.states).toContain('DC');
    expect(all?.states).not.toContain('US');
    // --kinds narrows the unit kinds, kept in the search order.
    expect(await main(['wards', 'discover', '--state', 'OH', '--kinds', 'county,city'], deps)).toBe(
      0,
    );
    expect(calls[2]).toEqual({ states: ['OH'], dryRun: false, kinds: ['city', 'county'] });
    // --budget-minutes bounds the search, as the base job runs it.
    expect(await main(['wards', 'discover', '--state', 'TX', '--budget-minutes', '45'], deps)).toBe(
      0,
    );
    expect(calls[3]).toEqual({
      states: ['TX'],
      dryRun: false,
      kinds: ['city', 'county', 'school_district'],
      budgetMinutes: 45,
    });
    for (const bad of [
      ['wards', 'discover'],
      ['wards', 'discover', '--state', 'US'],
      ['wards', 'discover', '--state', 'CO', '--kinds', 'township'],
      ['wards', 'discover', '--state', 'CO', '--kinds', 'city,city'],
      ['wards', 'discover', '--state', 'CO', '--out', 'x'],
      ['wards', 'discover', '--state', 'CO', '--budget-minutes', '0'],
      ['wards', 'discover', '--state', 'CO', '--budget-minutes', '361'],
      ['wards', 'discover', '--state', 'CO', '--budget-minutes', '1.5'],
      ['wards', 'discover', '--state', 'CO', '--budget-minutes', 'ten'],
      ['wards', '--state', 'CO'],
    ]) {
      expect(await main(bad, deps), bad.join(' ')).toBe(2);
    }
    expect(calls).toHaveLength(4);
  });

  it('wards discover prints the candidates a budgeted run left for the next', async () => {
    const { deps } = fixtureDeps({
      validateDataFiles: () => Promise.resolve(),
      wardsDiscover: () =>
        Promise.resolve({
          lines: [{ state: 'TX', candidates: 300, accepted: 2, rejected: 40, remaining: 280 }],
          added: 2,
        }),
    });
    bucketCalls.memory = true;
    expect(await main(['wards', 'discover', '--state', 'TX', '--budget-minutes', '45'], deps)).toBe(
      0,
    );
    expect(printed).toContain(
      'wards discover TX: candidates=300 accepted=2 rejected=40 remaining=280',
    );
  });

  it('data/boundary_sources.yaml is sorted by key, as wards discover writes it', async () => {
    const entries = await loadBoundarySources();
    expect(entries.length).toBeGreaterThan(0);
    const text = await readFile(join(dataDir(), 'boundary_sources.yaml'), 'utf8');
    expect(renderBoundarySources(entries)).toBe(text);
    // A later entry is placed by its key, and a key given twice is refused.
    const [first] = entries;
    if (first === undefined) throw new Error('no entry');
    const extra: BoundarySource = { ...first, key: 'aa-fixture-council-districts' };
    expect(renderBoundarySources([...entries, extra]).split('\n')[1]).toBe(
      '- key: aa-fixture-council-districts',
    );
    expect(() => renderBoundarySources([...entries, first])).toThrow(/twice/);
  });

  it('money is registered', async () => {
    expect(commandNames()).toContain('money');
    expect(defaultCliDeps().stages.money.id).toBe('s07-money');
    const { deps } = fixtureDeps();
    expect(await main(['--help'], deps)).toBe(0);
    const help = printed.join('\n');
    expect(help).toContain('  money [--state <ST,ST|all>] [--due] [--dry-run] [--plan-out <path>]');
    expect(help).toContain('  results [--state <ST,ST|all>] [--dry-run] [--plan-out <path>]');
  });

  it('money --plan-out writes the states and runs nothing', async () => {
    const stub = stubStage(['NC', 'TX', 'WA']);
    const { deps } = fixtureDeps({
      stages: { ...defaultCliDeps().stages, money: stub.module },
      makeFetcher: () => Promise.reject(new Error('no fetcher for a plan')),
    });
    const out = join(dir, 'plan.json');
    expect(await main(['money', '--state', 'WA,TX', '--plan-out', out], deps)).toBe(0);
    expect(JSON.parse(await readFile(out, 'utf8'))).toEqual({ states: ['TX', 'WA'] });
    expect(stub.runs()).toBe(0);
  });

  it('money --due takes the deadline-window stage and refuses a value', async () => {
    const daily = stubStage(['NC', 'TX', 'WA']);
    const due = stubStage(['WA']);
    const { deps } = fixtureDeps({
      stages: { ...defaultCliDeps().stages, money: daily.module },
      moneyDue: due.module,
      makeFetcher: () => Promise.reject(new Error('no fetcher for a plan')),
    });
    const out = join(dir, 'plan-due.json');
    expect(await main(['money', '--state', 'all', '--due', '--plan-out', out], deps)).toBe(0);
    expect(JSON.parse(await readFile(out, 'utf8'))).toEqual({ states: ['WA'] });
    expect(await main(['money', '--state', 'TX,WA', '--plan-out', out], deps)).toBe(0);
    expect(JSON.parse(await readFile(out, 'utf8'))).toEqual({ states: ['TX', 'WA'] });
    expect(daily.runs() + due.runs()).toBe(0);
    // An unknown flag is the usage and exit 2.
    expect(await main(['money', '--due', '--weekly', '--plan-out', out], deps)).toBe(2);
    expect(defaultCliDeps().moneyDue).toBeUndefined();
  });

  it('money-raw --own-spending and money-build --own-spending-only take no value', async () => {
    const { deps } = fixtureDeps({
      loadEnv: () => {
        throw new Error('environment reached');
      },
    });
    // Each switch alone passes the usage check and goes on to read the environment.
    await expect(main(['money-raw', '--own-spending'], deps)).rejects.toThrow(
      'environment reached',
    );
    await expect(main(['money-build', '--own-spending-only'], deps)).rejects.toThrow(
      'environment reached',
    );
    // Given twice, or beside another option, it is the usage and exit 2.
    expect(await main(['money-raw', '--own-spending', '--own-spending'], deps)).toBe(2);
    expect(await main(['money-raw', '--own-spending', '--committee', 'C00000001'], deps)).toBe(2);
    expect(await main(['money-build', '--own-spending-only', '--spending-only'], deps)).toBe(2);
  });

  it('money-raw --notices takes no value and stands alone', async () => {
    const { deps } = fixtureDeps({
      loadEnv: () => {
        throw new Error('environment reached');
      },
    });
    // Alone, or with --dry-run, it passes the usage check and goes on to read the environment.
    await expect(main(['money-raw', '--notices'], deps)).rejects.toThrow('environment reached');
    await expect(main(['money-raw', '--notices', '--dry-run'], deps)).rejects.toThrow(
      'environment reached',
    );
    // With a value, given twice, or beside another option, it is the usage and exit 2.
    expect(await main(['money-raw', '--notices=yes'], deps)).toBe(2);
    expect(await main(['money-raw', '--notices', '--notices'], deps)).toBe(2);
    expect(await main(['money-raw', '--notices', '--own-spending'], deps)).toBe(2);
    expect(await main(['money-raw', '--notices', '--backfill'], deps)).toBe(2);
    expect(await main(['money-raw', '--notices', '--committee', 'C00000001'], deps)).toBe(2);
  });

  it('money-conduits --force takes no value and combines with --dry-run', async () => {
    const { deps } = fixtureDeps({
      loadEnv: () => {
        throw new Error('environment reached');
      },
    });
    await expect(main(['money-conduits', '--force'], deps)).rejects.toThrow('environment reached');
    await expect(main(['money-conduits', '--force', '--dry-run'], deps)).rejects.toThrow(
      'environment reached',
    );
    expect(await main(['money-conduits', '--force=yes'], deps)).toBe(2);
    expect(await main(['money-conduits', '--force', '--force'], deps)).toBe(2);
    expect(await main(['money-links', '--force'], deps)).toBe(2);
  });

  it('lean is registered', async () => {
    expect(commandNames()).toContain('lean');
    expect(defaultCliDeps().stages.lean.id).toBe('s11-lean');
    const { deps } = fixtureDeps();
    expect(await main(['--help'], deps)).toBe(0);
    expect(printed.join('\n')).toContain(
      '  lean [--state <ST,ST|all>] [--dry-run] [--plan-out <path>]',
    );
  });

  it('lean --plan-out writes the states and runs nothing', async () => {
    const stub = stubStage(['NC', 'TX', 'WA']);
    const { deps } = fixtureDeps({
      stages: { ...defaultCliDeps().stages, lean: stub.module },
      makeFetcher: () => Promise.reject(new Error('no fetcher for a plan')),
    });
    const out = join(dir, 'plan.json');
    expect(await main(['lean', '--state', 'WA,NC', '--plan-out', out], deps)).toBe(0);
    expect(JSON.parse(await readFile(out, 'utf8'))).toEqual({ states: ['NC', 'WA'] });
    expect(stub.runs()).toBe(0);
  });

  it('base --refresh budgets hands the refresh to the stage', async () => {
    bucketCalls.memory = true;
    const seen: StageOptions[] = [];
    const module: StageModule = {
      id: 's01-base',
      milestone: 1,
      blockingChecks: [],
      states: () => Promise.resolve(['NC']),
      run(_ctx, _state, opts) {
        seen.push(opts);
        return Promise.resolve({ files: [], checks: [], datasets: {} });
      },
    };
    const { deps } = fixtureDeps({ stages: { ...defaultCliDeps().stages, base: module } });
    expect(await main(['base', '--state', 'NC', '--dry-run', '--refresh', 'budgets'], deps)).toBe(
      0,
    );
    expect(await main(['base', '--state', 'NC', '--dry-run'], deps)).toBe(0);
    expect(seen.map((opts) => [opts.dryRun, opts.refresh])).toEqual([
      [true, 'budgets'],
      [true, undefined],
    ]);
    expect(seen[1] !== undefined && 'refresh' in seen[1]).toBe(false);
  });

  it('base refuses a refresh other than budgets, and another stage refuses --refresh', async () => {
    const base = stubStage(['NC']);
    const known = stubStage(['NC']);
    const { deps } = fixtureDeps({
      stages: { ...defaultCliDeps().stages, base: base.module, known: known.module },
    });
    expect(await main(['base', '--state', 'NC', '--refresh', 'other'], deps)).toBe(2);
    expect(await main(['base', '--state', 'NC', '--refresh', 'Budgets'], deps)).toBe(2);
    expect(await main(['known', '--state', 'NC', '--refresh', 'budgets'], deps)).toBe(2);
    expect(base.runs()).toBe(0);
    expect(known.runs()).toBe(0);
  });

  it('base --part websites, as the monthly websites job runs it, hands the part to the stage', async () => {
    bucketCalls.memory = true;
    const seen: [string, StageOptions][] = [];
    const module: StageModule = {
      id: 's01-base',
      milestone: 1,
      blockingChecks: [],
      states: () => Promise.resolve(['DE', 'OR']),
      run(_ctx, state, opts) {
        seen.push([state, opts]);
        return Promise.resolve({ files: [], checks: [], datasets: {} });
      },
    };
    const { deps } = fixtureDeps({ stages: { ...defaultCliDeps().stages, base: module } });
    // pipeline-base.yml's websites job: `pnpm run pipeline base --state "<ST>" --part websites`.
    expect(await main(['base', '--state', 'OR', '--part', 'websites'], deps)).toBe(0);
    expect(await main(['base', '--state', 'DE', '--part', 'websites', '--dry-run'], deps)).toBe(0);
    expect(await main(['base', '--state', 'DE', '--dry-run'], deps)).toBe(0);
    expect(seen.map(([state, opts]) => [state, opts.dryRun, opts.part, opts.refresh])).toEqual([
      ['OR', false, 'websites', undefined],
      ['DE', true, 'websites', undefined],
      ['DE', true, undefined, undefined],
    ]);
    expect(seen[2] !== undefined && 'part' in seen[2][1]).toBe(false);
  });

  it('base refuses a part other than websites or with --refresh, and another stage refuses --part', async () => {
    const base = stubStage(['NC']);
    const known = stubStage(['NC']);
    const { deps } = fixtureDeps({
      stages: { ...defaultCliDeps().stages, base: base.module, known: known.module },
    });
    expect(await main(['base', '--state', 'NC', '--part', 'other'], deps)).toBe(2);
    expect(await main(['base', '--state', 'NC', '--part', 'Websites'], deps)).toBe(2);
    expect(await main(['base', '--state', 'NC', '--part', 'medsl'], deps)).toBe(2);
    expect(
      await main(['base', '--state', 'NC', '--part', 'websites', '--refresh', 'budgets'], deps),
    ).toBe(2);
    expect(await main(['known', '--state', 'NC', '--part', 'websites'], deps)).toBe(2);
    expect(base.runs()).toBe(0);
    expect(known.runs()).toBe(0);
  });

  it('--help shows the refresh option on base alone', async () => {
    const { deps } = fixtureDeps();
    expect(await main(['--help'], deps)).toBe(0);
    const help = printed.join('\n');
    expect(help).toContain(
      '  base [--state <ST,ST|all|US>] [--dry-run] [--plan-out <path>] [--refresh budgets] [--part websites|wards]',
    );
    expect(help).toContain('  known [--state <ST,ST|all>] [--dry-run] [--plan-out <path>]\n');
  });

  it('base --only-changed requires --plan-out and refuses other stages', async () => {
    const base = stubStage(['MI', 'WY']);
    const known = stubStage(['MI']);
    const { deps } = fixtureDeps({
      stages: { ...defaultCliDeps().stages, base: base.module, known: known.module },
    });
    expect(await main(['base', '--state', 'MI', '--only-changed'], deps)).toBe(2);
    expect(
      await main(['known', '--state', 'MI', '--only-changed', '--plan-out', '/tmp/x'], deps),
    ).toBe(2);
    expect(base.runs()).toBe(0);
    expect(known.runs()).toBe(0);
  });

  it('a stage command refuses an unknown flag', async () => {
    const stub = stubStage(['NC']);
    const { deps } = fixtureDeps({ stages: { ...defaultCliDeps().stages, expand: stub.module } });
    expect(await main(['expand', '--kind', 'full'], deps)).toBe(2);
    expect(stub.runs()).toBe(0);
  });

  it('registration is listed with its --fetch option', async () => {
    expect(commandNames()).toContain('registration');
    const { deps } = fixtureDeps();
    expect(await main(['--help'], deps)).toBe(0);
    expect(printed.join('\n')).toContain(
      '  registration [--state <ST,ST|all>] [--fetch] [--dry-run] [--plan-out <path>]',
    );
  });

  it('registration --fetch hands the fetch to the stage, and a dry run prints its counters', async () => {
    bucketCalls.memory = true;
    const made: boolean[] = [];
    const ran: string[] = [];
    const registration = (opts: { readonly fetch: boolean }): StageModule => {
      made.push(opts.fetch);
      return {
        id: 's07-registration',
        milestone: 4,
        blockingChecks: [],
        states: () => Promise.resolve(['MI']),
        async run(_ctx, state, stageOpts) {
          ran.push(state);
          const file = await stageOpts.out.writeRows('district_registrations', []);
          return {
            files: [file],
            checks: [{ name: `registration:${state}`, passed: true, detail: 'eavs_rows=83' }],
            datasets: {},
          };
        },
      };
    };
    const { deps } = fixtureDeps({ registration });
    expect(await main(['registration', '--state', 'MI', '--fetch', '--dry-run'], deps)).toBe(0);
    expect(await main(['registration', '--state', 'MI', '--dry-run'], deps)).toBe(0);
    expect(made).toEqual([true, false]);
    expect(ran).toEqual(['MI', 'MI']);
    expect(printed).toContain('dry run MI: done; district_registrations 0; eavs_rows=83');
  });

  it('registration --plan-out writes the states and runs nothing, and an unknown flag is refused', async () => {
    const stub = stubStage(['MI', 'NC', 'WA']);
    const { deps } = fixtureDeps({
      registration: () => stub.module,
      makeFetcher: () => Promise.reject(new Error('no fetcher for a plan')),
    });
    const out = join(dir, 'plan.json');
    expect(await main(['registration', '--state', 'WA,MI', '--plan-out', out], deps)).toBe(0);
    expect(JSON.parse(await readFile(out, 'utf8'))).toEqual({ states: ['MI', 'WA'] });
    const plain = fixtureDeps({ registration: () => stub.module }).deps;
    expect(await main(['registration', '--state', 'MI', '--refresh', 'budgets'], plain)).toBe(2);
    expect(await main(['registration', '--state', 'MI', '--fetch', '--fetch'], plain)).toBe(2);
    expect(await main(['known', '--state', 'NC', '--fetch'], plain)).toBe(2);
    expect(stub.runs()).toBe(0);
  });
});

describe('templates --check', () => {
  function checkDeps(templatesDir: string) {
    return fixtureDeps({
      templates: {
        templatesDir,
        rulesFor: () => null,
        loadReference: () => loadReferenceIds(repoRoot()),
      },
      loadEnv: () => {
        throw new Error('templates --check reads no environment');
      },
    });
  }

  it('exits 0 on an empty folder and logs no line', async () => {
    const { deps, lines } = checkDeps(dir);
    expect(await main(['templates', '--check'], deps)).toBe(0);
    expect(events(lines, 'templates.check')).toEqual([]);
  });

  it('exits 1 on an invalid template folder, one line per file', async () => {
    await writeFile(join(dir, 'nc.yaml'), 'state: NC\n');
    await writeFile(join(dir, 'zz-old.yaml'), 'state: ZZ\n');
    const { deps, lines } = checkDeps(dir);
    expect(await main(['templates', '--check'], deps)).toBe(1);
    const checks = events(lines, 'templates.check');
    expect(checks.map((line) => [line.state, line.ok])).toEqual([
      ['NC', false],
      ['zz-old', false],
    ]);
    const nc = checks[0];
    expect(nc?.errorCount).toEqual(expect.any(Number));
    expect(Number(nc?.errorCount)).toBeGreaterThan(0);
    expect(Array.isArray(nc?.paths) && nc.paths.length <= 5).toBe(true);
    expect(checks[1]?.paths).toEqual(['file']);
  });

  // It validates every state's template in the repository, so its time grows with each state added.
  it('exits 0 on the repository folder, which holds valid templates or none', async () => {
    const { deps } = fixtureDeps({
      loadEnv: () => {
        throw new Error('templates --check reads no environment');
      },
    });
    expect(await main(['templates', '--check'], deps)).toBe(0);
  }, 120_000);

  it('takes no other option', async () => {
    const { deps } = checkDeps(dir);
    expect(await main(['templates', '--check', '--state', 'NC'], deps)).toBe(2);
    expect(await main(['bundle', '--check'], deps)).toBe(2);
    expect(await main(['templates', '--check', '--check'], deps)).toBe(2);
  });
});

describe('sample-bundle', () => {
  it('sample-bundle without --out exits 2', async () => {
    let calls = 0;
    const { deps } = fixtureDeps({
      buildSample: () => {
        calls += 1;
        return Promise.reject(new Error('not called without --out'));
      },
    });
    expect(await main(['sample-bundle'], deps)).toBe(2);
    expect(await main(['sample-bundle', '--out'], deps)).toBe(2);
    expect(await main(['sample-bundle', '--out', dir, '--state', 'NC'], deps)).toBe(2);
    expect(calls).toBe(0);
  });

  it('builds the two-state sample into --out and maps a too-large folder to 1', async () => {
    const seen: SampleOptions[] = [];
    const built = fixtureDeps({
      buildSample: (_ctx, opts) => {
        seen.push(opts);
        return Promise.resolve({
          fullVersion: 'sample-20261126T090700Z-full',
          geometryVersion: 'sample-20261126T090700Z-geometry',
          bytes: 1000,
          stateGeometryReplaced: false,
          rows: {},
          photos: 0,
        });
      },
    });
    expect(await main(['sample-bundle', '--out', dir], built.deps)).toBe(0);
    expect(seen).toEqual([
      expect.objectContaining({
        outDir: dir,
        counties: ['37063', '37135', '53067', '53045'],
        states: ['NC', 'WA'],
        maxBytes: 25_000_000,
      }),
    ]);
    expect(seen[0]?.gitSha).toMatch(/^[0-9a-f]{40}$/);
    expect(events(built.lines, 'sample.result')).toEqual([
      expect.objectContaining({ status: 'built', fullVersion: 'sample-20261126T090700Z-full' }),
    ]);

    const large = fixtureDeps({
      buildSample: () => Promise.reject(new SampleTooLarge(25_000_001, 25_000_000)),
    });
    expect(await main(['sample-bundle', '--out', 'relative/folder'], large.deps)).toBe(1);
    expect(events(large.lines, 'sample.result')).toEqual([
      expect.objectContaining({ status: 'too_large', bytes: 25_000_001 }),
    ]);
  });
});

describe('bundle', () => {
  function bundleDeps(result: BundleRunResult) {
    const calls: BundleOptions[] = [];
    const fixture = fixtureDeps({
      runBundle: (_ctx, opts) => {
        calls.push(opts);
        return Promise.resolve(result);
      },
    });
    return { ...fixture, calls };
  }

  it('maps stopped to exit 1 and published to 0', async () => {
    const stopped = bundleDeps({
      status: 'stopped',
      reason: 'loader_missing',
      failed: [],
    });
    expect(await main(['bundle'], stopped.deps)).toBe(1);
    expect(events(stopped.lines, 'bundle.result')).toEqual([
      expect.objectContaining({ status: 'stopped', reason: 'loader_missing', kind: 'full' }),
    ]);

    const published = bundleDeps({
      status: 'published',
      fullVersion: '20261126T090700Z-full',
      geometryVersion: null,
    });
    expect(await main(['bundle', '--kind', 'full'], published.deps)).toBe(0);
    expect(events(published.lines, 'bundle.result')).toEqual([
      expect.objectContaining({ status: 'published', fullVersion: '20261126T090700Z-full' }),
    ]);
  });

  it('maps unchanged to 0 and passes the kind, the states and --dry-run', async () => {
    const unchanged = bundleDeps({ status: 'unchanged' });
    expect(
      await main(['bundle', '--kind', 'geometry', '--state', 'NC,WA', '--dry-run'], unchanged.deps),
    ).toBe(0);
    expect(unchanged.calls).toEqual([{ kind: 'geometry', dryRun: true, states: ['NC', 'WA'] }]);
  });

  it('runs every state when --state is not given', async () => {
    const run = bundleDeps({ status: 'unchanged' });
    expect(await main(['bundle'], run.deps)).toBe(0);
    expect(run.calls).toEqual([{ kind: 'full', dryRun: false, states: 'all' }]);
  });

  it('a stopped run on failed checks names them in its line', async () => {
    const run = bundleDeps({
      status: 'stopped',
      reason: 'checks_failed',
      failed: ['template_valid:ZZ'],
    });
    expect(await main(['bundle'], run.deps)).toBe(1);
    expect(events(run.lines, 'bundle.result')[0]?.failed).toEqual(['template_valid:ZZ']);
  });

  it('passes the artifact folder on, with --artifact-all for a complete one', async () => {
    const run = bundleDeps({ status: 'unchanged' });
    const dir = join(tmpdir(), 'bundle-artifact');
    expect(await main(['bundle', '--artifact-dir', dir], run.deps)).toBe(0);
    expect(await main(['bundle', '--artifact-dir', dir, '--artifact-all'], run.deps)).toBe(0);
    expect(run.calls).toEqual([
      { kind: 'full', dryRun: false, states: 'all', artifactDir: dir, artifactAll: false },
      { kind: 'full', dryRun: false, states: 'all', artifactDir: dir, artifactAll: true },
    ]);
  });

  it('refuses --artifact-all without --artifact-dir, and an artifact of a plan', async () => {
    const run = bundleDeps({ status: 'unchanged' });
    expect(await main(['bundle', '--artifact-all'], run.deps)).toBe(2);
    expect(await main(['bundle', '--artifact-dir'], run.deps)).toBe(2);
    expect(
      await main(['bundle', '--plan-out', '/tmp/plan.json', '--artifact-dir', '/tmp/a'], run.deps),
    ).toBe(2);
    expect(run.calls).toEqual([]);
  });

  it('refuses a kind other than full or geometry', async () => {
    const run = bundleDeps({ status: 'unchanged' });
    expect(await main(['bundle', '--kind', 'filings'], run.deps)).toBe(2);
    expect(run.calls).toEqual([]);
  });

  it('passes valid --withhold files and refuses disallowed files or non-full modes', async () => {
    const run = bundleDeps({ status: 'unchanged' });
    expect(await main(['bundle', '--withhold', 'results'], run.deps)).toBe(0);
    expect(run.calls).toEqual([
      { kind: 'full', dryRun: false, states: 'all', withhold: ['results'] },
    ]);

    const rejected = bundleDeps({ status: 'unchanged' });
    for (const args of [
      ['bundle', '--withhold', 'people'],
      ['bundle', '--withhold', 'forms'],
      ['bundle', '--withhold', 'results,forms'],
      ['bundle', '--withhold', 'results,results'],
      ['bundle', '--kind', 'geometry', '--withhold', 'results'],
      ['bundle', '--plan-out', '/tmp/plan.json', '--withhold', 'results'],
    ]) {
      expect(await main(args, rejected.deps), args.join(' ')).toBe(2);
    }
    expect(rejected.calls).toEqual([]);
  });

  it('the bundle command runs derive after deadlines', async () => {
    bucketCalls.memory = true;
    const ran: string[] = [];
    const real = defaultBundleDeps();
    expect(real.stages.s10?.id).toBe('s10-derive');
    const { deps } = fixtureDeps({
      // The deployed loader reads this build's revision, so the writer goes on to the stages.
      runBundle: async (ctx, opts, bundle) => {
        await ctx.bucket.putBytes(
          bucketKeys.loaderInfo(),
          Buffer.from(
            JSON.stringify({
              schema_version: 1,
              schema_revision: bundle.writerRevision,
              updated_at: '2027-03-19T00:00:00.000Z',
            }),
          ),
          'application/json',
        );
        return runBundle(ctx, opts, bundle);
      },
      bundleDeps: () => ({
        ...real,
        runRulesFixtures: () => Promise.resolve({ passed: true, detail: 'exit=0' }),
        templateStates: () => Promise.resolve(['NC', 'WA']),
        runStage: (_ctx, stage, state) => {
          ran.push(`${stage.id}:${state}`);
          return Promise.resolve({ failedChecks: [] });
        },
      }),
    });
    // The empty store holds no stage 1 output, so the writer goes no further than the stages;
    // only their order is looked at here.
    await main(['bundle', '--state', 'NC'], deps).catch(() => 1);
    expect(ran).toEqual(['s03-templates:NC', 's04-expand:NC', 's05-deadlines:NC', 's10-derive:NC']);
  });
});

describe('promote', () => {
  const VERSION = '20270614T090700Z-full';

  it('needs --version and exactly one of --from and --pack', async () => {
    const { deps } = fixtureDeps();
    for (const args of [
      ['--from', '/tmp/a'],
      ['--version', VERSION],
      ['--version', VERSION, '--from', '/tmp/a', '--pack', '/tmp/b'],
      ['--version', VERSION, '--from', '/tmp/a', '--all'],
      ['--version', VERSION, '--all'],
      ['--version', '20270614T090700Z-geometry', '--from', '/tmp/a'],
    ]) {
      expect(await main(['promote', ...args], deps), args.join(' ')).toBe(2);
    }
    expect(bucketCalls.calls).toEqual([]);
  });

  it('a refused promotion exits 1 and leaves no object in the target, its run record included', async () => {
    bucketCalls.memory = true;
    const { deps } = fixtureDeps();
    const empty = await mkdtemp(join(tmpdir(), 'promote-empty-'));
    try {
      expect(await main(['promote', '--version', VERSION, '--from', empty], deps)).toBe(1);
      expect(bucketCalls.made[0]?.keys()).toEqual([]);
      expect(bucketCalls.records).toEqual([]);
      // A pack reads the pipeline's own home, which keeps its run records.
      expect(await main(['promote', '--version', VERSION, '--pack', empty], deps)).toBe(1);
      expect(bucketCalls.records).toHaveLength(1);
    } finally {
      await rm(empty, { recursive: true, force: true });
    }
  });
});

describe('the artifact folder of filings', () => {
  it('needs a value, and a run that publishes', async () => {
    const { deps } = fixtureDeps();
    for (const args of [
      ['filings', '--artifact-dir'],
      ['filings', '--artifact-dir', '/tmp/a', '--no-publish'],
      ['filings', '--artifact-dir', '/tmp/a', '--plan-out', '/tmp/plan.json'],
      ['filings', 'publish', '--run', 'run-one', '--artifact-dir'],
      ['filings', 'publish', '--artifact-dir', '/tmp/a'],
    ]) {
      expect(await main(args, deps), args.join(' ')).toBe(2);
    }
  });
});

describe('derive', () => {
  function deriveDeps(detail: string) {
    const runs: { states: string[]; dryRun: boolean }[] = [];
    const module: StageModule = {
      id: 's10-derive',
      milestone: 11,
      blockingChecks: [],
      states: () => Promise.resolve(['NC', 'ZZ']),
      async run(_ctx, state, opts) {
        runs.push({ states: [state], dryRun: opts.dryRun });
        return {
          files: [await opts.out.writeRows('facts', [])],
          checks: [{ name: 'derive', passed: true, detail }],
          datasets: {},
        };
      },
    };
    return {
      ...fixtureDeps({
        derive: module,
        makeFetcher: () => Promise.reject(new Error('no fetcher')),
      }),
      runs,
    };
  }

  it("a dry run prints each state's files and counts and makes no request", async () => {
    bucketCalls.memory = true;
    const run = deriveDeps('derived_holders=2 term_unknown=0');
    expect(await main(['derive', '--state', 'NC', '--dry-run'], run.deps)).toBe(0);
    expect(run.runs).toEqual([{ states: ['NC'], dryRun: true }]);
    expect(printed).toContain('dry run NC: done; facts 0; derived_holders=2 term_unknown=0');
  });

  it('runs every state without --state and refuses another option', async () => {
    bucketCalls.memory = true;
    const run = deriveDeps('derived_holders=0');
    expect(await main(['derive'], run.deps)).toBe(0);
    expect(run.runs.map((item) => item.states[0])).toEqual(['NC', 'ZZ']);
    expect(await main(['derive', '--plan-out', 'states.json'], run.deps)).toBe(2);
  });
});

describe('the AI commands', () => {
  it('every AI command is registered without a fetcher', async () => {
    expect(AI_COMMAND_NAMES).toEqual(
      expect.arrayContaining(['ai-submit', 'ai-calibrate', 'phrases-draft']),
    );
    for (const name of AI_COMMAND_NAMES) {
      expect(commandNames()).toContain(name);
      const { deps } = fixtureDeps({
        makeFetcher: () => Promise.reject(new Error('an AI command builds no fetcher')),
      });
      expect(await main(aiArgv(name), deps)).toBe(0);
    }
  });

  it('with no key each AI command logs ai.skipped and exits 0 and the bucket is untouched', async () => {
    for (const name of AI_COMMAND_NAMES) {
      const { deps, lines } = fixtureDeps();
      expect(await main(aiArgv(name), deps)).toBe(0);
      expect(events(lines, 'ai.skipped')).toEqual([
        expect.objectContaining({ level: 'warn', command: name, reason: 'no_key' }),
      ]);
      expect(events(lines, 'env.input_missing')).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            variable: 'ANTHROPIC_API_KEY',
            ownerInput: 'OI-anthropic-workspaces',
          }),
        ]),
      );
    }
    expect(bucketCalls.calls).toEqual([]);
  });

  it('ai-submit --urgent without a key skips and exits 0; it takes no value and is given once', async () => {
    const { deps, lines } = fixtureDeps({
      makeFetcher: () => Promise.reject(new Error('ai-submit --urgent builds no fetcher')),
    });
    expect(await main(['ai-submit', '--urgent'], deps)).toBe(0);
    expect(events(lines, 'ai.skipped')).toEqual([
      expect.objectContaining({ level: 'warn', command: 'ai-submit --urgent', reason: 'no_key' }),
    ]);
    expect(bucketCalls.calls).toEqual([]);
    expect(await main(['ai-submit', '--urgent', '--urgent'], deps)).toBe(2);
    expect(await main(['ai-submit', '--urgent', '--kind', 'label'], deps)).toBe(2);
    expect(await main(['ai-calibrate', '--pages', '3', '--urgent'], deps)).toBe(2);
  });

  it('with a key and no budget each AI command exits 2 naming AI_BUDGET_USD', async () => {
    for (const name of AI_COMMAND_NAMES) {
      const { deps, lines } = fixtureDeps({
        loadEnv: (envLog) =>
          loadEnv({ ...FIXTURE_ENV, ANTHROPIC_API_KEY: 'fixture-ai-key' }, envLog),
      });
      expect(await main(aiArgv(name), deps)).toBe(2);
      expect(events(lines, 'env.invalid')).toEqual([
        expect.objectContaining({ level: 'error', variables: ['AI_BUDGET_USD'] }),
      ]);
      expect(lines.map((line) => line.raw).join('\n')).not.toContain('fixture-ai-key');
    }
    expect(bucketCalls.calls).toEqual([]);
  });

  it('a budget above the pipeline share fails the environment with exit 2', async () => {
    const { deps } = fixtureDeps({
      loadEnv: (envLog) =>
        loadEnv(
          { ...FIXTURE_ENV, ANTHROPIC_API_KEY: 'fixture-ai-key', AI_BUDGET_USD: '500.01' },
          envLog,
        ),
    });
    expect(await main(['ai-submit'], deps)).toBe(2);
  });

  it('ai-calibrate refuses --pages 0', async () => {
    const { deps, lines } = fixtureDeps({
      loadEnv: (envLog) =>
        loadEnv(
          { ...FIXTURE_ENV, ANTHROPIC_API_KEY: 'fixture-ai-key', AI_BUDGET_USD: '42' },
          envLog,
        ),
    });
    expect(await main(['ai-calibrate', '--pages', '0'], deps)).toBe(2);
    expect(await main(['ai-calibrate', '--pages', '1001'], deps)).toBe(2);
    expect(events(lines, 'cli.usage')).toHaveLength(2);
    expect(bucketCalls.calls).toEqual([]);
  }, 60_000);
});

describe('ai-forecast', () => {
  it('ai-forecast prints a forecast without a key', async () => {
    bucketCalls.memory = true;
    const bucket = newMemoryBucket();
    await writeQueue(bucket, [
      fixtureEntry({ text_sha256: fixtureSha('one'), est_input_tokens: 10_000 }),
      fixtureEntry({ text_sha256: fixtureSha('one'), pass: 'B', est_input_tokens: 2_000 }),
    ]);
    const keys = bucket.keys();
    bucketCalls.preset = bucket;
    const { deps, lines } = fixtureDeps({
      makeFetcher: () => Promise.reject(new Error('ai-forecast builds no fetcher')),
    });
    expect(await main(['ai-forecast'], deps)).toBe(0);
    const json = printed.filter((line) => line.startsWith('{'));
    expect(json).toHaveLength(1);
    const forecast = JSON.parse(json[0] ?? '') as Record<string, unknown>;
    expect(Object.keys(forecast)).toEqual(
      expect.arrayContaining([
        'entries',
        'estInputTokens',
        'worstCaseMicroUsd',
        'expectedMicroUsd',
        'monthSpentMicroUsd',
        'budgetMicroUsd',
        'monthsToDrain',
        'byState',
        'worstCaseUsd',
        'budgetUsd',
      ]),
    );
    expect(forecast).toMatchObject({
      entries: { A: 1, B: 1 },
      estInputTokens: 12_000,
      worstCaseMicroUsd: 1_125 + 725,
      budgetMicroUsd: AI_SHARE_USD.pipeline * 1_000_000,
      monthsToDrain: 1,
    });
    expect(events(lines, 'ai.skipped')).toEqual([]);
    expect(bucket.keys()).toEqual(keys);
  });

  it('ai-forecast takes no state and no option', async () => {
    const { deps } = fixtureDeps({
      loadEnv: () => {
        throw new Error('a usage error reads no environment');
      },
    });
    expect(await main(['ai-forecast', '--state', 'NC'], deps)).toBe(2);
    expect(await main(['ai-forecast', '--urgent'], deps)).toBe(2);
  });
});

/** A fetcher that records every request and must never be asked for one. */
function recordingFetcher(): { fetcher: PipelineFetcher; requests: FetchRequest[] } {
  const requests: FetchRequest[] = [];
  const refuse = (req: FetchRequest) => {
    requests.push(req);
    return Promise.reject(new Error('no request is made'));
  };
  const fetcher = {
    fetch: refuse,
    download: refuse,
  } as unknown as PipelineFetcher;
  return { fetcher, requests };
}

describe('crawl', () => {
  it('crawl --due --plan-out writes the due states and crawls nothing', async () => {
    bucketCalls.memory = true;
    const { deps } = fixtureDeps({
      makeFetcher: () => Promise.reject(new Error('no fetcher for a plan')),
    });
    const out = join(dir, 'plan.json');
    expect(await main(['crawl', '--state', 'all', '--due', '--plan-out', out], deps)).toBe(0);
    // With no stage 5 output no state has an open window: the weekday's seven or eight states.
    const expected = dueStates(sortedStateCodes(), new Set(), new Date());
    expect(JSON.parse(await readFile(out, 'utf8'))).toEqual({ states: expected });
    expect(expected.length).toBeGreaterThanOrEqual(7);
    expect(bucketCalls.calls.filter((call) => call.startsWith('put'))).toEqual([]);
  });

  it('crawl --state NC --plan-out writes NC on any weekday', async () => {
    const { deps } = fixtureDeps({
      makeFetcher: () => Promise.reject(new Error('no fetcher for a plan')),
    });
    const out = join(dir, 'plan.json');
    expect(await main(['crawl', '--state', 'NC', '--plan-out', out], deps)).toBe(0);
    expect(await readFile(out, 'utf8')).toBe('{"states":["NC"]}\n');
    expect(bucketCalls.calls).toEqual([]);
  });

  it('--budget-minutes 400 is refused', async () => {
    const { deps } = fixtureDeps();
    expect(await main(['crawl', '--state', 'NC', '--crawl-scope', 'invalid'], deps)).toBe(2);
    expect(await main(['crawl', '--state', 'NC', '--budget-minutes', '400'], deps)).toBe(2);
    expect(await main(['crawl', '--state', 'NC', '--budget-minutes', '0'], deps)).toBe(2);
    expect(await main(['crawl', '--state', 'US', '--plan-out', join(dir, 'p.json')], deps)).toBe(2);
    expect(await main(['crawl', '--due', '--due'], deps)).toBe(2);
    expect(await main(['crawl', '--due=yes', '--plan-out', join(dir, 'p.json')], deps)).toBe(2);
    expect(await main(['expand', '--due'], deps)).toBe(2);
    expect(bucketCalls.calls).toEqual([]);
  });

  it('crawl --state NC --dry-run fetches and writes nothing', async () => {
    bucketCalls.memory = true;
    const recording = recordingFetcher();
    const { deps, lines } = fixtureDeps({ makeFetcher: () => Promise.resolve(recording.fetcher) });
    expect(
      await main(
        [
          'crawl',
          '--state',
          'NC',
          '--dry-run',
          '--crawl-scope',
          'registered',
          '--budget-minutes',
          '30',
        ],
        deps,
      ),
    ).toBe(0);
    expect(recording.requests).toEqual([]);
    expect(events(lines, 'crawl.dry_run')).toEqual([
      expect.objectContaining({
        state: 'NC',
        jurisdictions: 0,
        crawlable: 0,
        noOffices: 0,
        calendarPages: 0,
        rosterPages: 0,
      }),
    ]);
    const [bucket] = bucketCalls.made;
    expect(bucket?.keys()).toEqual([]);
    expect([...(bucket?.dryRunCounts() ?? new Map()).keys()]).toEqual([]);
    expect(printed).toEqual([]);
  });
});

describe('phrases-draft', () => {
  it('phrases-draft is registered with its out option', async () => {
    expect(commandNames()).toContain('phrases-draft');
    const { deps } = fixtureDeps();
    expect(await main(['--help'], deps)).toBe(0);
    expect(printed.join('\n')).toContain('  phrases-draft [--out <path>]');
  });

  it('phrases-draft exits 0 without a key and writes nothing', async () => {
    const { deps, lines } = fixtureDeps();
    const out = join(dir, 'phrases-draft.yaml');
    expect(await main(['phrases-draft', '--out', out], deps)).toBe(0);
    expect(existsSync(out)).toBe(false);
    expect(bucketCalls.calls).toEqual([]);
    expect(events(lines, 'ai.skipped')).toEqual([
      expect.objectContaining({ command: 'phrases-draft', reason: 'no_key' }),
    ]);
  });

  it('an out path in a missing folder exits 2 before any request', async () => {
    bucketCalls.memory = true;
    const { deps, lines } = fixtureDeps({
      loadEnv: (envLog) =>
        loadEnv(
          { ...FIXTURE_ENV, ANTHROPIC_API_KEY: 'fixture-ai-key', AI_BUDGET_USD: '42' },
          envLog,
        ),
    });
    const out = join(dir, 'missing', 'phrases-draft.yaml');
    expect(await main(['phrases-draft', '--out', out], deps)).toBe(2);
    expect(await main(['phrases-draft', '--state', 'NC'], deps)).toBe(2);
    expect(await main(['phrases-draft', '--dry-run'], deps)).toBe(2);
    expect(events(lines, 'cli.usage')).toHaveLength(3);
    expect(bucketCalls.calls).toEqual([]);
  }, 60_000);
});

describe('freshness', () => {
  it('freshness --source unknown is a usage error before the environment is read', async () => {
    const errors: string[] = [];
    vi.spyOn(console, 'error').mockImplementation((...parts: unknown[]) => {
      errors.push(parts.map(String).join(' '));
    });
    const { deps } = fixtureDeps({
      loadEnv: () => {
        throw new Error('a usage error reads no environment');
      },
    });
    expect(await main(['freshness', '--source', 'unknown'], deps)).toBe(2);
    expect(errors).toEqual(['freshness: not a read source of data/sources.yaml: unknown']);
    // A forbidden source is in the register but is never read.
    expect(await main(['freshness', '--source', 'boarddocs'], deps)).toBe(2);
    expect(await main(['freshness', '--source', 'Census-GUS'], deps)).toBe(2);
    expect(await main(['freshness', '--out', ''], deps)).toBe(2);
    expect(await main(['freshness', '--check=yes'], deps)).toBe(2);
    expect(await main(['freshness', '--kind', 'full'], deps)).toBe(2);
    expect(bucketCalls.calls).toEqual([]);
  });

  it('freshness writes the day report to the home and to --out, and exits 0 without --check', async () => {
    bucketCalls.memory = true;
    const { deps } = fixtureDeps();
    const out = join(dir, 'report', 'freshness.json');
    expect(await main(['freshness', '--source', 'census-gus', '--out', out], deps)).toBe(0);
    const report = JSON.parse(await readFile(out, 'utf8')) as {
      sources: { id: string; status: string }[];
      families: unknown[];
    };
    expect(report.sources).toEqual([
      expect.objectContaining({ id: 'census-gus', status: 'never_fetched', last_fetch: null }),
    ]);
    expect(report.families).toEqual([]);
    const [bucket] = bucketCalls.made;
    expect(bucket?.keys()).toEqual([
      expect.stringMatching(/^reports\/freshness\/\d{4}-\d{2}-\d{2}\.json$/),
    ]);
    expect(printed.at(-1)).toMatch(/^freshness: 1 sources, 0 stale, 1 never fetched/);
  });

  it('freshness --check fails on a never-fetched source and names it', async () => {
    bucketCalls.memory = true;
    const { deps } = fixtureDeps();
    expect(await main(['freshness', '--check', '--source', 'census-gus'], deps)).toBe(1);
    expect(printed).toContain('never_fetched: census-gus (yearly, last fetch none)');
    // An unscheduled source is printed and never fails.
    printed.length = 0;
    expect(await main(['freshness', '--check', '--source', 'ecfr-time-zones'], deps)).toBe(0);
    expect(printed).toContain('unscheduled: ecfr-time-zones (yearly)');
  });
});

describe('contests', () => {
  /** A stage module that reports the counts of a contests run for each state it is given. */
  function countingStage(): { module: StageModule; states: string[] } {
    const states: string[] = [];
    const module: StageModule = {
      id: 's03-contests',
      milestone: 2,
      blockingChecks: ['inventory_valid'],
      states: () => Promise.resolve(['NC', 'WA']),
      run(_ctx, state) {
        states.push(state);
        return Promise.resolve({
          files: [],
          checks: [
            { name: 'inventory_valid', passed: state !== 'WA', detail: 'rows=0' },
            {
              name: 'contests',
              passed: true,
              detail: `groups=4 placed=3 no_rule=1 unit_not_found=0 unit_ambiguous=0 label_unreadable=0 no_template=0`,
            },
          ],
          datasets: {},
        });
      },
    };
    return { module, states };
  }

  it('contests is registered with its stage', async () => {
    expect(defaultCliDeps().stages.contests.id).toBe('s03-contests');
    const { deps } = fixtureDeps();
    expect(await main(['--help'], deps)).toBe(0);
    expect(printed.join('\n')).toContain('  contests --state <ST[,ST...]|all> [--dry-run]');
  });

  it('contests prints each state with its counts and fails a state whose gate fails', async () => {
    bucketCalls.memory = true;
    const stub = countingStage();
    const { deps } = fixtureDeps({ stages: { ...defaultCliDeps().stages, contests: stub.module } });
    expect(await main(['contests', '--state', 'NC', '--dry-run'], deps)).toBe(0);
    expect(printed).toEqual([
      'dry run contests NC: done; groups=4 placed=3 no_rule=1 unit_not_found=0 unit_ambiguous=0 label_unreadable=0 no_template=0',
    ]);
    printed.length = 0;
    expect(await main(['contests', '--state', 'all'], deps)).toBe(1);
    expect(stub.states).toEqual(['NC', 'NC', 'WA']);
    expect(printed[1]).toBe(
      'contests WA: failed failed=inventory_valid; groups=4 placed=3 no_rule=1 unit_not_found=0 unit_ambiguous=0 label_unreadable=0 no_template=0',
    );
  });

  it('contests without a state, with US or with another flag is a usage error', async () => {
    const stub = countingStage();
    const { deps } = fixtureDeps({
      stages: { ...defaultCliDeps().stages, contests: stub.module },
      loadEnv: () => {
        throw new Error('a usage error reads no environment');
      },
    });
    expect(await main(['contests'], deps)).toBe(2);
    expect(await main(['contests', '--state', 'US'], deps)).toBe(2);
    expect(await main(['contests', '--state', 'NC,US'], deps)).toBe(2);
    expect(await main(['contests', '--state', 'NC', '--part', 'medsl'], deps)).toBe(2);
    expect(stub.states).toEqual([]);
    expect(bucketCalls.calls).toEqual([]);
  }, 60_000);
});

describe('contests-measure', () => {
  it('contests-measure parses its states', async () => {
    bucketCalls.memory = true;
    const { deps } = fixtureDeps();
    expect(await main(['contests-measure', '--state', 'NC,WA'], deps)).toBe(0);
    expect(measureCalls.states).toEqual(['NC', 'WA']);
    expect(printed).toEqual([
      'NC years=2022,2024 contests=5 offices=4',
      'WA years=2022,2024 contests=5 offices=4',
    ]);
    measureCalls.states.length = 0;
    expect(await main(['contests-measure', '--state', 'all', '--dry-run'], deps)).toBe(0);
    expect(measureCalls.states).toEqual(PIPELINE_STATES.map((row) => row.code));
    expect(measureCalls.states).toHaveLength(51);
  });

  it('contests-measure without a state, with US or with another flag is a usage error', async () => {
    const { deps } = fixtureDeps({
      loadEnv: () => {
        throw new Error('a usage error reads no environment');
      },
    });
    expect(await main(['contests-measure'], deps)).toBe(2);
    expect(await main(['contests-measure', '--state', 'US'], deps)).toBe(2);
    expect(await main(['contests-measure', '--state', 'NC,US'], deps)).toBe(2);
    expect(await main(['contests-measure', '--state', 'NC', '--year', '2024'], deps)).toBe(2);
    expect(measureCalls.states).toEqual([]);
    expect(bucketCalls.calls).toEqual([]);
  });

  it('a header error names the state and the column, exits 1 and the other states still run', async () => {
    const errors: string[] = [];
    vi.spyOn(console, 'error').mockImplementation((...parts: unknown[]) => {
      errors.push(parts.map(String).join(' '));
    });
    bucketCalls.memory = true;
    measureCalls.headerErrors.add('NC');
    const { deps } = fixtureDeps();
    expect(await main(['contests-measure', '--state', 'NC,WA'], deps)).toBe(1);
    expect(measureCalls.states).toEqual(['NC', 'WA']);
    expect(errors).toEqual(['NC header: missing jurisdiction_fips']);
    expect(printed).toEqual(['WA years=2022,2024 contests=5 offices=4']);
  });
});

describe('the data files at the start of every command', () => {
  it('a phrase file with an altered seed stops any command with exit 1 naming the power', async () => {
    const copy = join(dir, 'data');
    // The data files' check never reads a `__fixtures__/` folder, so the copy leaves them out.
    await cp(dataDir(), copy, {
      recursive: true,
      filter: (source) => !source.split(sep).includes('__fixtures__'),
    });
    const file = join(copy, 'power-phrases.yaml');
    const text = await readFile(file, 'utf8');
    await writeFile(file, text.replace('who decides sentences', 'who decides the sentences'));
    const errors: string[] = [];
    vi.spyOn(console, 'error').mockImplementation((...parts: unknown[]) => {
      errors.push(parts.map(String).join(' '));
    });
    const { deps } = fixtureDeps({ validateDataFiles: () => validateDataFiles(copy) });
    expect(await main(['--help'], deps)).toBe(1);
    expect(await main(['phrases-draft'], deps)).toBe(1);
    expect(await main(['housekeeping', '--dry-run'], deps)).toBe(1);
    expect(await main(['waves', '--json'], deps)).toBe(1);
    expect(errors).toEqual(
      Array.from({ length: 4 }, () =>
        expect.stringContaining('bail-and-sentencing: the first three phrases are not its seed'),
      ),
    );
    expect(bucketCalls.calls).toEqual([]);
  }, 60_000);
});

describe('coverage and second-pass', () => {
  const noEnv = {
    loadEnv: () => {
      throw new Error('a usage error reads no environment');
    },
  };

  it('coverage without --version, or with a version that is not one, exits 2 before the environment', async () => {
    const { deps } = fixtureDeps(noEnv);
    expect(await main(['coverage'], deps)).toBe(2);
    expect(await main(['coverage', '--version', 'not-a-version'], deps)).toBe(2);
    expect(
      await main(['coverage', '--version', '20990101T000000Z-full', '--kind', 'x'], deps),
    ).toBe(2);
    expect(bucketCalls.calls).toEqual([]);
  });

  it('second-pass with no endpoint prints that it skipped and exits 0', async () => {
    const { deps, lines } = fixtureDeps();
    expect(await main(['second-pass'], deps)).toBe(0);
    expect(printed).toContain('skipped: no endpoint');
    expect(events(lines, 'second_pass.skipped')).toHaveLength(1);
    expect(bucketCalls.calls).toEqual([]);
  });

  it('second-pass exits 2 for an endpoint off this machine, no model or an unknown flag', async () => {
    const { deps } = fixtureDeps();
    expect(
      await main(
        ['second-pass', '--endpoint', 'https://models.example.com/v1', '--model', 'x'],
        deps,
      ),
    ).toBe(2);
    expect(await main(['second-pass', '--endpoint', 'http://127.0.0.1:9/v1'], deps)).toBe(2);
    expect(await main(['second-pass', '--state', 'NC'], deps)).toBe(2);
    expect(await main(['second-pass', '--pages', '3'], deps)).toBe(2);
    expect(printed).not.toContain('skipped: no endpoint');
    expect(bucketCalls.calls).toEqual([]);
  });

  it('second-pass reads LOCAL_LLM_ENDPOINT and LOCAL_LLM_MODEL, and a flag wins over each', async () => {
    const errors: string[] = [];
    vi.spyOn(console, 'error').mockImplementation((...parts: unknown[]) => {
      errors.push(parts.map(String).join(' '));
    });
    const { deps } = fixtureDeps({
      loadEnv: (envLog) =>
        loadEnv({ ...FIXTURE_ENV, LOCAL_LLM_ENDPOINT: 'https://models.example.com/v1' }, envLog),
    });
    // The variable's endpoint is refused as off this machine, so it was read.
    expect(await main(['second-pass', '--model', 'x'], deps)).toBe(2);
    // A local flag in its place gets past the endpoint and stops at the missing model.
    expect(await main(['second-pass', '--endpoint', 'http://localhost:9/v1'], deps)).toBe(2);
    expect(errors).toEqual([
      expect.stringContaining('endpoint_not_local'),
      expect.stringContaining('no_model'),
    ]);
    expect(printed).not.toContain('skipped: no endpoint');
  });
});

describe('field-reports', () => {
  it('another flag, --state or --from without a value is a usage error that exits 2 before the environment', async () => {
    const { deps } = fixtureDeps({
      loadEnv: () => {
        throw new Error('a usage error reads no environment');
      },
    });
    expect(await main(['field-reports', '--state', 'NC'], deps)).toBe(2);
    expect(await main(['field-reports', '--out', 'exports'], deps)).toBe(2);
    expect(await main(['field-reports', '--from'], deps)).toBe(2);
    expect(await main(['field-reports', '--from='], deps)).toBe(2);
    expect(bucketCalls.calls).toEqual([]);
  });

  it('prints the count of every status, one line each, and exits 0', async () => {
    bucketCalls.memory = true;
    const { deps } = fixtureDeps();
    expect(await main(['field-reports'], deps)).toBe(0);
    expect(printed).toEqual([
      'no_link 0',
      'office_unknown 0',
      'field_not_extractable 0',
      'host_not_allowed 0',
      'fetch_waiting 0',
      'fetch_failed 0',
      'queued 0',
      'no_value 0',
      'supported 0',
      'resolved 0',
      'not_supported 0',
    ]);
  });

  it('--from reads a pulled folder, and a folder no pull wrote exits 2', async () => {
    bucketCalls.memory = true;
    const { deps } = fixtureDeps();
    expect(await main(['field-reports', '--from', dir], deps)).toBe(2);
    expect(printed).toEqual([]);
    await writeFile(join(dir, 'pull.json'), '{"format":"citizenrun-field-reports-pull"}');
    expect(await main(['field-reports', '--from', dir], deps)).toBe(0);
    expect(printed[0]).toBe('no_link 0');
  });

  it('an invalid state file exits 1 with its key and is never overwritten', async () => {
    const bucket = newMemoryBucket();
    const key = 'pipeline-state/field-reports/processed.json';
    await bucket.putBytes(key, new TextEncoder().encode('{"version":2}'), 'application/json');
    bucketCalls.memory = true;
    bucketCalls.preset = bucket;
    const errors: string[] = [];
    vi.spyOn(console, 'error').mockImplementation((...parts: unknown[]) => {
      errors.push(parts.map(String).join(' '));
    });
    const { deps } = fixtureDeps();
    expect(await main(['field-reports'], deps)).toBe(1);
    expect(errors).toEqual([`field-reports: FieldReportStateError ${key}`]);
    expect(printed).toEqual([]);
    const kept = await bucket.getBytes(key);
    expect(new TextDecoder().decode(kept ?? new Uint8Array())).toBe('{"version":2}');
  });
});

describe('field-reports pull', () => {
  it('needs --since-days from 1 to 31 and --out, before the environment', async () => {
    const errors: string[] = [];
    vi.spyOn(console, 'error').mockImplementation((...parts: unknown[]) => {
      errors.push(parts.map(String).join(' '));
    });
    const { deps } = fixtureDeps({
      loadEnv: () => {
        throw new Error('a usage error reads no environment');
      },
    });
    for (const days of ['0', '32', '99', '2.5', '02', 'two']) {
      errors.length = 0;
      const args = ['field-reports', 'pull', '--since-days', days, '--out', dir];
      expect(await main(args, deps), days).toBe(2);
      expect(errors[0], days).toContain('--since-days');
    }
    errors.length = 0;
    expect(await main(['field-reports', 'pull', '--out', dir], deps)).toBe(2);
    expect(errors[0]).toContain('--since-days');
    errors.length = 0;
    expect(await main(['field-reports', 'pull', '--since-days', '2'], deps)).toBe(2);
    expect(errors[0]).toContain('--out');
    const valid = ['field-reports', 'pull', '--since-days', '2', '--out', dir];
    expect(await main([...valid, '--from', dir], deps)).toBe(2);
    expect(await main([...valid, '--state', 'NC'], deps)).toBe(2);
    expect(bucketCalls.calls).toEqual([]);
  });

  it('writes the folder, prints one line and leaves nothing in the bucket, its run record included', async () => {
    bucketCalls.memory = true;
    const { deps } = fixtureDeps();
    const args = ['field-reports', 'pull', '--since-days', '2', '--out', dir];
    expect(await main(args, deps)).toBe(0);
    expect(printed).toEqual(['field-reports pull: 0 exports, 0 rows, 0 invalid']);
    expect(existsSync(join(dir, 'pull.json'))).toBe(true);
    expect(bucketCalls.made[0]?.keys()).toEqual([]);
    expect(bucketCalls.records).toEqual([]);
  });

  it('--dry-run writes no file', async () => {
    bucketCalls.memory = true;
    const { deps } = fixtureDeps();
    const args = ['field-reports', 'pull', '--since-days', '7', '--out', dir, '--dry-run'];
    expect(await main(args, deps)).toBe(0);
    expect(printed).toContain('field-reports pull: 0 exports, 0 rows, 0 invalid');
    expect(existsSync(join(dir, 'pull.json'))).toBe(false);
  });

  it("exits 2 on the pipeline's home", async () => {
    const bucket = newMemoryBucket();
    await bucket.putBytes('pipeline-state/hosts.json', new Uint8Array([1]), 'application/json');
    bucketCalls.memory = true;
    bucketCalls.preset = bucket;
    const { deps } = fixtureDeps();
    const args = ['field-reports', 'pull', '--since-days', '2', '--out', dir];
    expect(await main(args, deps)).toBe(2);
    expect(printed).toEqual([]);
    expect(existsSync(join(dir, 'pull.json'))).toBe(false);
  });

  it('field-reports push and fetch validate arguments and round-trip through the home bucket', async () => {
    const { deps: noEnv } = fixtureDeps({
      loadEnv: () => {
        throw new Error('a usage error reads no environment');
      },
    });
    expect(await main(['field-reports', 'push'], noEnv)).toBe(2);
    expect(await main(['field-reports', 'fetch'], noEnv)).toBe(2);
    expect(await main(['money-exports', 'push'], noEnv)).toBe(2);
    expect(await main(['money-exports', 'fetch'], noEnv)).toBe(2);

    // Pull from an empty deployed bucket, push to home, then fetch back.
    bucketCalls.memory = true;
    const { deps } = fixtureDeps();
    expect(await main(['field-reports', 'pull', '--since-days', '2', '--out', dir], deps)).toBe(0);
    const homeBucket = newMemoryBucket();
    bucketCalls.preset = homeBucket;
    expect(await main(['field-reports', 'push', '--from', dir], deps)).toBe(0);
    expect(printed.at(-1)).toBe('field-reports push: 0 exports, 0 rows, 0 invalid, 0 deleted');
    const fetched = join(dir, 'fetched');
    expect(await main(['field-reports', 'fetch', '--out', fetched], deps)).toBe(0);
    expect(printed.at(-1)).toBe('field-reports fetch: present=true exports=0');
    expect(existsSync(join(fetched, 'pull.json'))).toBe(true);

    // money-exports pull leaves no run record in the source bucket; push/fetch round-trip cleanly.
    const prodBucket = newMemoryBucket();
    bucketCalls.preset = prodBucket;
    bucketCalls.records.length = 0;
    const exportsDir = join(dir, 'money-exports');
    expect(await main(['money-exports', 'pull', '--out', exportsDir], deps)).toBe(0);
    expect(bucketCalls.records).toEqual([]);
    bucketCalls.preset = homeBucket;
    expect(await main(['money-exports', 'push', '--from', exportsDir], deps)).toBe(0);
    expect(await main(['money-exports', 'fetch', '--out', join(dir, 'money-fetched')], deps)).toBe(
      0,
    );
  });
});

describe('legistar-discover', () => {
  // The data files are checked by their own tests; skipping the check keeps each call quick.
  const quick = { validateDataFiles: () => Promise.resolve() };

  it('is registered with its options', async () => {
    const { deps } = fixtureDeps(quick);
    expect(await main(['--help'], deps)).toBe(0);
    expect(printed.join('\n')).toContain(
      '  legistar-discover --out <dir> [--resume] [--budget <1-1200>] | legistar-discover --merge --out <dir>',
    );
  });

  it('a usage error exits 2 before the environment is read', async () => {
    const { deps } = fixtureDeps({
      ...quick,
      loadEnv: () => {
        throw new Error('a usage error reads no environment');
      },
      makeFetcher: () => Promise.reject(new Error('a usage error makes no fetcher')),
    });
    const out = join(dir, 'pass');
    for (const argv of [
      ['legistar-discover'],
      ['legistar-discover', '--out', ''],
      ['legistar-discover', '--out', out, '--budget', '0'],
      ['legistar-discover', '--out', out, '--budget', '1201'],
      ['legistar-discover', '--out', out, '--budget', 'many'],
      ['legistar-discover', '--out', out, '--state', 'WA'],
      ['legistar-discover', '--out', out, '--dry-run'],
      ['legistar-discover', '--out', out, '--resume=yes'],
      ['legistar-discover', '--out', out, '--resume', '--resume'],
      ['legistar-discover', '--out', out, '--kind', 'full'],
      ['legistar-discover', '--merge', '--out', out, '--resume'],
      ['legistar-discover', '--merge', '--out', out, '--budget', '10'],
      ['legistar-discover', '--merge'],
    ]) {
      expect(await main(argv, deps)).toBe(2);
    }
    expect(existsSync(out)).toBe(false);
    expect(bucketCalls.calls).toEqual([]);
  });

  it('--merge of a folder with no progress exits 1 and leaves the client list unchanged', async () => {
    const errors: string[] = [];
    vi.spyOn(console, 'error').mockImplementation((...parts: unknown[]) => {
      errors.push(parts.map(String).join(' '));
    });
    const { deps } = fixtureDeps({
      ...quick,
      loadEnv: () => {
        throw new Error('the merge reads no environment');
      },
    });
    const list = join(dataDir(), 'legistar-discovery.yaml');
    const before = await readFile(list, 'utf8');
    expect(await main(['legistar-discover', '--merge', '--out', dir], deps)).toBe(1);
    expect(errors).toEqual(['legistar-discover --merge: no_progress']);
    expect(await readFile(list, 'utf8')).toBe(before);
  });

  it('with no Census listing in the home it exits 1 and makes no request', async () => {
    bucketCalls.memory = true;
    const recording = recordingFetcher();
    const errors: string[] = [];
    vi.spyOn(console, 'error').mockImplementation((...parts: unknown[]) => {
      errors.push(parts.map(String).join(' '));
    });
    const { deps, lines } = fixtureDeps({
      ...quick,
      makeFetcher: () => Promise.resolve(recording.fetcher),
    });
    const out = join(dir, 'pass');
    expect(await main(['legistar-discover', '--out', out, '--budget', '5'], deps)).toBe(1);
    expect(recording.requests).toEqual([]);
    expect(errors).toEqual([
      'legistar-discover: stopped=census_gus_missing pass=none next=0/0 probed=0 clients=0 requests=0',
    ]);
    expect(existsSync(join(out, 'progress.json'))).toBe(false);
    expect(events(lines, 'cli.done')).toEqual([expect.objectContaining({ exitCode: 1 })]);
    // A folder that holds no run has nothing to resume.
    expect(await main(['legistar-discover', '--out', out, '--resume'], deps)).toBe(2);
  });
});

describe('browser-probe', () => {
  // The data files are checked by their own tests; skipping the check keeps each call quick.
  const quick = { validateDataFiles: () => Promise.resolve() };

  /** A fetcher that holds no host forbidden and refuses every request. */
  function refusingFetcher(): { fetcher: PipelineFetcher; requests: string[] } {
    const requests: string[] = [];
    const refuse = (req: FetchRequest) => {
      requests.push(req.url);
      return Promise.reject(new Error('no request is made'));
    };
    const fetcher = {
      fetch: refuse,
      download: refuse,
      isForbidden: () => false,
      userAgent: 'fixture-agent',
      close: () => Promise.resolve(),
    } as unknown as PipelineFetcher;
    return { fetcher, requests };
  }

  it('is registered with its options', async () => {
    const { deps } = fixtureDeps(quick);
    expect(await main(['--help'], deps)).toBe(0);
    expect(printed.join('\n')).toContain(
      '  browser-probe (--hosts <h,h> | --from-register) [--capture <url> [--local-out <dir>]] [--out <path>]',
    );
  });

  it('a usage error exits 2 before the environment is read', async () => {
    const { deps } = fixtureDeps({
      ...quick,
      loadEnv: () => {
        throw new Error('a usage error reads no environment');
      },
      makeFetcher: () => Promise.reject(new Error('a usage error makes no fetcher')),
    });
    const out = join(dir, 'probe.json');
    for (const argv of [
      ['browser-probe'],
      ['browser-probe', '--out', out],
      ['browser-probe', '--hosts', 'a.example', '--from-register'],
      ['browser-probe', '--hosts', 'a.example/path'],
      ['browser-probe', '--hosts', 'https://a.example'],
      ['browser-probe', '--from-register=yes'],
      ['browser-probe', '--from-register', '--from-register'],
      ['browser-probe', '--from-register', 'a.example'],
      ['browser-probe', '--hosts', 'a.example', '--state', 'NC'],
      ['browser-probe', '--hosts', 'a.example', '--dry-run'],
      ['browser-probe', '--hosts', 'a.example', '--local-out', dir],
      ['browser-probe', '--hosts', 'a.example', '--capture', 'https://a.example/'],
      ['browser-probe', '--capture', 'http://a.example/'],
      ['browser-probe', '--capture', 'not a url'],
      ['browser-probe', '--capture', 'https://a.example/', '--out', out],
      ['browser-probe', '--from-register', '--kind', 'full'],
    ]) {
      expect(await main(argv, deps), argv.join(' ')).toBe(2);
    }
    expect(existsSync(out)).toBe(false);
    expect(bucketCalls.calls).toEqual([]);
  });

  it('a host whose register row is link_only is skipped:terms with no request and no browser', async () => {
    bucketCalls.memory = true;
    const refusing = refusingFetcher();
    const { deps, lines } = fixtureDeps({
      ...quick,
      makeFetcher: () => Promise.resolve(refusing.fetcher),
    });
    const out = join(dir, 'probe.json');
    vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    expect(
      await main(['browser-probe', '--hosts', 'WWW.OpenSecrets.org', '--out', out], deps),
    ).toBe(0);
    expect(refusing.requests).toEqual([]);
    const report = JSON.parse(await readFile(out, 'utf8')) as {
      runner: boolean;
      hosts: unknown[];
    };
    expect(report.runner).toBe(false);
    expect(report.hosts).toEqual([
      {
        host: 'www.opensecrets.org',
        http: 'skipped:terms',
        browser: 'skipped:terms',
        text_chars: null,
        has_form: null,
        has_table: null,
      },
    ]);
    const [bucket] = bucketCalls.made;
    expect(bucket?.keys().filter((key) => key.startsWith('pipeline-state/browser/probe/'))).toEqual(
      [expect.stringMatching(/^pipeline-state\/browser\/probe\/\d{4}-\d{2}-\d{2}\.json$/)],
    );
    expect(events(lines, 'browser_probe.host')).toEqual([
      expect.objectContaining({
        host: 'www.opensecrets.org',
        http: 'skipped:terms',
        browser: 'skipped:terms',
      }),
    ]);
  });
});

describe('collect-local', () => {
  // The data files are checked by their own tests; skipping the check keeps each call quick.
  const quick = { validateDataFiles: () => Promise.resolve() };

  /** A fetcher that refuses every request; the recorded run never makes one. */
  const refusingFetcher = {
    fetch: () => Promise.reject(new Error('no request is made')),
    download: () => Promise.reject(new Error('no request is made')),
    isForbidden: () => false,
    userAgent: 'fixture-agent',
    close: () => Promise.resolve(),
  } as unknown as PipelineFetcher;

  /** The deps with a run that records what each command handed it. */
  function recordingDeps(env: Readonly<Record<string, string>> = FIXTURE_ENV) {
    const calls: CollectLocalArgs[] = [];
    const fetchers: PipelineFetcher[] = [];
    const made = fixtureDeps({
      ...quick,
      loadEnv: (envLog) => loadEnv(env, envLog),
      makeFetcher: () => Promise.resolve(refusingFetcher),
      collectLocal: (_ctx, local, fetcher) => {
        calls.push(local);
        fetchers.push(fetcher);
        return Promise.resolve(0);
      },
    });
    return { ...made, calls, fetchers };
  }

  it("runs every collect recipe through the owner's window, with the folder from OWNER_SAVES_DIR", () => {
    const ctx = { env: { OWNER_SAVES_DIR: '/owner/saves' } } as unknown as RunContext;
    const opts = collectLocalRepoOptions(
      ctx,
      { state: null, item: 'zz-fixture-item', source: null },
      refusingFetcher,
      {
        items: [],
        sources: [],
        snapshots: [],
        browser: () => Promise.reject(new Error('no form session here')),
      },
    );
    expect(opts.recipes).toBe(COLLECT_RECIPES);
    expect(opts.dir).toBe('/owner/saves');
    expect(opts.item).toBe('zz-fixture-item');
    // Ohio's check saves the window's page; New Hampshire's export keeps its dataset editions.
    const bySource = new Map(COLLECT_RECIPES.map((recipe) => [recipe.sourceId, recipe] as const));
    expect(bySource.get('oh-cfs')).toMatchObject({ kind: 'check' });
    expect(bySource.get('nh-cfs')).toMatchObject({ sink: 'dataset' });
  });

  it('is registered with its options, and fetch --hosts blocked stays as its alias', async () => {
    const { deps } = fixtureDeps(quick);
    expect(await main(['--help'], deps)).toBe(0);
    const help = printed.join('\n');
    expect(help).toContain('  collect-local [--state <ST>] [--item <id>] [--source <id>]');
    expect(help).toContain('  fetch --hosts blocked [--state <ST>]');
  });

  it('fetch --hosts blocked runs the same code as collect-local', async () => {
    bucketCalls.memory = true;
    const { deps, calls, fetchers } = recordingDeps();
    expect(await main(['fetch', '--hosts', 'blocked', '--state', 'NC'], deps)).toBe(0);
    expect(await main(['collect-local', '--state', 'NC'], deps)).toBe(0);
    expect(await main(['fetch', '--hosts', 'blocked'], deps)).toBe(0);
    expect(await main(['collect-local'], deps)).toBe(0);
    expect(await main(['fetch', '--hosts', 'blocked', '--state', 'all'], deps)).toBe(0);
    expect(calls).toEqual([
      { state: 'NC', item: null, source: null },
      { state: 'NC', item: null, source: null },
      { state: null, item: null, source: null },
      { state: null, item: null, source: null },
      { state: null, item: null, source: null },
    ]);
    expect(fetchers.every((fetcher) => fetcher === refusingFetcher)).toBe(true);
  });

  it('hands on --item and --source', async () => {
    bucketCalls.memory = true;
    const { deps, calls } = recordingDeps();
    expect(await main(['collect-local', '--item', 'zz-fixture-item'], deps)).toBe(0);
    expect(
      await main(['collect-local', '--source', 'zz-fixture-source', '--state', 'OH'], deps),
    ).toBe(0);
    expect(calls).toEqual([
      { state: null, item: 'zz-fixture-item', source: null },
      { state: 'OH', item: null, source: 'zz-fixture-source' },
    ]);
  });

  it('a usage error exits 2 before the environment is read', async () => {
    const { deps, calls } = recordingDeps();
    const strict = {
      ...deps,
      loadEnv: () => {
        throw new Error('a usage error reads no environment');
      },
      makeFetcher: () => Promise.reject(new Error('a usage error makes no fetcher')),
    };
    for (const argv of [
      ['collect-local', '--item', 'zz-a', '--source', 'zz-b'],
      ['collect-local', '--item', 'Not_An_Id'],
      ['collect-local', '--state', 'all'],
      ['collect-local', '--state', 'NC,WA'],
      ['collect-local', '--dry-run'],
      ['collect-local', '--hosts', 'blocked'],
      ['fetch'],
      ['fetch', '--hosts', 'all'],
      ['fetch', '--hosts', 'blocked', '--item', 'zz-a'],
      ['fetch', '--hosts', 'blocked', '--state', 'NC,WA'],
    ]) {
      expect(await main(argv, strict), argv.join(' ')).toBe(2);
    }
    expect(calls).toEqual([]);
    expect(bucketCalls.calls).toEqual([]);
  });

  it('in CI both names exit 2 with collect_local.ci_refused and run nothing', async () => {
    bucketCalls.memory = true;
    const { deps, calls, lines } = recordingDeps({ ...FIXTURE_ENV, CI: 'true' });
    expect(await main(['collect-local'], deps)).toBe(2);
    expect(await main(['fetch', '--hosts', 'blocked'], deps)).toBe(2);
    expect(calls).toEqual([]);
    expect(events(lines, 'collect_local.ci_refused')).toHaveLength(2);
  });
});

describe('collect', () => {
  // The data files are checked by their own tests; skipping the check keeps each call quick.
  const quick = { validateDataFiles: () => Promise.resolve() };

  /** A fixture register: two `browser` pages on two hosts, and one http page that is not planned. */
  function fixtureRows(): SourceEntry[] {
    const row = (id: string, url: string, state: string, browser: boolean) =>
      SourceEntrySchema.parse({
        id,
        kind: 'adapter',
        name: `Fixture ${id}`,
        publisher: 'Fixture publisher',
        url,
        terms_url: null,
        terms_read_on: null,
        basis: 'fixture row',
        licence_spdx: null,
        attribution: null,
        robots_checked_on: null,
        ci_status: 'reachable',
        notes: null,
        state,
        // A browser page is rendered only once its terms are read (ruling R2).
        ...(browser
          ? {
              terms_read_on: '2026-12-09',
              mode: 'browser',
              mode_reason: 'script_rendered',
              mode_checked_on: '2026-12-09',
            }
          : {}),
      });
    return [
      row('zz-nc-page', 'https://nc.example.test/board', 'NC', true),
      row('zz-wa-page', 'https://wa.example.test/board', 'WA', true),
      row('zz-plain', 'https://plain.example.test/', 'NC', false),
    ];
  }

  /** A fetcher that refuses every request; with no browser in the job, none is made. */
  const refusingFetcher = {
    fetch: () => Promise.reject(new Error('no request is made')),
    download: () => Promise.reject(new Error('no request is made')),
    stream: () => Promise.reject(new Error('no request is made')),
    isForbidden: () => false,
    userAgent: 'fixture-agent',
    close: () => Promise.resolve(),
  } as unknown as PipelineFetcher;

  function collectDeps() {
    return fixtureDeps({
      ...quick,
      collectSources: () => Promise.resolve(fixtureRows()),
      makeFetcher: () => Promise.resolve(refusingFetcher),
    });
  }

  it('is registered with its options', async () => {
    const { deps } = fixtureDeps(quick);
    expect(await main(['--help'], deps)).toBe(0);
    expect(printed.join('\n')).toContain(
      '  collect [--state <ST,ST|all>] [--source <id>] [--plan-out <path>] [--shard <n>] [--dry-run]',
    );
  });

  it('a usage error exits 2 before the environment is read', async () => {
    const { deps } = fixtureDeps({
      ...quick,
      loadEnv: () => {
        throw new Error('a usage error reads no environment');
      },
      makeFetcher: () => Promise.reject(new Error('a usage error makes no fetcher')),
    });
    const out = join(dir, 'plan.json');
    for (const argv of [
      ['collect', '--shard', '20'],
      ['collect', '--shard', 'one'],
      ['collect', '--shard', '0', '--plan-out', out],
      ['collect', '--shard', '0', '--state', 'NC'],
      ['collect', '--shard', '0', '--source', 'zz-nc-page'],
      ['collect', '--source', 'Not_An_Id'],
      ['collect', '--kind', 'full'],
    ]) {
      expect(await main(argv, deps), argv.join(' ')).toBe(2);
    }
    expect(existsSync(out)).toBe(false);
    expect(bucketCalls.calls).toEqual([]);
  });

  it('--plan-out writes the shards to the file and to the run plan, and collects nothing', async () => {
    bucketCalls.memory = true;
    // A browser page whose terms are not read yet: left out, and counted as terms_unread.
    const unread = SourceEntrySchema.parse({
      ...fixtureRows()[0],
      id: 'zz-unread-page',
      url: 'https://unread.example.test/board',
      terms_read_on: null,
    });
    const { deps } = fixtureDeps({
      ...quick,
      collectSources: () => Promise.resolve([...fixtureRows(), unread]),
      makeFetcher: () => Promise.reject(new Error('planning makes no fetcher')),
    });
    const out = join(dir, 'plan.json');
    expect(await main(['collect', '--state', 'all', '--plan-out', out], deps)).toBe(0);
    expect(JSON.parse(await readFile(out, 'utf8'))).toEqual({
      shards: [['zz-nc-page'], ['zz-wa-page']],
    });
    expect(printed).toContain('shards=2 sources=2');
    expect(printed).toContain('dropped local_only=0 terms_forbid=0 terms_unread=1 not_planned=1');
    const [bucket] = bucketCalls.made;
    expect(bucket?.keys().filter((key) => key.startsWith('pipeline-state/browser/'))).toEqual([
      expect.stringMatching(/^pipeline-state\/browser\/collect-plans\/[A-Za-z0-9-]+\.json$/),
    ]);
    expect(await main(['collect', '--state', 'WA', '--plan-out', out], deps)).toBe(0);
    expect(JSON.parse(await readFile(out, 'utf8'))).toEqual({ shards: [['zz-wa-page']] });
  });

  it('--dry-run prints the shards and makes no request', async () => {
    bucketCalls.memory = true;
    const { deps } = fixtureDeps({
      ...quick,
      collectSources: () => Promise.resolve(fixtureRows()),
      makeFetcher: () => Promise.reject(new Error('a dry run makes no fetcher')),
    });
    expect(await main(['collect', '--dry-run'], deps)).toBe(0);
    expect(printed).toEqual(['shard 0: zz-nc-page', 'shard 1: zz-wa-page']);
    printed.length = 0;
    expect(await main(['collect', '--shard', '1', '--dry-run'], deps)).toBe(0);
    expect(printed).toEqual(['shard 1: zz-wa-page']);
  });

  it('a shard of a plan that has none exits 1', async () => {
    bucketCalls.memory = true;
    const { deps } = collectDeps();
    expect(await main(['collect', '--shard', '5'], deps)).toBe(1);
  });

  it('runs a shard and records its outcomes; a job with no browser gives needs_browser', async () => {
    bucketCalls.memory = true;
    const { deps, lines } = collectDeps();
    expect(await main(['collect', '--shard', '0'], deps)).toBe(0);
    expect(printed).toContain(
      'collect: sources=1 saved=0 unchanged=0 challenge=0 disallowed=1 not_enabled=0 error=0',
    );
    expect(events(lines, 'collect.source')).toEqual([
      expect.objectContaining({
        source: 'zz-nc-page',
        result: 'disallowed',
        reason: 'needs_browser',
      }),
    ]);
    const record = bucketCalls.records.at(-1)?.record as { counts: Record<string, number> };
    expect(record.counts).toMatchObject({ collect_disallowed: 1, collect_saved: 0 });
  });
});

describe('coverage-diff', () => {
  const quick = { validateDataFiles: () => Promise.resolve() };

  it('is registered with its options', async () => {
    const { deps } = fixtureDeps(quick);
    expect(await main(['--help'], deps)).toBe(0);
    expect(printed.join('\n')).toContain(
      '  coverage-diff --before <version> --after <version> [--out <path>]',
    );
  });

  it('a usage error exits 2 before the environment is read', async () => {
    const { deps } = fixtureDeps({
      ...quick,
      loadEnv: () => {
        throw new Error('a usage error reads no environment');
      },
    });
    for (const argv of [
      ['coverage-diff'],
      ['coverage-diff', '--before', '20261201T020000Z-full'],
      ['coverage-diff', '--before', '../x', '--after', '20261208T020000Z-full'],
      [
        'coverage-diff',
        '--before',
        '20261201T020000Z-full',
        '--after',
        '20261208T020000Z-full',
        '--state',
        'NC',
      ],
      [
        'coverage-diff',
        '--before',
        '20261201T020000Z-full',
        '--after',
        '20261208T020000Z-full',
        '--kind',
        'x',
      ],
    ]) {
      expect(await main(argv, deps), argv.join(' ')).toBe(2);
    }
    expect(bucketCalls.calls).toEqual([]);
  });

  it('a report the home does not hold exits 1 and writes nothing', async () => {
    bucketCalls.memory = true;
    const { deps } = fixtureDeps(quick);
    const out = join(dir, 'diff.json');
    expect(
      await main(
        [
          'coverage-diff',
          '--before',
          '20261201T020000Z-full',
          '--after',
          '20261208T020000Z-full',
          '--out',
          out,
        ],
        deps,
      ),
    ).toBe(1);
    expect(existsSync(out)).toBe(false);
    const [bucket] = bucketCalls.made;
    expect(bucket?.keys().filter((key) => key.startsWith('reports/coverage-diff/'))).toEqual([]);
  });
});

describe('office-coverage', () => {
  const quick = { validateDataFiles: () => Promise.resolve() };

  it('is registered with its options', async () => {
    const { deps } = fixtureDeps(quick);
    expect(await main(['--help'], deps)).toBe(0);
    expect(printed.join('\n')).toContain(
      '  office-coverage --full <version|latest> --state <ST,ST>',
    );
  });

  it('a usage error exits 2 before the environment is read: an empty or all scope is never all', async () => {
    const { deps } = fixtureDeps({
      ...quick,
      loadEnv: () => {
        throw new Error('a usage error reads no environment');
      },
    });
    const full = ['--full', '20270301T120000Z-full'];
    for (const argv of [
      ['office-coverage', ...full],
      ['office-coverage', ...full, '--state', 'all'],
      ['office-coverage', ...full, '--state', 'US'],
      ['office-coverage', '--state', 'KY'],
      ['office-coverage', '--full', '20270301T120000Z-filings', '--state', 'KY'],
      ['office-coverage', ...full, '--state', 'KY', '--records', 'latest'],
      ['office-coverage', ...full, '--state', 'KY', '--money', '20270301T120000Z-records'],
      ['office-coverage', ...full, '--state', 'KY', '--as-of', '2027-03-01'],
      ['office-coverage', ...full, '--state', 'KY', '--baseline', '../x'],
      ['office-coverage', ...full, '--state', 'KY', '--jurisdictions', 'a,,b'],
      ['office-coverage', ...full, '--state', 'KY', '--kind', 'x'],
    ]) {
      expect(await main(argv, deps), argv.join(' ')).toBe(2);
    }
    expect(bucketCalls.calls).toEqual([]);
  });

  it('an edition the home does not hold exits 1 with an incomplete report and no other write', async () => {
    bucketCalls.memory = true;
    const { deps } = fixtureDeps(quick);
    expect(
      await main(['office-coverage', '--full', '20270301T120000Z-full', '--state', 'KY,WA'], deps),
    ).toBe(1);
    const [bucket] = bucketCalls.made;
    const written = bucket?.keys() ?? [];
    expect(written.filter((key) => key.startsWith('reports/office-coverage/'))).toHaveLength(3);
    expect(
      written.filter(
        (key) => !key.startsWith('reports/office-coverage/') && !key.startsWith('reports/runs/'),
      ),
    ).toEqual([]);
    expect(printed.join('\n')).toContain('KY incomplete full:manifest:manifest_missing');
  });
});

describe('local-bodies', () => {
  const quick = { validateDataFiles: () => Promise.resolve() };

  it('is registered with its options', async () => {
    const { deps } = fixtureDeps(quick);
    expect(await main(['--help'], deps)).toBe(0);
    expect(printed.join('\n')).toContain('  local-bodies --state <ST[,ST...]|all> [--dry-run]');
    expect(defaultCliDeps().stages['local-bodies'].id).toBe('s09-local');
  });

  it('a usage error exits 2 before the environment is read', async () => {
    const { deps } = fixtureDeps({
      ...quick,
      loadEnv: () => {
        throw new Error('a usage error reads no environment');
      },
      makeFetcher: () => Promise.reject(new Error('a usage error makes no fetcher')),
    });
    for (const argv of [
      ['local-bodies'],
      ['local-bodies', '--dry-run'],
      ['local-bodies', '--state', 'US'],
      ['local-bodies', '--state', 'WA,US'],
      ['local-bodies', '--state', 'WA', '--legistar-budget', '0'],
      ['local-bodies', '--state', 'WA', '--legistar-budget', '701'],
      ['local-bodies', '--state', 'WA', '--budget', '10'],
      ['local-bodies', '--state', 'WA', '--charters-only', 'yes'],
      ['local-bodies', '--state', 'WA', '--charters-only', '--plan-out', 'x.json'],
      ['local-bodies', '--state', 'WA', '--charters-only', '--legistar-budget', '1'],
    ]) {
      expect(await main(argv, deps)).toBe(2);
    }
    expect(bucketCalls.calls).toEqual([]);
  });

  it('keeps the charter-only run separate from all six roster outputs', async () => {
    bucketCalls.memory = true;
    const recording = recordingFetcher();
    const { deps } = fixtureDeps({
      ...quick,
      makeFetcher: () => Promise.resolve(recording.fetcher),
    });
    expect(
      await main(['local-bodies', '--state', 'WA', '--charters-only', '--dry-run'], deps),
    ).toBe(0);
    expect(recording.requests).toEqual([]);
    expect(bucketCalls.calls.filter((call) => call.startsWith('put'))).toEqual([]);
  });

  it('a dry run of one state prints the counts and keeps no state', async () => {
    bucketCalls.memory = true;
    const recording = recordingFetcher();
    const { deps } = fixtureDeps({
      ...quick,
      makeFetcher: () => Promise.resolve(recording.fetcher),
    });
    expect(await main(['local-bodies', '--state', 'WA', '--dry-run'], deps)).toBe(0);
    expect(printed).toContain(
      'dry run WA: done; people 0, person_aliases 0, officeholders 0, facts 0, vacancies 0, assets 0',
    );
    // The committed client list grows as discovery runs, so the client count is not fixed here.
    expect(printed).toContainEqual(
      expect.stringMatching(
        /^local-bodies: clients=\d+ clients_read=0 holders_legistar=0 holders_wikidata=0 holders_both=0 holder_conflict=0 seat_unknown=0 no_office=0 vacancy_statements=0 meeting_times=0 photos=0 requests_legistar=0$/,
      ),
    );
    // With no stage 4 output for the state there is no office to ask about, so no client is read.
    expect(recording.requests).toEqual([]);
    // Only the runner's output parts are streamed; no state, meta or report is written.
    expect(bucketCalls.calls.filter((call) => call.startsWith('put'))).toEqual(
      Array.from({ length: 6 }, () => 'putStream'),
    );
  });
});

describe('the run record', () => {
  const RECORD_KEY = /^reports\/runs\/\d{4}-\d{2}-\d{2}\/[0-9a-f-]{36}\.json$/;

  function records() {
    return bucketCalls.records.map(({ key, record }) => ({
      key,
      record: RunRecordSchema.parse(record),
    }));
  }

  it('help writes no record', async () => {
    const { deps } = fixtureDeps();
    expect(await main(['--help'], deps)).toBe(0);
    expect(await main(['no-such-command'], deps)).toBe(2);
    expect(await main(['crawl', '--due', '--due'], deps)).toBe(2);
    expect(await main(['crawl', '--state', 'NC', '--dry-run=yes'], deps)).toBe(2);
    expect(bucketCalls.records).toEqual([]);
    expect(bucketCalls.made).toEqual([]);
  });

  it('a run writes one record of its command and scope, and a dry run writes none', async () => {
    const { deps } = fixtureDeps({
      makeFetcher: () => Promise.reject(new Error('no fetcher for a plan')),
    });
    const out = join(dir, 'plan.json');
    expect(await main(['crawl', '--state', 'NC', '--plan-out', out], deps)).toBe(0);
    const [only, ...rest] = records();
    expect(rest).toEqual([]);
    expect(only?.key).toMatch(RECORD_KEY);
    expect(only?.key).toContain(`reports/runs/${new Date().toISOString().slice(0, 10)}/`);
    expect(only?.record).toMatchObject({
      command: 'crawl',
      scope: 'state NC',
      trigger: 'hand',
      workflow: null,
      job: null,
      exit_code: 0,
      outcome: 'success',
      error_class: null,
    });
    // The output path is an argument the record never holds.
    expect(JSON.stringify(only?.record)).not.toContain(dir);

    bucketCalls.records.length = 0;
    bucketCalls.memory = true;
    expect(await main(['freshness', '--source', 'census-gus', '--dry-run'], deps)).toBe(0);
    expect(bucketCalls.records).toEqual([]);
    // Only the day's freshness report is counted as a planned write.
    expect(printed).toContainEqual(
      expect.stringMatching(/^dry run reports\/: 1 objects, \d+ bytes$/),
    );
  });

  it("a stage run's record counts its states and takes the workflow's file and job", async () => {
    bucketCalls.memory = true;
    const failing: StageModule = {
      id: 's03-contests',
      milestone: 2,
      blockingChecks: ['inventory_valid'],
      states: () => Promise.resolve(['NC', 'WA']),
      run: (_ctx, state) =>
        Promise.resolve({
          files: [],
          checks: [{ name: 'inventory_valid', passed: state === 'NC', detail: 'groups=1' }],
          datasets: {},
        }),
    };
    const { deps } = fixtureDeps({
      stages: { ...defaultCliDeps().stages, contests: failing },
      loadEnv: (envLog) =>
        loadEnv(
          {
            ...FIXTURE_ENV,
            GITHUB_WORKFLOW_REF:
              'fixture-owner/fixture-repo/.github/workflows/pipeline-contests.yml@refs/heads/main',
            GITHUB_JOB: 'contests',
            GITHUB_EVENT_NAME: 'schedule',
            PIPELINE_RUN_ID: '123456-1',
          },
          envLog,
        ),
    });
    expect(await main(['contests', '--state', 'all'], deps)).toBe(1);
    expect(records().map(({ record }) => record)).toEqual([
      expect.objectContaining({
        run_id: '123456-1',
        workflow: 'pipeline-contests.yml',
        job: 'contests',
        trigger: 'schedule',
        command: 'contests',
        scope: 'state all',
        exit_code: 1,
        outcome: 'failure',
        counts: { rows_written: 0, states_done: 1, states_failed: 1 },
      }),
    ]);
    expect(JSON.stringify(bucketCalls.records)).not.toContain('fixture-owner');
  });

  it('a command that throws leaves a failure record with its class and still throws', async () => {
    class FixtureBundleError extends Error {
      override readonly name = 'FixtureBundleError';
    }
    const { deps } = fixtureDeps({
      runBundle: () => Promise.reject(new FixtureBundleError('fixture detail')),
    });
    await expect(main(['bundle'], deps)).rejects.toBeInstanceOf(FixtureBundleError);
    expect(records().map(({ record }) => record)).toEqual([
      expect.objectContaining({
        command: 'bundle',
        exit_code: 1,
        outcome: 'failure',
        error_class: 'FixtureBundleError',
      }),
    ]);
    expect(JSON.stringify(bucketCalls.records)).not.toContain('fixture detail');
  });

  it('a failed record write is logged and leaves the exit code', async () => {
    bucketCalls.failRecords = true;
    const stopped = fixtureDeps({
      runBundle: () => Promise.resolve({ status: 'stopped', reason: 'loader_missing', failed: [] }),
    });
    expect(await main(['bundle'], stopped.deps)).toBe(1);
    const run = fixtureDeps({
      makeFetcher: () => Promise.reject(new Error('no fetcher for a plan')),
    });
    expect(
      await main(['crawl', '--state', 'NC', '--plan-out', join(dir, 'p.json')], run.deps),
    ).toBe(0);
    for (const lines of [stopped.lines, run.lines]) {
      expect(events(lines, 'run_record.write_failed')).toEqual([
        expect.objectContaining({ level: 'warn', errorClass: 'Error' }),
      ]);
      expect(events(lines, 'cli.done')).toHaveLength(1);
    }
    expect(bucketCalls.records).toEqual([]);
  });
});

describe('the records ingest commands', () => {
  /** Both ingest stages as stubs that record each state they run and the options they were made with. */
  function recordsStubs() {
    const made: OpenstatesStageOptions[] = [];
    const ran: string[] = [];
    const stub = (id: 's13-records-congress' | 's13-records-openstates'): StageModule => ({
      id,
      milestone: 15,
      blockingChecks: [],
      states: () => Promise.resolve([]),
      run(_ctx, state) {
        ran.push(`${id}:${state}`);
        return Promise.resolve({ files: [], checks: [], datasets: {} });
      },
    });
    const recordsStages = (opts: OpenstatesStageOptions) => {
      made.push(opts);
      return { congress: stub('s13-records-congress'), openstates: stub('s13-records-openstates') };
    };
    return { made, ran, recordsStages };
  }

  it('records-openstates without --state exits 2', async () => {
    const stubs = recordsStubs();
    const { deps } = fixtureDeps({ recordsStages: stubs.recordsStages });
    expect(await main(['records-openstates'], deps)).toBe(2);
    expect(await main(['records-openstates', '--dry-run'], deps)).toBe(2);
    expect(stubs.ran).toEqual([]);
  });

  it('--from-restore without --month exits 2', async () => {
    const stubs = recordsStubs();
    const { deps, lines } = fixtureDeps({ recordsStages: stubs.recordsStages });
    expect(await main(['records-openstates', '--state', 'NC', '--from-restore', dir], deps)).toBe(
      2,
    );
    expect(events(lines, 'cli.missing_month')).toHaveLength(1);
    // A month that is not YYYY-MM, or a month without --from-restore, is a usage error.
    expect(
      await main(
        ['records-openstates', '--state', 'NC', '--from-restore', dir, '--month', '2026-13'],
        deps,
      ),
    ).toBe(2);
    expect(await main(['records-openstates', '--state', 'NC', '--month', '2026-11'], deps)).toBe(2);
    expect(stubs.ran).toEqual([]);
  });

  it('an unknown state exits 2 with cli.bad_state', async () => {
    const stubs = recordsStubs();
    const { deps, lines } = fixtureDeps({ recordsStages: stubs.recordsStages });
    expect(await main(['records-openstates', '--state', 'ZZ'], deps)).toBe(2);
    expect(await main(['records-openstates', '--state=NC,PR', '--dry-run'], deps)).toBe(2);
    expect(await main(['records-openstates', '--state', 'all'], deps)).toBe(2);
    expect(events(lines, 'cli.bad_state')).toHaveLength(3);
    expect(stubs.ran).toEqual([]);
  });

  it('records-congress is listed in the usage text', async () => {
    const { deps } = fixtureDeps();
    expect(await main(['--help'], deps)).toBe(0);
    const help = printed.join('\n');
    expect(help).toContain('  records-congress [--today] [--dry-run]\n');
    expect(help).toContain(
      '  records-openstates --state <ST,ST|pilots> [--from-restore <dir> --month <YYYY-MM>] [--dry-run] [--plan-out <path>], or records-openstates --daily --state <ST> [--dry-run]',
    );
    expect(help).toContain('  records-daily-plan\n');
    expect(help).toContain(
      '  records-minutes --state <ST,ST|all> [--dry-run], or records-minutes --discover --state <ST,ST|all> [--max-units <n>] [--dry-run]\n',
    );
    expect(help).toContain(
      '  records-local --state <ST,ST|all> [--with-discovery] [--dry-run], records-local --plan, records-local --daily [--dry-run], records-local --socrata-catalog [--dry-run], records-local --discover --out <dir> [--names-file <path>], or records-local --intake --client <slug> --out <dir> [--save-fixtures]\n',
    );
  });

  it('--state pilots --plan-out writes the configured Open States states in sort order', async () => {
    const expectedStates = [
      'NC',
      'WA',
      'TX',
      'LA',
      'VA',
      'AL',
      'AK',
      'AZ',
      'AR',
      'CA',
      'CO',
      'CT',
      'DE',
      'DC',
      'FL',
      'GA',
      'HI',
      'IA',
      'ID',
      'IL',
      'IN',
      'KS',
      'KY',
      'MA',
      'MD',
      'ME',
      'MI',
      'MN',
      'MO',
      'MS',
      'MT',
      'ND',
      'NE',
      'NH',
      'NJ',
      'NM',
      'NV',
      'NY',
      'OH',
      'OK',
      'OR',
      'PA',
      'RI',
      'SC',
      'SD',
      'TN',
      'UT',
      'VT',
      'WV',
      'WI',
      'WY',
    ];
    const stubs = recordsStubs();
    const { deps } = fixtureDeps({
      recordsStages: stubs.recordsStages,
      loadEnv: () => {
        throw new Error('a plan reads no environment');
      },
    });
    const out = join(dir, 'plan.json');
    expect(await main(['records-openstates', '--state', 'pilots', '--plan-out', out], deps)).toBe(
      0,
    );
    expect(JSON.parse(await readFile(out, 'utf8'))).toEqual({
      states: expectedStates,
    });
    const inline = join(dir, 'inline.json');
    expect(await main(['records-openstates', '--state=pilots', '--plan-out', inline], deps)).toBe(
      0,
    );
    expect(JSON.parse(await readFile(inline, 'utf8'))).toEqual({
      states: expectedStates,
    });
    expect(stubs.ran).toEqual([]);
  });

  it('records-openstates runs the states it names with one stage made for them, and a restore', async () => {
    bucketCalls.memory = true;
    const stubs = recordsStubs();
    const { deps } = fixtureDeps({ recordsStages: stubs.recordsStages });
    expect(await main(['records-openstates', '--state', 'TX,NC', '--dry-run'], deps)).toBe(0);
    expect(stubs.made).toEqual([{ states: ['TX', 'NC'], restore: null }]);
    expect(stubs.ran).toEqual(['s13-records-openstates:TX', 's13-records-openstates:NC']);
    expect(printed).toContain('dry run TX: done; ');
    const fetcherless = fixtureDeps({
      recordsStages: stubs.recordsStages,
      makeFetcher: () => Promise.reject(new Error('a restore makes no request')),
    });
    expect(
      await main(
        ['records-openstates', '--state', 'NC', '--from-restore', dir, '--month', '2026-11'],
        fetcherless.deps,
      ),
    ).toBe(0);
    expect(stubs.made.at(-1)).toEqual({ states: ['NC'], restore: { dir, month: '2026-11' } });
  });

  it('keeps the CA reader repair separate from normal, daily and restored reads', async () => {
    bucketCalls.memory = true;
    const stubs = recordsStubs();
    const { deps } = fixtureDeps({ recordsStages: stubs.recordsStages });
    const repair = ['records-openstates', '--scope', 'CA'];
    expect(await main([...repair, '--dry-run'], deps)).toBe(0);
    expect(stubs.made).toEqual([{ states: ['CA'], restore: null, repairScope: 'CA' }]);
    for (const args of [
      ['records-openstates', '--scope', 'NC'],
      ['records-openstates', '--scope', 'CA,NC'],
      [...repair, '--state', 'CA'],
      [...repair, '--daily', '--state', 'CA'],
      [...repair, '--from-restore', dir, '--month', '2026-11'],
    ])
      expect(await main(args, deps)).toBe(2);
    expect(await main(['records-openstates', '--scope', 'IA', '--dry-run'], deps)).toBe(0);
    expect(stubs.made[1]).toEqual({ states: ['IA'], restore: null, repairScope: 'IA' });
    expect(await main(['records-openstates', '--scope', 'CO', '--dry-run'], deps)).toBe(0);
    expect(stubs.made[2]).toEqual({ states: ['CO'], restore: null, repairScope: 'CO' });
    expect(stubs.ran).toEqual([
      's13-records-openstates:CA',
      's13-records-openstates:IA',
      's13-records-openstates:CO',
    ]);
  });

  it('records-congress runs scope US and refuses --state', async () => {
    bucketCalls.memory = true;
    const stubs = recordsStubs();
    const { deps } = fixtureDeps({ recordsStages: stubs.recordsStages });
    expect(await main(['records-congress', '--state', 'NC'], deps)).toBe(2);
    expect(await main(['records-congress', '--dry-run'], deps)).toBe(0);
    expect(stubs.ran).toEqual(['s13-records-congress:US']);
  });
});

// Each case runs the command line several times, each reading every data file first.
describe('the records commands', { timeout: 30_000 }, () => {
  const RECORDS_COMMANDS = [
    'records-build',
    'records-bundle',
    'records-audit',
    'own-words',
    'records-notice-list',
    'money-notice-list',
    'records-dump-check',
    'records-documents',
    'records-executive',
    'records-committees',
  ];

  /** Deps whose environment must never be read: a refusal comes before any bucket access. */
  function noEnvDeps() {
    return fixtureDeps({
      loadEnv: () => {
        throw new Error('a refused argument reads no environment');
      },
    });
  }

  it('every records command is registered and listed in the usage text with a description', async () => {
    for (const name of RECORDS_COMMANDS) {
      expect(commandNames()).toContain(name);
    }
    const { deps } = fixtureDeps();
    expect(await main(['--help'], deps)).toBe(0);
    const help = printed.join('\n');
    expect(help).toContain(
      '  records-build --scope <US|ST>[,...] [--dry-run] [--labels-plan | --label-review empty]\n      ',
    );
    expect(help).toContain('  records-bundle [--exports-dir <dir>] [--artifact-dir <dir>]\n      ');
    expect(help).toContain('  own-words [--state <ST>]\n      ');
    expect(help).toContain('  records-notice-list --body <key>\n      ');
    expect(help).toContain('  money-notice-list\n      ');
    expect(help).toContain('  records-dump-check [--scope <ST[,ST...]>]\n      ');
    expect(help).toContain(
      '  records-executive --scope <US|ST[,ST...]|all> [--daily] [--checks-only] [--dry-run]\n      ',
    );
    expect(help).toContain('  records-audit (--body <key> --draw golive|recall');
  });

  it('records-intake is in the usage text', async () => {
    const { deps } = fixtureDeps();
    expect(await main(['--help'], deps)).toBe(0);
    const help = printed.join('\n');
    expect(help).toContain(
      '  records-intake --state <ST[,ST...]> --out <dir> [--from-restore <dir> --month <YYYY-MM> [--fetched-at <instant>]] [--extract-to <dir> [--with-text]] [--aliases <file>]\n',
    );
    expect(help).toContain(
      '  records-intake --state <ST> --from-restore <dir> --month <YYYY-MM> --save-fixtures <vote id,...> --body <key> [--fetched-at <instant>]\n      ',
    );
  });

  it('records-intake without --state exits 2 before the environment or the bucket', async () => {
    const { deps, lines } = noEnvDeps();
    const usageReasons = () =>
      events(lines, 'intake.usage_error').map((fields) => fields['reason']);
    expect(await main(['records-intake', '--out', dir], deps)).toBe(2);
    expect(usageReasons()).toContain('intake.bad_state');
    expect(await main(['records-intake', '--state', 'ZZ'], deps)).toBe(2);
    expect(usageReasons()).toContain('intake.out_required');
    expect(await main(['records-intake', '--state', 'ZZ', '--out', dir, '--with-text'], deps)).toBe(
      2,
    );
    expect(usageReasons()).toContain('intake.with_text_needs_extract');
    expect(
      await main(['records-intake', '--state', 'ZZ', '--out', dir, '--bogus', 'x'], deps),
    ).toBe(2);
    expect(usageReasons()).toContain('intake.unknown_option');
    expect(usageReasons()).toHaveLength(4);
    expect(bucketCalls.calls).toEqual([]);
  });

  it('--scope nc and --body NC-HOUSE exit 2 before any bucket access', async () => {
    const { deps } = noEnvDeps();
    expect(await main(['records-build', '--scope', 'nc'], deps)).toBe(2);
    expect(await main(['records-build'], deps)).toBe(2);
    expect(await main(['records-build', '--scope', 'US', '--state', 'NC'], deps)).toBe(2);
    expect(await main(['records-audit', '--body', 'NC-HOUSE', '--draw', 'golive'], deps)).toBe(2);
    expect(await main(['records-audit', '--body', 'NC-HOUSE', '--check'], deps)).toBe(2);
    expect(bucketCalls.calls).toEqual([]);
  });

  // Each CLI invocation reads the entire data registry. Keep the timeout per invocation.
  it.each([
    { argv: ['records-notice-list', '--body', 'NC-HOUSE'] },
    { argv: ['records-notice-list'] },
    { argv: ['own-words', '--state', 'nc'] },
    { argv: ['own-words', '--state', 'NC,WA'] },
    { argv: ['own-words', '--state', 'all'] },
    { argv: ['money-notice-list', '--body', 'us-house'] },
    { argv: ['records-dump-check', '--state', 'NC'] },
    { argv: ['records-bundle', '--kind', 'records'] },
    ...['US', 'ZZ', 'AK,ZZ', 'AK,AK', 'ak', 'AK,', 'all'].map((scope) => ({
      argv: ['records-dump-check', '--scope', scope],
    })),
  ])('refuses $argv before any bucket access', async ({ argv }) => {
    const { deps } = noEnvDeps();
    expect(await main(argv, deps)).toBe(2);
    expect(bucketCalls.calls).toEqual([]);
  });

  it('records-build refuses a scope no body has before any bucket access', async () => {
    const { deps, lines } = noEnvDeps();
    expect(await main(['records-build', '--scope', 'ZZ'], deps)).toBe(2);
    expect(events(lines, 'records.unknown_scope')).toHaveLength(1);
    expect(bucketCalls.calls).toEqual([]);
  });

  it('records-audit takes one of its five forms and nothing else', async () => {
    const { deps } = noEnvDeps();
    for (const argv of [
      ['records-audit'],
      ['records-audit', '--draw', 'golive'],
      ['records-audit', '--draw', 'recall'],
      ['records-audit', '--body', 'us-house', '--draw', 'fairness'],
      ['records-audit', '--draw', 'yearly'],
      ['records-audit', '--check'],
      ['records-audit', '--body', 'us-house', '--draw', 'golive', '--check'],
      ['records-audit', '--body', 'us-house'],
    ]) {
      expect(await main(argv, deps)).toBe(2);
    }
    expect(bucketCalls.calls).toEqual([]);
  });

  it('records-audit --check reads the repository only and prints one line per run, or no runs', async () => {
    const { deps } = noEnvDeps();
    expect(await main(['records-audit', '--body', 'us-house', '--check'], deps)).toBe(0);
    expect(printed).toEqual(['no runs']);
    expect(bucketCalls.calls).toEqual([]);
  });

  it('records-bundle --exports-dir <a> --artifact-dir <b> calls runRecordsBundle with both, and alone with both null', async () => {
    bucketCalls.memory = true;
    const calls: RecordsBundleOptions[] = [];
    const { deps } = fixtureDeps({
      recordsBundle: (_ctx, opts) => {
        calls.push(opts);
        return Promise.resolve({
          result: { files: [], checks: [], datasets: {} },
          published: null,
        });
      },
    });
    const a = join(dir, 'exports');
    const b = join(dir, 'artifact');
    expect(await main(['records-bundle', '--exports-dir', a, '--artifact-dir', b], deps)).toBe(0);
    expect(await main(['records-bundle'], deps)).toBe(0);
    expect(calls).toEqual([
      { exportsDir: a, artifactDir: b },
      { exportsDir: null, artifactDir: null },
    ]);
  });

  it('records-bundle exits 1 when the bundle refused', async () => {
    bucketCalls.memory = true;
    const { deps } = fixtureDeps({
      recordsBundle: () =>
        Promise.resolve({
          result: {
            files: [],
            checks: [{ name: 'loader_missing', passed: false, detail: 'nothing written' }],
            datasets: {},
          },
          published: null,
        }),
    });
    expect(await main(['records-bundle'], deps)).toBe(1);
  });

  it('validates the entire records batch before opening storage and keeps review modes single-scope', async () => {
    const { deps } = noEnvDeps();
    for (const scope of ['WA,ZZ', 'US,WA,WA', 'US,,WA', 'WA,', 'WA,us']) {
      expect(await main(['records-build', '--scope', scope], deps)).toBe(2);
    }
    const batch = ['records-build', '--scope', 'WA,ID'];
    expect(await main([...batch, '--labels-plan'], deps)).toBe(2);
    expect(await main([...batch, '--dry-run', '--label-review', 'empty'], deps)).toBe(2);
  });

  it('records-build --label-review requires a state, dry run and exclusive mode before the environment', async () => {
    const { deps } = noEnvDeps();
    const state = ['records-build', '--scope', 'WA', '--label-review'];
    expect(await main([...state, 'empty'], deps)).toBe(2);
    expect(await main([...state, 'other', '--dry-run'], deps)).toBe(2);
    expect(await main([...state, 'empty', '--dry-run', '--labels-plan'], deps)).toBe(2);
    expect(
      await main(['records-build', '--scope', 'US', '--label-review', 'empty', '--dry-run'], deps),
    ).toBe(2);
    expect(bucketCalls.calls).toEqual([]);
  });

  it('records-build --label-review fails closed without staged input and never writes', async () => {
    bucketCalls.memory = true;
    const { deps, lines } = fixtureDeps();
    expect(
      await main(['records-build', '--scope', 'WA', '--dry-run', '--label-review', 'empty'], deps),
    ).toBe(1);
    expect(events(lines, 'records.label_review.unavailable')).toHaveLength(1);
    expect(bucketCalls.calls.filter((call) => /^(put|delete|copy)/.test(call))).toEqual([]);
  });

  it('records-build --labels-plan takes no value and refuses one before the environment', async () => {
    const { deps } = noEnvDeps();
    expect(await main(['records-build', '--scope', 'US', '--labels-plan', 'yes'], deps)).toBe(2);
    expect(await main(['records-build', '--labels-plan'], deps)).toBe(2);
    expect(bucketCalls.calls).toEqual([]);
  });

  it('records-build --scope US --labels-plan prints the plan by kind and tier and writes nothing', async () => {
    bucketCalls.memory = true;
    const { deps, lines } = fixtureDeps();
    expect(await main(['records-build', '--scope', 'US', '--labels-plan'], deps)).toBe(0);
    // An empty queue: the total line alone, and no full bundle is needed.
    expect(printed).toEqual(['total entries=0 reserved_usd=0.00']);
    expect(events(lines, 'full_bundle_missing')).toHaveLength(0);
    const writes = bucketCalls.calls.filter((call) => /^(put|delete|copy)/.test(call));
    expect(writes).toEqual([]);
  });

  it('records-build with no full bundle exits 1 with full_bundle_missing', async () => {
    bucketCalls.memory = true;
    const { deps, lines } = fixtureDeps();
    expect(await main(['records-build', '--scope', 'US'], deps)).toBe(1);
    expect(events(lines, 'full_bundle_missing')).toHaveLength(1);
  });

  it('records-documents refuses a bad scope or flag before the environment, and an unknown scope with 2', async () => {
    for (const argv of [
      ['records-documents'],
      ['records-documents', '--scope', 'us'],
      ['records-documents', '--scope', 'US,US'],
      ['records-documents', '--scope', 'US', '--state', 'NC'],
      ['records-documents', '--scope', 'US', '--body', 'us-house'],
      ['records-documents', '--scope', 'US', '--if-changed', '--if-changed'],
    ]) {
      const { deps } = noEnvDeps();
      expect(await main(argv, deps), argv.join(' ')).toBe(2);
    }
    const { deps, lines } = noEnvDeps();
    expect(await main(['records-documents', '--scope', 'US,NC'], deps)).toBe(2);
    expect(events(lines, 'records.unknown_scope')).toHaveLength(1);
  });

  it('records-documents --scope US --dry-run exits 0 on the fixture home and prints changed=true', async () => {
    bucketCalls.memory = true;
    const made: DocumentsStageOptions[] = [];
    const { deps } = fixtureDeps({
      recordsDocuments: (opts) => {
        made.push(opts);
        return makeDocumentsStage(fixtureDocumentsDeps().deps, opts);
      },
    });
    expect(await main(['records-documents', '--scope', 'US', '--dry-run'], deps)).toBe(0);
    expect(made).toEqual([{ ifChanged: false }]);
    expect(printed.some((line) => line.startsWith('dry run US: done; person_documents '))).toBe(
      true,
    );
    expect(printed.filter((line) => line.startsWith('changed=')).at(-1)).toBe('changed=true');
    // A dry run writes nothing: no output, no state.
    expect(
      await bucketCalls.made[0]?.getBytes('stage-out/s13-records-documents/US/_meta.json'),
    ).toBeNull();
  });

  it('records-committees is registered with --scope and --dry-run and refuses anything else before the environment', async () => {
    const { deps: helpDeps } = fixtureDeps();
    expect(await main(['--help'], helpDeps)).toBe(0);
    expect(printed.join('\n')).toContain(
      '  records-committees --scope <US|ST[,ST...]|all> [--dry-run]\n      ',
    );
    for (const argv of [
      ['records-committees'],
      ['records-committees', '--scope', 'us'],
      ['records-committees', '--scope', 'US,US'],
      ['records-committees', '--scope', 'US', '--state', 'NC'],
      ['records-committees', '--scope', 'US', '--if-changed'],
      ['records-committees', '--scope', ''],
    ]) {
      const { deps } = noEnvDeps();
      expect(await main(argv, deps), argv.join(' ')).toBe(2);
    }
  });

  it('records-committees --scope US,NC --dry-run runs each scope, prints its counts and writes nothing', async () => {
    bucketCalls.memory = true;
    const ran: { scope: string; dryRun: boolean }[] = [];
    const { deps } = fixtureDeps({
      recordsCommittees: () => ({
        id: 's13-records-committees',
        milestone: 15,
        blockingChecks: ['committees_source'],
        states: () => Promise.resolve(['US', 'AK']),
        async run(_ctx, scope, opts) {
          ran.push({ scope, dryRun: opts.dryRun });
          const files = [
            await opts.out.writeRows('committees', [{ source_key: `fixture-${scope}` }]),
            await opts.out.writeRows('seats', []),
          ];
          return { files, checks: [], datasets: {} };
        },
      }),
    });
    expect(await main(['records-committees', '--scope', 'US,NC', '--dry-run'], deps)).toBe(0);
    expect(ran).toEqual([
      { scope: 'US', dryRun: true },
      { scope: 'NC', dryRun: true },
    ]);
    expect(printed).toContain('dry run US: done; committees 1, seats 0');
    expect(printed).toContain('dry run NC: done; committees 1, seats 0');
    expect(
      await bucketCalls.made[0]?.getBytes('stage-out/s13-records-committees/US/_meta.json'),
    ).toBeNull();
  });

  it('records-committees --scope all runs the stage over its own scope list', async () => {
    bucketCalls.memory = true;
    const scopes: string[] = [];
    const { deps } = fixtureDeps({
      recordsCommittees: () => ({
        id: 's13-records-committees',
        milestone: 15,
        blockingChecks: ['committees_source'],
        states: () => Promise.resolve(['US', 'AK', 'HI']),
        run(_ctx, scope) {
          scopes.push(scope);
          return Promise.resolve(
            scope === 'HI'
              ? {
                  files: [],
                  checks: [{ name: 'committees_source', passed: false, detail: 'x' }],
                  datasets: {},
                }
              : { files: [], checks: [], datasets: {} },
          );
        },
      }),
    });
    // A scope whose source failed keeps its last output and the command exits 1.
    expect(await main(['records-committees', '--scope', 'all'], deps)).toBe(1);
    expect(scopes).toEqual(['US', 'AK', 'HI']);
  });

  it('--if-changed reaches the stage, and a run whose scopes are all unchanged prints changed=false', async () => {
    bucketCalls.memory = true;
    const made: DocumentsStageOptions[] = [];
    const scopes: string[] = [];
    const { deps } = fixtureDeps({
      recordsDocuments: (opts) => {
        made.push(opts);
        return {
          id: 's13-records-documents',
          milestone: 15,
          blockingChecks: [],
          states: () => Promise.resolve(['US', 'WA']),
          run(_ctx, scope) {
            scopes.push(scope);
            return Promise.resolve({ skipped: true, files: [], checks: [], datasets: {} });
          },
        };
      },
    });
    expect(await main(['records-documents', '--scope', 'all', '--if-changed'], deps)).toBe(0);
    expect(made).toEqual([{ ifChanged: true }]);
    expect(scopes).toEqual([
      'US',
      'WA',
      'NY',
      'WV',
      'SC',
      'OK',
      'KY',
      'NV',
      'NH',
      'ND',
      'AR',
      'DC',
      'VT',
      'TX',
      'CA',
      'FL',
      'GA',
      'IL',
      'MN',
      'CT',
      'NJ',
      'OH',
      'PA',
      'MA',
      'VA',
    ]);
    expect(printed.at(-1)).toBe('changed=false');
  });

  /** A stand-in executive stage: each scope in `written` is written with `report`'s counts. */
  function executiveStage(
    opts: RecordsExecutiveOptions,
    written: readonly string[],
    seen: string[],
  ): RecordsExecutiveStage {
    const reports = new Map<string, ExecutiveReport>();
    const report = (scope: string): ExecutiveReport => ({
      scope,
      rows: 3,
      by_kind: {
        bill_signed: 2,
        bill_vetoed: 0,
        bill_line_item_veto: 0,
        bill_pocket_veto: 0,
        bill_became_law_unsigned: 0,
        veto_overridden: 0,
        executive_order: 0,
        tie_breaking_vote: 0,
        agreement_287g: 1,
        matter_vetoed: 0,
      },
      holder: { resolved: 3, no_row: 0, several_rows: 0, since_unknown: 0, named_differs: 0 },
      single_source: 3,
      source_agreed: 0,
      holder_conflicts: 0,
      agencies_unmatched: 0,
      dropped: {},
    });
    let committed = 0;
    return {
      id: 's13-records-executive',
      milestone: 15,
      blockingChecks: [],
      reports,
      polled: new Set(opts.checksOnly ? ['ice-287g'] : []),
      states: () => Promise.resolve(opts.scopes),
      run(_ctx, scope) {
        seen.push(scope);
        if (!written.includes(scope)) {
          return Promise.resolve({ skipped: true, files: [], checks: [], datasets: {} });
        }
        reports.set(scope, report(scope));
        return Promise.resolve({ files: [], checks: [], datasets: {} });
      },
      commitChecks() {
        committed += 1;
        seen.push(`commit ${String(committed)}`);
        return Promise.resolve();
      },
    };
  }

  it('records-executive refuses a bad scope or flag before the environment, and an unknown scope with 2', async () => {
    for (const argv of [
      ['records-executive'],
      ['records-executive', '--scope', 'us'],
      ['records-executive', '--scope', 'US,US'],
      ['records-executive', '--scope', 'US', '--state', 'NC'],
      ['records-executive', '--scope', 'US', '--body', 'us-house'],
      ['records-executive', '--scope', 'NC', '--daily', '--checks-only'],
      ['records-executive', '--scope', 'NC', '--daily', '--daily'],
      ['records-executive', '--scope', 'all', '--checks-only', '--checks-only'],
    ]) {
      const { deps } = noEnvDeps();
      expect(await main(argv, deps), argv.join(' ')).toBe(2);
    }
    for (const scope of ['PR', 'US,GU']) {
      const { deps, lines } = noEnvDeps();
      expect(await main(['records-executive', '--scope', scope], deps), scope).toBe(2);
      expect(events(lines, 'records.unknown_scope'), scope).toHaveLength(1);
    }
  });

  it('records-executive --scope US,NC --dry-run runs both scopes, prints the counts per kind and commits nothing', async () => {
    bucketCalls.memory = true;
    const made: RecordsExecutiveOptions[] = [];
    const seen: string[] = [];
    const { deps } = fixtureDeps({
      recordsExecutive: (opts) => {
        made.push(opts);
        return executiveStage(opts, ['US', 'NC'], seen);
      },
    });
    expect(await main(['records-executive', '--scope', 'US,NC', '--dry-run'], deps)).toBe(0);
    expect(made).toEqual([{ scopes: ['US', 'NC'], daily: false, checksOnly: false }]);
    expect(seen).toEqual(['US', 'NC']);
    expect(printed).toContain('scope=US rows=3 bill_signed=2 agreement_287g=1');
    expect(printed).toContain('scope=NC rows=3 bill_signed=2 agreement_287g=1');
    expect(printed.some((line) => line.startsWith('dry run US: done'))).toBe(true);
    expect(printed.some((line) => line.startsWith('changed='))).toBe(false);
  });

  it('records-executive --scope all --checks-only runs every scope, commits the checks and prints changed=, scopes= and build=', async () => {
    bucketCalls.memory = true;
    const made: RecordsExecutiveOptions[] = [];
    const seen: string[] = [];
    const { deps } = fixtureDeps({
      recordsExecutive: (opts) => {
        made.push(opts);
        // FL and NC both have records bodies, so records-build copies both parts.
        return executiveStage(opts, ['FL', 'NC'], seen);
      },
    });
    expect(await main(['records-executive', '--scope', 'all', '--checks-only'], deps)).toBe(0);
    expect(made[0]?.checksOnly).toBe(true);
    expect(made[0]?.daily).toBe(false);
    expect(made[0]?.scopes).toHaveLength(52);
    expect(made[0]?.scopes.slice(0, 2)).toEqual(['US', 'AL']);
    expect(made[0]?.scopes.at(-1)).toBe('DC');
    expect(seen.at(-1)).toBe('commit 1');
    expect(seen.filter((entry) => !entry.startsWith('commit'))).toEqual(made[0]?.scopes);
    expect(printed.slice(-3)).toEqual(['changed=true', 'scopes=["FL","NC"]', 'build=["FL","NC"]']);
  });

  it('records-executive --daily reaches the stage, and a scope not written prints its status only', async () => {
    bucketCalls.memory = true;
    const made: RecordsExecutiveOptions[] = [];
    const seen: string[] = [];
    const { deps } = fixtureDeps({
      recordsExecutive: (opts) => {
        made.push(opts);
        return executiveStage(opts, [], seen);
      },
    });
    expect(await main(['records-executive', '--scope', 'NC', '--daily'], deps)).toBe(0);
    expect(made).toEqual([{ scopes: ['NC'], daily: true, checksOnly: false }]);
    expect(seen).toEqual(['NC', 'commit 1']);
    expect(printed.filter((line) => line.startsWith('scope='))).toEqual(['scope=NC skipped']);
  });
});

describe('records-local --state and --plan', () => {
  /** Deps with runRecordsLocal stubbed (unless `realRun`) and the fixture tree's records files (unless `repositoryFiles`). */
  function localDeps(
    opts: { realRun?: boolean; repositoryFiles?: boolean; refuseEnv?: boolean } = {},
  ) {
    const calls: LocalRunOptions[] = [];
    const { deps, lines } = fixtureDeps({
      // These cases test records-local; the data files are checked by their own tests.
      validateDataFiles: () => Promise.resolve(),
      ...(opts.realRun === true
        ? {}
        : {
            runRecordsLocal: (_ctx: RunContext, run: LocalRunOptions) => {
              calls.push(run);
              return Promise.resolve({ files: [], checks: [], datasets: {} });
            },
          }),
      ...(opts.repositoryFiles === true ? {} : { recordsLocalFiles: () => localFiles() }),
      ...(opts.refuseEnv === true
        ? {
            loadEnv: () => {
              throw new Error('a refused argument reads no environment');
            },
          }
        : {}),
    });
    return { deps, lines, calls };
  }

  /** Deps whose environment must never be read: an argument refused before it. */
  function refusingDeps(opts: { repositoryFiles?: boolean } = {}) {
    return localDeps({ ...opts, refuseEnv: true });
  }

  it('records-local --state all and --state WA,ZZ parse', async () => {
    bucketCalls.memory = true;
    const { deps, calls } = localDeps();
    expect(await main(['records-local', '--state', 'all'], deps)).toBe(0);
    expect(await main(['records-local', '--state', 'WA,ZZ'], deps)).toBe(0);
    expect(await main(['records-local', '--state=ZZ', '--dry-run'], deps)).toBe(0);
    expect(calls.map((call) => call.states)).toEqual(['all', ['WA', 'ZZ'], ['ZZ']]);
    // The request budget is the stage's own; the command line never sets it.
    expect(calls.every((call) => call.requestBudget === undefined)).toBe(true);
  });

  it('records-local --state wa and --state alone exit 2', async () => {
    const { deps, calls } = refusingDeps();
    for (const argv of [
      ['records-local', '--state', 'wa'],
      ['records-local', '--state'],
      ['records-local', '--state='],
      ['records-local', '--state', 'WA,,ZZ'],
      ['records-local', '--state', 'all,WA'],
      ['records-local', '--state', 'WAS'],
      ['records-local', '--state', 'WA', '--state', 'ZZ'],
    ]) {
      expect(await main(argv, deps), argv.join(' ')).toBe(2);
    }
    expect(calls).toEqual([]);
    expect(bucketCalls.calls).toEqual([]);
  });

  it('records-local --plan exits 0 and prints the states of the local bodies in sort order', async () => {
    const { deps, calls } = refusingDeps();
    expect(await main(['records-local', '--plan'], deps)).toBe(0);
    expect(printed).toEqual(['states=["WA","MI","CA","ZZ"]']);
    printed.length = 0;
    const repository = refusingDeps({ repositoryFiles: true });
    expect(await main(['records-local', '--plan'], repository.deps)).toBe(0);
    expect(printed).toHaveLength(1);
    expect(printed[0]).toMatch(/^states=\[("[A-Z]{2}"(,"[A-Z]{2}")*)?\]$/);
    expect(calls).toEqual([]);
    expect(bucketCalls.calls).toEqual([]);
  });

  it('any other records-local flag exits 2', async () => {
    const { deps, calls } = refusingDeps();
    for (const argv of [
      ['records-local'],
      ['records-local', '--plan', '--state', 'ZZ'],
      ['records-local', '--plan', '--daily'],
      ['records-local', '--plan', '--plan'],
      ['records-local', '--plan', '--dry-run'],
      ['records-local', '--state', 'ZZ', '--daily'],
      ['records-local', '--state', 'ZZ', '--scope', 'ZZ'],
      ['records-local', '--scope', 'ZZ'],
      ['records-local', '--discover'],
      ['records-local', '--local-states', 'ZZ'],
      ['records-local', '--local-plan=on'],
      ['records-local', '--daily', '--state', 'ZZ'],
    ]) {
      expect(await main(argv, deps), argv.join(' ')).toBe(2);
    }
    expect(calls).toEqual([]);
    expect(bucketCalls.calls).toEqual([]);
  });

  it('a named state with no local body exits 2 with records.unknown_scope', async () => {
    bucketCalls.memory = true;
    const { deps, lines } = localDeps({ realRun: true });
    expect(await main(['records-local', '--state', 'NC'], deps)).toBe(2);
    expect(events(lines, 'records.unknown_scope')).toHaveLength(1);
  });

  it('a missing full bundle stops with full_bundle_missing', async () => {
    bucketCalls.memory = true;
    const { deps, lines } = localDeps({ realRun: true });
    expect(await main(['records-local', '--state', 'ZZ'], deps)).toBe(1);
    expect(events(lines, 'full_bundle_missing')).toHaveLength(1);
  });

  it('a failed state output exits 1', async () => {
    bucketCalls.memory = true;
    const { deps } = fixtureDeps({
      validateDataFiles: () => Promise.resolve(),
      runRecordsLocal: () =>
        Promise.resolve({
          files: [],
          checks: [{ name: 'local_output:ZZ', passed: false, detail: 'failed' }],
          datasets: {},
        }),
      recordsLocalFiles: () => localFiles(),
    });
    expect(await main(['records-local', '--state', 'ZZ'], deps)).toBe(1);
  });
});

describe('records-local --with-discovery and --socrata-catalog, and records-minutes', () => {
  function minutesDeps(opts: { refuseEnv?: boolean } = {}) {
    const local: LocalRunOptions[] = [];
    const minutes: MinutesRunOptions[] = [];
    const discovers: MinutesDiscoveryOptions[] = [];
    const { deps, lines } = fixtureDeps({
      // These cases read the command line only; the data files are checked by their own tests.
      validateDataFiles: () => Promise.resolve(),
      recordsLocalFiles: () => localFiles(),
      runRecordsLocal: (_ctx: RunContext, run: LocalRunOptions) => {
        local.push(run);
        return Promise.resolve({ files: [], checks: [], datasets: {} });
      },
      runRecordsMinutes: (_ctx: RunContext, run: MinutesRunOptions) => {
        minutes.push(run);
        return Promise.resolve({ files: [], checks: [], datasets: {} });
      },
      runMinutesDiscovery: (_ctx: RunContext, run: MinutesDiscoveryOptions) => {
        discovers.push(run);
        return Promise.resolve([]);
      },
      searchVoteSets: () => Promise.resolve([]),
      ...(opts.refuseEnv === true
        ? {
            loadEnv: () => {
              throw new Error('a refused argument reads no environment');
            },
          }
        : {}),
    });
    return { deps, lines, local, minutes, discovers };
  }

  it("records-local --state all --with-discovery continues the month's discovery", async () => {
    bucketCalls.memory = true;
    const { deps, local } = minutesDeps();
    expect(await main(['records-local', '--state', 'all', '--with-discovery'], deps)).toBe(0);
    expect(await main(['records-local', '--state', 'ZZ'], deps)).toBe(0);
    expect(local.map((run) => [run.states, run.withDiscovery])).toEqual([
      ['all', true],
      [['ZZ'], undefined],
    ]);
  });

  it("records-local --socrata-catalog writes the month's candidates and requests no set", async () => {
    bucketCalls.memory = true;
    const { deps, local } = minutesDeps();
    expect(await main(['records-local', '--socrata-catalog'], deps)).toBe(0);
    expect(local).toEqual([]);
    const written = bucketCalls.made.at(-1);
    const keys = written === undefined ? [] : written.keys();
    expect(
      keys.some((key) => /^reports\/records\/discovery\/\d{4}-\d{2}\/socrata\.json$/.test(key)),
    ).toBe(true);
  });

  it('records-minutes --state and --discover parse', async () => {
    bucketCalls.memory = true;
    const { deps, minutes, discovers } = minutesDeps();
    expect(await main(['records-minutes', '--state', 'all'], deps)).toBe(0);
    expect(await main(['records-minutes', '--state=ZZ', '--dry-run'], deps)).toBe(0);
    expect(
      await main(['records-minutes', '--discover', '--state', 'all', '--max-units', '400'], deps),
    ).toBe(0);
    expect(await main(['records-minutes', '--discover', '--state', 'WA,ZZ'], deps)).toBe(0);
    expect(minutes.map((run) => run.states)).toEqual(['all', ['ZZ']]);
    expect(discovers.map((run) => [run.states, run.maxUnits])).toEqual([
      ['all', 400],
      [['WA', 'ZZ'], 400],
    ]);
  });

  it('any other records-minutes or switch form exits 2 before the environment', async () => {
    const { deps, local, minutes, discovers } = minutesDeps({ refuseEnv: true });
    for (const argv of [
      ['records-minutes'],
      ['records-minutes', '--state', 'zz'],
      ['records-minutes', '--state', 'ZZ', '--max-units', '5'],
      ['records-minutes', '--discover', '--state', 'ZZ', '--max-units', '0'],
      ['records-minutes', '--discover'],
      ['records-minutes', '--minutes-states', 'ZZ'],
      ['records-minutes', '--state', 'ZZ', '--scope', 'ZZ'],
      ['records-local', '--with-discovery'],
      ['records-local', '--plan', '--with-discovery'],
      ['records-local', '--socrata-catalog', '--state', 'ZZ'],
      ['records-local', '--local-with-discovery=on', '--state', 'ZZ'],
      ['records-local', '--discover', '--out', 'x', '--with-discovery'],
    ]) {
      expect(await main(argv, deps), argv.join(' ')).toBe(2);
    }
    expect([...local, ...minutes, ...discovers]).toEqual([]);
  });
});

describe('records-local --discover and --intake', () => {
  const INTAKE_REPORT: IntakeReport = {
    client: 'fixture-city',
    source: 'legistar',
    main_body: null,
    bodies: [],
    action_names: [],
    vote_values: [],
    sample_items: [],
    hosts: ['webapi.legistar.com'],
    window: { first_event_on: null, last_event_on: null },
    requests: 3,
    saved_fixtures: [
      {
        roll_call: 'legistar:fixture-city:1',
        action_name: 'Passed',
        files: ['fixture/a.items.json', 'fixture/a.items.json.meta.json'],
      },
    ],
  };

  /** Deps with every records-local run stubbed and kept, and the fixture tree's records files. */
  function toolDeps(opts: { refuseEnv?: boolean } = {}) {
    const discovers: LocalDiscoverOptions[] = [];
    const intakes: LocalIntakeOptions[] = [];
    const states: LocalRunOptions[] = [];
    const { deps } = fixtureDeps({
      // These cases read the command line only; the data files are checked by their own tests.
      validateDataFiles: () => Promise.resolve(),
      runRecordsLocal: (_ctx: RunContext, run: LocalRunOptions) => {
        states.push(run);
        return Promise.resolve({ files: [], checks: [], datasets: {} });
      },
      recordsLocalFiles: () => localFiles(),
      runLocalDiscover: (_ctx: RunContext, run: LocalDiscoverOptions) => {
        discovers.push(run);
        return Promise.resolve({
          exitCode: 0,
          stopped: 'budget',
          next: 5,
          total: 12,
          probed: 5,
          clients: 1,
          requests: 9,
        });
      },
      runLocalIntake: (_ctx: RunContext, run: LocalIntakeOptions) => {
        intakes.push(run);
        return Promise.resolve({
          exitCode: 0,
          reason: null,
          report: INTAKE_REPORT,
          officeRecords: 9,
        });
      },
      ...(opts.refuseEnv === true
        ? {
            loadEnv: () => {
              throw new Error('a refused argument reads no environment');
            },
          }
        : {}),
    });
    return { deps, discovers, intakes, states };
  }

  it('the four records-local forms parse', async () => {
    bucketCalls.memory = true;
    const { deps, discovers, intakes, states } = toolDeps();
    const out = join(dir, 'discover');
    expect(await main(['records-local', '--discover', '--out', out], deps)).toBe(0);
    expect(printed.at(-1)).toBe(
      'records-local --discover: stopped=budget next=5/12 probed=5 clients=1 requests=9',
    );
    const names = join(dir, 'names.txt');
    expect(
      await main(['records-local', '--discover', '--out', out, '--names-file', names], deps),
    ).toBe(0);
    expect(discovers).toEqual([
      { out, namesFile: null },
      { out, namesFile: names },
    ]);
    expect(
      await main(
        ['records-local', '--intake', '--client', 'fixture-city', '--out', join(dir, 'intake')],
        deps,
      ),
    ).toBe(0);
    expect(printed.some((line) => line.startsWith('fixtures_saved='))).toBe(false);
    expect(
      await main(
        [
          'records-local',
          '--intake',
          '--client=fixture-city',
          '--out',
          join(dir, 'intake'),
          '--save-fixtures',
        ],
        deps,
      ),
    ).toBe(0);
    expect(printed.at(-1)).toBe('fixtures_saved=1 privacy_read=pending');
    expect(intakes).toEqual([
      {
        client: 'fixture-city',
        out: join(dir, 'intake'),
        saveFixtures: false,
        repoRoot: repoRoot(),
      },
      {
        client: 'fixture-city',
        out: join(dir, 'intake'),
        saveFixtures: true,
        repoRoot: repoRoot(),
      },
    ]);
    // A relative --out is read from the repository root; a git-ignored folder there is accepted.
    expect(
      await main(['records-local', '--discover', '--out', '.review-evidence/zz-discover'], deps),
    ).toBe(0);
    expect(discovers.at(-1)?.out).toBe(join(repoRoot(), '.review-evidence', 'zz-discover'));
    expect(await main(['records-local', '--state', 'ZZ'], deps)).toBe(0);
    expect(await main(['records-local', '--plan'], deps)).toBe(0);
    expect(states.map((run) => run.states)).toEqual([['ZZ']]);
  });

  it('two forms at once exit 2', async () => {
    const { deps, discovers, intakes, states } = toolDeps({ refuseEnv: true });
    const out = join(dir, 'out');
    for (const argv of [
      ['records-local', '--discover', '--intake', '--client', 'fixture-city', '--out', out],
      ['records-local', '--discover', '--out', out, '--state', 'ZZ'],
      ['records-local', '--discover', '--out', out, '--plan'],
      ['records-local', '--discover', '--out', out, '--daily'],
      ['records-local', '--intake', '--client', 'fixture-city', '--out', out, '--plan'],
      ['records-local', '--intake', '--client', 'fixture-city', '--out', out, '--state', 'all'],
      ['records-local', '--discover', '--out', out, '--save-fixtures'],
      ['records-local', '--intake', '--client', 'fixture-city', '--out', out, '--names-file', out],
      ['records-local', '--discover', '--discover', '--out', out],
      ['records-local', '--discover', '--out', out, '--dry-run'],
      ['records-local', '--discover'],
      ['records-local', '--intake', '--out', out],
      ['records-local', '--save-fixtures'],
      ['records-local', '--plan', '--save-fixtures'],
      ['records-local', '--local-discover=on', '--out', out],
      ['records-local', '--local-save-fixtures', 'on'],
    ]) {
      expect(await main(argv, deps), argv.join(' ')).toBe(2);
    }
    expect(discovers).toEqual([]);
    expect(intakes).toEqual([]);
    expect(states).toEqual([]);
  });

  it('an out folder git does not ignore exits 2', async () => {
    const errors: string[] = [];
    vi.spyOn(console, 'error').mockImplementation((...parts: unknown[]) => {
      errors.push(parts.map(String).join(' '));
    });
    const { deps, discovers, intakes } = toolDeps({ refuseEnv: true });
    for (const argv of [
      ['records-local', '--discover', '--out', 'pipeline/records/zz-discover-out'],
      ['records-local', '--discover', '--out', '.'],
      ['records-local', '--discover', '--out', join(repoRoot(), 'data', 'zz-out')],
      ['records-local', '--intake', '--client', 'fixture-city', '--out', 'pipeline'],
    ]) {
      expect(await main(argv, deps), argv.join(' ')).toBe(2);
    }
    expect(errors.filter((line) => line === 'records-local: out_not_ignored')).toHaveLength(4);
    expect(discovers).toEqual([]);
    expect(intakes).toEqual([]);
  });

  it('--client Fixture_City exits 2', async () => {
    const { deps, intakes } = toolDeps({ refuseEnv: true });
    for (const client of ['Fixture_City', 'fixture_city', '-fixture', 'fixture--city']) {
      expect(
        await main(
          ['records-local', '--intake', '--client', client, '--out', join(dir, 'o')],
          deps,
        ),
        client,
      ).toBe(2);
    }
    expect(intakes).toEqual([]);
  });
});

describe('money-lobbying', { timeout: 30_000 }, () => {
  const LOBBYING_META = (state: string) => bucketKeys.stageMeta('s07-lobbying-state', state);

  /** Deps whose environment must never be read: a refused argument stops before it. */
  function noEnvDeps() {
    return fixtureDeps({
      loadEnv: () => {
        throw new Error('a refused argument reads no environment');
      },
    });
  }

  /** Parsed as the command line parses it, with `--draft` and `--if-changed` as switches. */
  function argsOf(argv: readonly string[], switches: readonly string[] = []) {
    const parsed = parseArgs(argv);
    return {
      ...parsed,
      flags: new Map([...parsed.flags, ...switches.map((name) => [name, ''] as const)]),
    };
  }

  /** Scripted Fixture Employer adapters per state; every state but `unreviewed` has a reviewed table. */
  function lobbyingDeps(
    states: Readonly<Record<string, ScriptedAdapterInput>>,
    unreviewed: readonly string[] = [],
  ): { deps: StateLobbyingDeps; calls: Map<string, string[]> } {
    const calls = new Map<string, string[]>();
    const adapters = Object.entries(states).map(([state, input]) => {
      const scripted = scriptedAdapter({ ...input, state });
      calls.set(state, scripted.calls);
      return scripted.entry;
    });
    return {
      deps: {
        adapters,
        review: (state) => (unreviewed.includes(state) ? null : fixtureReview()),
        people: () => Promise.resolve(fixturePeople()),
      },
      calls,
    };
  }

  const GOOD: ScriptedAdapterInput = {
    employerYears: [employerYear({ employerId: '11' }), employerYear({ employerId: '12' })],
    officials: [officialRecord({ recordId: '501' })],
  };

  it('money-lobbying parses state lists, all, and the draft form; the draft refuses without --out', async () => {
    expect(moneyLobbyingArgs(argsOf(['money-lobbying', '--state', 'WA,NY']))).toEqual({
      mode: 'run',
      states: ['WA', 'NY'],
      ifChanged: false,
      dryRun: false,
    });
    expect(
      moneyLobbyingArgs(argsOf(['money-lobbying', '--state', 'all', '--dry-run'], ['if-changed'])),
    ).toEqual({ mode: 'run', states: 'all', ifChanged: true, dryRun: true });
    expect(
      moneyLobbyingArgs(argsOf(['money-lobbying', '--state', 'WA', '--out', dir], ['draft'])),
    ).toEqual({ mode: 'draft', state: 'WA', out: dir });
    for (const [argv, switches] of [
      [['money-lobbying'], []],
      [['money-lobbying', '--state', 'US'], []],
      [['money-lobbying', '--state', 'WA,US'], []],
      [['money-lobbying', '--state', 'WA', '--body', 'x'], []],
      [['money-lobbying', '--state', 'WA', '--out', dir], []],
      [['money-lobbying', '--state', 'WA'], ['draft']],
      [['money-lobbying', '--state', 'all', '--out', dir], ['draft']],
      [['money-lobbying', '--state', 'WA,NY', '--out', dir], ['draft']],
      [
        ['money-lobbying', '--state', 'WA', '--out', dir],
        ['draft', 'if-changed'],
      ],
      [['money-lobbying', '--state', 'WA', '--out', dir, '--dry-run'], ['draft']],
    ] as const) {
      expect(moneyLobbyingArgs(argsOf(argv, switches)), argv.join(' ')).toBeNull();
    }
    // The command line refuses each before the environment is read.
    for (const argv of [
      ['money-lobbying'],
      ['money-lobbying', '--state', 'WA', '--draft'],
      ['money-lobbying', '--state', 'WA,NY', '--draft', '--out', dir],
      ['money-lobbying', '--state', 'WA', '--out', dir],
      ['money-lobbying', '--state', 'WA', '--draft', '--draft', '--out', dir],
      ['money-lobbying', '--state', 'all', '--if-changed', '--if-changed'],
    ]) {
      const { deps } = noEnvDeps();
      expect(await main(argv, deps), argv.join(' ')).toBe(2);
    }
  });

  it('--help lists money-lobbying with its options', async () => {
    const { deps } = noEnvDeps();
    expect(await main(['--help'], deps)).toBe(0);
    expect(printed.join('\n')).toContain(
      '  money-lobbying --state <ST[,ST...]|all> [--if-changed] [--dry-run] | money-lobbying --state <ST> --draft --out <dir>',
    );
  });

  it('--state all with no reviewed table in the repository writes nothing and exits 0', async () => {
    bucketCalls.memory = true;
    const { deps, lines } = fixtureDeps();
    expect(await main(['money-lobbying', '--state', 'all'], deps)).toBe(0);
    const keys: string[] = [];
    for await (const info of bucketCalls.made[0]?.list('') ?? []) keys.push(info.key);
    expect(keys).toEqual([]);
    expect(events(lines, 'stage.done')).toEqual([]);
  });

  it('a named state without a reviewed table is refused and makes no request', async () => {
    bucketCalls.memory = true;
    const { deps: lobbying, calls } = lobbyingDeps({ WA: GOOD }, ['WA']);
    const { deps, lines } = fixtureDeps({ stateLobbying: () => lobbying });
    expect(await main(['money-lobbying', '--state', 'WA'], deps)).toBe(0);
    expect(calls.get('WA')).toEqual([]);
    expect(events(lines, 'money_lobbying.refused')).toMatchObject([
      { state: 'WA', reason: 'no_reviewed_lobbying_table' },
    ]);
    expect(await bucketCalls.made[0]?.getBytes(LOBBYING_META('WA'))).toBeNull();
  });

  it('--state all runs every reviewed state in order, and one failure never stops another', async () => {
    bucketCalls.memory = true;
    const { deps: lobbying, calls } = lobbyingDeps(
      {
        WA: { ...GOOD, failOn: 'employerYears' },
        NY: GOOD,
        TX: GOOD,
      },
      ['TX'],
    );
    const { deps } = fixtureDeps({ stateLobbying: () => lobbying });
    expect(await main(['money-lobbying', '--state', 'all'], deps)).toBe(1);
    const bucket = bucketCalls.made[0];
    expect(await bucket?.getBytes(LOBBYING_META('WA'))).toBeNull();
    expect(await bucket?.getBytes(LOBBYING_META('NY'))).not.toBeNull();
    // TX has no reviewed table: not a state of `all`, and no request.
    expect(calls.get('TX')).toEqual([]);
    expect(await bucket?.getBytes(LOBBYING_META('TX'))).toBeNull();
    expect(printed.some((line) => line.startsWith('changed='))).toBe(false);
  });

  it('--if-changed runs only the states whose sources changed and prints changed=', async () => {
    bucketCalls.memory = true;
    const first = lobbyingDeps({ WA: { ...GOOD, changed: true }, NY: { ...GOOD, changed: false } });
    const { deps } = fixtureDeps({ stateLobbying: () => first.deps });
    expect(await main(['money-lobbying', '--state', 'all', '--if-changed'], deps)).toBe(0);
    expect(printed.at(-1)).toBe('changed=true');
    expect(first.calls.get('NY')).toEqual(['changed']);
    expect(first.calls.get('WA')?.[0]).toBe('changed');
    expect(await bucketCalls.made[0]?.getBytes(LOBBYING_META('WA'))).not.toBeNull();
    expect(await bucketCalls.made[0]?.getBytes(LOBBYING_META('NY'))).toBeNull();

    const unchanged = lobbyingDeps({ WA: { ...GOOD, changed: false } });
    const next = fixtureDeps({ stateLobbying: () => unchanged.deps });
    expect(await main(['money-lobbying', '--state', 'WA', '--if-changed'], next.deps)).toBe(0);
    expect(printed.at(-1)).toBe('changed=false');
    expect(unchanged.calls.get('WA')).toEqual(['changed']);
  });

  it('--if-changed prints changed=false and exits 1 when the only changed state fails', async () => {
    bucketCalls.memory = true;
    const { deps: lobbying } = lobbyingDeps({ WA: { ...GOOD, failOn: 'officialRecords' } });
    const { deps } = fixtureDeps({ stateLobbying: () => lobbying });
    expect(await main(['money-lobbying', '--state', 'all', '--if-changed'], deps)).toBe(1);
    expect(printed.at(-1)).toBe('changed=false');
  });

  it('--draft writes the review package to --out only, and refuses a folder git does not ignore', async () => {
    const { entry, calls } = scriptedAdapter({ ...GOOD, state: 'WA' });
    const draft: LobbyingDraftDeps = {
      adapters: [entry],
      people: () => Promise.resolve(fixturePeople()),
      committees: () => Promise.resolve([]),
      givenNames: () => Promise.resolve(new Set<string>()),
      repoRoot: repoRoot(),
    };
    bucketCalls.memory = true;
    const { deps } = fixtureDeps({ lobbyingDraft: () => draft });
    const out = join(dir, 'draft-wa');
    expect(await main(['money-lobbying', '--state', 'WA', '--draft', '--out', out], deps)).toBe(0);
    for (const name of [
      'employers.draft.yaml',
      'officials.draft.yaml',
      'not-organisation.draft.yaml',
      'summary.json',
    ]) {
      expect(existsSync(join(out, name)), name).toBe(true);
    }
    expect(calls).toEqual(['employerYears', 'officialRecords']);
    // The draft publishes nothing to the home.
    const keys: string[] = [];
    for await (const info of bucketCalls.made[0]?.list('stage-out/') ?? []) keys.push(info.key);
    expect(keys).toEqual([]);

    const inside = join(repoRoot(), 'pipeline', 'money');
    const refused = fixtureDeps({ lobbyingDraft: () => draft });
    expect(
      await main(['money-lobbying', '--state', 'WA', '--draft', '--out', inside], refused.deps),
    ).toBe(2);
    expect(existsSync(join(inside, 'summary.json'))).toBe(false);
  });
});

describe('money-categories', { timeout: 30_000 }, () => {
  /** Deps whose environment must never be read: a refused argument stops before it. */
  function noEnvDeps() {
    return fixtureDeps({
      loadEnv: () => {
        throw new Error('a refused argument reads no environment');
      },
    });
  }

  it('--help lists money-categories with its options', async () => {
    const { deps } = noEnvDeps();
    expect(await main(['--help'], deps)).toBe(0);
    expect(printed.join('\n')).toContain(
      '  money-categories [--increments] [--bulk [--if-changed] [--cycle <yyyy>]] [--build] [--check] [--draft --out <dir>] [--dry-run]',
    );
  });

  it('refuses a form it does not take before reading the environment', async () => {
    const { deps } = noEnvDeps();
    for (const argv of [
      ['money-categories'],
      ['money-categories', '--dry-run'],
      ['money-categories', '--if-changed'],
      ['money-categories', '--build', '--cycle', '2026'],
      ['money-categories', '--bulk', '--cycle', '1999'],
      ['money-categories', '--draft'],
      ['money-categories', '--draft', '--out', dir, '--dry-run'],
      ['money-categories', '--build', '--state', 'US'],
      ['money-categories', '--build', '--build'],
    ]) {
      expect(await main(argv, deps), argv.join(' ')).toBe(2);
    }
  });

  it('--build --dry-run with no money-build output skips, writes nothing and prints changed=false', async () => {
    bucketCalls.memory = true;
    const written: string[] = [];
    vi.spyOn(process.stdout, 'write').mockImplementation((chunk: string | Uint8Array) => {
      written.push(String(chunk));
      return true;
    });
    const { deps, lines } = fixtureDeps();
    expect(await main(['money-categories', '--build', '--dry-run'], deps)).toBe(0);
    expect(written.filter((line) => line.startsWith('changed='))).toEqual(['changed=false\n']);
    expect(bucketCalls.made[0]?.keys()).toEqual([]);
    expect(events(lines, 'categories.build_skipped')).toMatchObject([
      { reason: 'input:s07-funding' },
    ]);
    expect(events(lines, 'stage.skipped')).toMatchObject([{ stage: 's07-money-categories' }]);
  });

  it('--check reads the switch as its own and makes no request', async () => {
    bucketCalls.memory = true;
    const { deps, lines } = fixtureDeps({
      makeFetcher: () => Promise.reject(new Error('--check makes no request')),
    });
    // Nothing is stored in the fixture bucket, so every quote fails to ground.
    expect(await main(['money-categories', '--check'], deps)).toBe(1);
    expect(events(lines, 'categories.check')).toMatchObject([{ grounded: 0 }]);
  });
});

describe('daily-plan and adapter-health commands', () => {
  function noEnvDeps(overrides: Partial<CliDeps> = {}) {
    return fixtureDeps({
      loadEnv: () => {
        throw new Error('read-only diagnostic commands read no environment');
      },
      ...overrides,
    });
  }

  it('daily-plan prints JSON by default and Markdown with --summary without reading env', async () => {
    const fakePlan = {
      targetFloor: 0.95,
      laneSummaries: [
        {
          lane: 'state-results' as const,
          totalUnits: 51,
          coveredUnits: 26,
          openGaps: 25,
          coverageRatio: 0.5098,
          targetFloor: 0.95,
          gapToFloor: 23,
          meetsFloor: false,
        },
      ],
      filingBasics: {
        statesScanned: 51,
        statesBelowFloor: 0,
        totalSlots: 100,
        nullSlots: 0,
        coverageRatio: 1,
        byState: [],
      },
      templates: {
        statesScanned: 51,
        totalOffices: 100,
        missingPowers: 0,
        missingPay: 0,
        statesWithOpenPowersGap: [],
        statesWithOpenPayGap: [],
        powersCoverageRatio: 1,
        payCoverageRatio: 1,
        byState: [],
      },
      fundingDonors: {
        registeredAdapters: 20,
        liveReviewed: 16,
        draftUnreviewed: 2,
        missingDonorTable: 2,
        activationRatio: 0.8,
        byScope: [],
      },
      ownerSaves: {
        total: 10,
        open: 2,
        closed: 8,
        closureRatio: 0.8,
        byCategory: [],
        byState: [],
      },
      stateResults: {
        totalStates: 51,
        fullParsers: 26,
        stubParsers: 14,
        missingStates: 11,
        coverageRatio: 0.5098,
        stubStateCodes: ['OH'],
        missingStateCodes: ['GA'],
        byState: [],
      },
      stateAdapters: {
        totalStates: 51,
        totalAdapterEntries: 309,
        statesMeetingMinimum: 35,
        minAdaptersPerState: 4,
        coverageRatio: 0.6863,
        lowestCoveredStates: [
          {
            state: 'DC',
            adapterCount: 1,
            crawlHostAdapterCount: 0,
            activeAdapterCount: 1,
            meetsMinimum: false,
            adaptersNeeded: 3,
          },
        ],
        byState: [],
      },
      workQueue: [
        {
          rank: 1,
          lane: 'state-results' as const,
          scope: 'OH',
          state: 'OH',
          currentCoverage: 0,
          targetFloor: 0.95,
          shortfallRatio: 0.95,
          openGaps: 1,
          itemsToFloor: 1,
          projectedLaneLift: 0.0196,
          priorityScore: 12.34,
          action: 'Replace robots stub with certified results parser for OH',
          targets: ['pipeline/sources/state-results/oh.ts'],
        },
      ],
    };

    const { deps } = noEnvDeps({ dailyPlan: () => Promise.resolve(fakePlan) });
    expect(await main(['daily-plan'], deps)).toBe(0);
    const parsedJson = JSON.parse(printed.join('\n')) as typeof fakePlan;
    expect(parsedJson.stateResults.fullParsers).toBe(26);
    expect(parsedJson.stateAdapters.totalAdapterEntries).toBe(309);

    printed.length = 0;
    expect(await main(['daily-plan', '--summary', '--top', '5', '--floor', '0.9'], deps)).toBe(0);
    const md = printed.join('\n');
    expect(md).toContain('### Lane Scorecard');
    expect(md).toContain('### Certified State Results Parser Coverage');
    expect(md).toContain('### Statewide Open-Data & Party Adapter Coverage');

    // Invalid arguments exit 2.
    expect(await main(['daily-plan', '--state', 'TX'], deps)).toBe(2);
    expect(await main(['daily-plan', '--top', '0'], deps)).toBe(2);
    expect(await main(['daily-plan', '--floor', '0.2'], deps)).toBe(2);
    expect(await main(['daily-plan', '--dry-run'], deps)).toBe(2);
  });

  it('adapter-health reads --input JSON, emits silent zero-row and failure-streak alerts, and supports --summary', async () => {
    const metricsFile = join(dir, 'metrics.json');
    await writeFile(
      metricsFile,
      JSON.stringify([
        {
          current: {
            sourceKey: 'ga-sos-roster',
            state: 'GA',
            lane: 'local',
            observedOn: '2026-12-22',
            outcome: 'ok',
            rowCount: 0,
          },
        },
        {
          current: {
            sourceKey: 'fl-party-roster',
            state: 'FL',
            lane: 'local',
            observedOn: '2026-12-22',
            outcome: 'error',
            consecutiveFailures: 4,
            rowCount: 0,
          },
        },
      ]),
      'utf8',
    );

    const { deps } = noEnvDeps({
      adapterHealthDefaultPath: () => join(dir, 'absent-default.json'),
    });

    // Without --input and with no local metrics file, exits 0 with 0 sources.
    expect(await main(['adapter-health'], deps)).toBe(0);
    expect(JSON.parse(printed.join('\n'))).toMatchObject({
      summary: { totalSources: 0, totalIssues: 0 },
    });

    // With --input JSON, reports both alerts as JSON.
    printed.length = 0;
    expect(await main(['adapter-health', '--input', metricsFile], deps)).toBe(0);
    const report = JSON.parse(printed.join('\n')) as {
      summary: { totalSources: number; byCategory: Record<string, number> };
    };
    expect(report.summary.totalSources).toBe(2);
    expect(report.summary.byCategory['silent_zero_rows']).toBe(1);
    expect(report.summary.byCategory['failure_streak']).toBe(1);

    // With --summary, outputs concise Markdown.
    printed.length = 0;
    expect(await main(['adapter-health', '--input', metricsFile, '--summary'], deps)).toBe(0);
    const md = printed.join('\n');
    expect(md).toContain('### Adapter drift & failure classification');
    expect(md).toContain('ga-sos-roster');
    expect(md).toContain('fl-party-roster');

    // Missing or malformed --input file exits 2.
    expect(await main(['adapter-health', '--input', join(dir, 'missing.json')], deps)).toBe(2);
    const badFile = join(dir, 'bad.json');
    await writeFile(badFile, '{not json', 'utf8');
    expect(await main(['adapter-health', '--input', badFile], deps)).toBe(2);
    expect(await main(['adapter-health', '--state', 'TX'], deps)).toBe(2);
  });

  it('snapshot-rosters copies all 51 states for an explicit or default YYYY-MM-DD period, rejects bad periods and post-period reads, and is idempotent', async () => {
    const preset = newMemoryBucket();
    const seedRead = async (state: string, readOn: string) => {
      await preset.putBytes(
        rosterStateKey(state, 'judges'),
        Buffer.from(
          JSON.stringify({
            state,
            source: 'judges',
            read_on: readOn,
            read_at: `${readOn}T04:00:00.000Z`,
            payload: [],
          }),
        ),
        'application/json',
      );
    };
    const today = new Date().toISOString().slice(0, 10);
    await seedRead('PA', '2026-12-20');
    await seedRead('OH', '2026-12-20');

    bucketCalls.memory = true;
    bucketCalls.preset = preset;
    const { deps } = fixtureDeps();
    const errLines: string[] = [];
    vi.spyOn(console, 'error').mockImplementation((...parts: unknown[]) => {
      errLines.push(parts.map(String).join(' '));
    });

    // Invalid period (YYYY-MM instead of YYYY-MM-DD, bad calendar date, unknown flag, US state) exits 2.
    expect(await main(['snapshot-rosters', '--period', '2026-12'], deps)).toBe(2);
    expect(await main(['snapshot-rosters', '--period', '2026-02-30'], deps)).toBe(2);
    expect(await main(['snapshot-rosters', '--state', 'US'], deps)).toBe(2);
    expect(await main(['snapshot-rosters', '--bogus', '1'], deps)).toBe(2);

    // Explicit --period 2026-12-24 snapshots across all 51 states and reports states without a copy.
    printed.length = 0;
    expect(await main(['snapshot-rosters', '--period', '2026-12-24'], deps)).toBe(0);
    expect(printed.join('\n')).toContain(
      'snapshot-rosters period=2026-12-24 states=51 copied=2 skipped=0',
    );
    expect(printed.join('\n')).toContain('states_without_copy=');
    expect(await preset.head(rosterSnapshotKey('2026-12-24', 'PA', 'judges'))).not.toBeNull();
    expect(await preset.head(rosterSnapshotKey('2026-12-24', 'OH', 'judges'))).not.toBeNull();

    // Future periods are refused without writing any snapshot.
    errLines.length = 0;
    expect(await main(['snapshot-rosters', '--period', '2099-12-31'], deps)).toBe(1);
    expect(errLines.join('\n')).toContain('period 2099-12-31 is in the future');
    expect(await preset.head(rosterSnapshotKey('2099-12-31', 'PA', 'judges'))).toBeNull();

    // Second run for the same explicit period skips already-copied snapshots.
    printed.length = 0;
    expect(
      await main(['snapshot-rosters', '--period', '2026-12-24', '--state', 'PA,OH'], deps),
    ).toBe(0);
    expect(printed.join('\n')).toContain(
      'snapshot-rosters period=2026-12-24 states=2 copied=0 skipped=2',
    );
    expect(printed.join('\n')).toContain('states_without_copy=none');

    // Default period (omitting --period) uses today's ISO date.
    printed.length = 0;
    expect(await main(['snapshot-rosters', '--state', 'PA,OH'], deps)).toBe(0);
    expect(printed.join('\n')).toContain(
      `snapshot-rosters period=${today} states=2 copied=2 skipped=0`,
    );
    expect(await preset.head(rosterSnapshotKey(today, 'PA', 'judges'))).not.toBeNull();

    // One stored file read AFTER the requested period is refused while other states still copy.
    await seedRead('TX', '2027-01-01');
    await seedRead('VA', '2026-12-20');
    errLines.length = 0;
    printed.length = 0;
    expect(
      await main(['snapshot-rosters', '--period', '2026-12-23', '--state', 'TX,VA'], deps),
    ).toBe(1);
    expect(errLines.join('\n')).toContain('TX/judges (read_on=2027-01-01)');
    expect(await preset.head(rosterSnapshotKey('2026-12-23', 'TX', 'judges'))).toBeNull();
    expect(await preset.head(rosterSnapshotKey('2026-12-23', 'VA', 'judges'))).not.toBeNull();
    expect(printed.join('\n')).toContain(
      'snapshot-rosters period=2026-12-23 states=2 copied=1 skipped=0',
    );
    expect(printed.join('\n')).toContain('refused=1');

    // snapshot-rosters also persists holder baseline names for states with stage outputs.
    const vaGov = person('openstates:ocd-person/va-gov-1', {
      name: 'Abigail Outgoing',
      first_name: 'Abigail',
      last_name: 'Outgoing',
    });
    const vaPeopleBytes = gzipSync(Buffer.from(`${JSON.stringify(BPersonSchema.parse(vaGov))}\n`));
    const vaHolderBytes = gzipSync(
      Buffer.from(
        `${JSON.stringify(BOfficeholderSchema.parse(holder('va-governor', vaGov.source_key, { until: null })))}\n`,
      ),
    );
    await preset.putBytes(
      bucketKeys.stageOut('s02-known', 'VA', 'people.ndjson.gz'),
      vaPeopleBytes,
      'application/gzip',
    );
    await preset.putBytes(
      bucketKeys.stageOut('s02-known', 'VA', 'officeholders.ndjson.gz'),
      vaHolderBytes,
      'application/gzip',
    );
    await preset.putJson(
      bucketKeys.stageMeta('s02-known', 'VA'),
      {
        stage: 's02-known',
        state: 'VA',
        run_id: 'fixture-run',
        started_at: '2026-12-20T04:55:00.000Z',
        finished_at: '2026-12-20T05:00:00.000Z',
        git_sha: null,
        files: [
          {
            name: 'people',
            rows: 1,
            sha256: createHash('sha256').update(vaPeopleBytes).digest('hex'),
          },
          {
            name: 'officeholders',
            rows: 1,
            sha256: createHash('sha256').update(vaHolderBytes).digest('hex'),
          },
        ],
        checks: [],
        datasets: {},
      },
      StageMetaSchema,
    );
    expect(await main(['snapshot-rosters', '--period', '2026-12-22', '--state', 'VA'], deps)).toBe(
      0,
    );
    const baselineBytes = await preset.getBytes(holderBaselineKey('2026-12-22', 'VA'));
    if (baselineBytes === null) throw new Error('expected VA holder baseline');
    expect(JSON.parse(new TextDecoder().decode(baselineBytes))).toMatchObject({
      period: '2026-12-22',
      state: 'VA',
      holders: { 'va-governor': ['abigail outgoing'] },
    });
  });

  it('mo-filing-notices validates arguments, parses Missouri Column notices, and writes fee_cents to bucket state', async () => {
    const preset = newMemoryBucket();
    bucketCalls.memory = true;
    bucketCalls.preset = preset;
    const { deps } = fixtureDeps();
    const errLines: string[] = [];
    vi.spyOn(console, 'error').mockImplementation((...parts: unknown[]) => {
      errLines.push(parts.map(String).join(' '));
    });

    // Rejects --state, bad --year, bad --since, and unknown flags with exit code 2.
    expect(await main(['mo-filing-notices', '--state', 'MO'], deps)).toBe(2);
    expect(await main(['mo-filing-notices', '--year', '1999'], deps)).toBe(2);
    expect(await main(['mo-filing-notices', '--since', 'not-a-day'], deps)).toBe(2);
    expect(await main(['mo-filing-notices', '--unknown', '1'], deps)).toBe(2);

    const payload = {
      success: true,
      page: { current: 1, total_pages: 1, total_results: 1, size: 1000 },
      results: [
        {
          id: 'col-gv-1',
          newspapername: 'Examiner',
          noticetype: 'Notice of Election',
          county: 'Jackson',
          state: 'Missouri',
          publishedtimestamp: Date.parse('2026-12-03T00:00:00Z'),
          text:
            'NOTICE OF ELECTION FILING City of Grain Valley, Jackson County, Missouri. ' +
            'An election will be held on Tuesday, April 6, 2027 to elect One Alderman Ward 1 for a two-year term. ' +
            'Filing starting at 8:00 a.m., Tuesday, December 15, 2026, and ending at 5:00 p.m., Tuesday, January 5, 2027. ' +
            'Filing Fee of $5.00.',
        },
      ],
    };

    let fetchCount = 0;
    const moDeps: CliDeps = {
      ...deps,
      moCensusUnits: () =>
        Promise.resolve([
          { censusId: '290101', kind: 'muni', name: 'GRAIN VALLEY', county: 'JACKSON' },
        ]),
      makeFetcher: (_env, bucket) =>
        Promise.resolve({
          async fetch(req: FetchRequest) {
            fetchCount += 1;
            const cacheKey = `cache/raw/mo-cli-${String(fetchCount)}.json`;
            await bucket.putBytes(
              cacheKey,
              new Uint8Array(Buffer.from(JSON.stringify(payload), 'utf8')),
              'application/json',
            );
            return {
              kind: 'ok',
              finalUrl: req.url,
              status: 200,
              contentType: 'application/json',
              etag: null,
              lastModified: null,
              sha256: '0'.repeat(64),
              bytes: 256,
              cacheKey,
            };
          },
          download: () => Promise.reject(new Error('unused')),
          stream: () => Promise.reject(new Error('unused')),
          close: () => Promise.resolve(),
        } as unknown as PipelineFetcher),
    };

    printed.length = 0;
    expect(
      await main(
        ['mo-filing-notices', '--year', '2027', '--since', '2026-11-15', '--json'],
        moDeps,
      ),
    ).toBe(0);
    const out = JSON.parse(printed.join('\n')) as {
      ok: boolean;
      accepted: number;
      feeExtractedCount: number;
      rows: { census_id: string; fee_cents: number | null; filing_close_date: string | null }[];
    };
    expect(out.ok).toBe(true);
    expect(out.accepted).toBe(1);
    expect(out.feeExtractedCount).toBe(1);
    expect(out.rows[0]).toMatchObject({
      census_id: '290101',
      fee_cents: 500,
      filing_close_date: '2027-01-05',
    });
    expect(fetchCount).toBe(2);
    expect(await preset.head('pipeline-state/notices/mo-filing-notices.json')).not.toBeNull();
  });

  it('runs daily-exception-report locally without env, persists zero-count history, and emits 2-night work orders and immediate safety stops', async () => {
    const historyPath = join(dir, 'nightly-history.json');
    const night1InputPath = join(dir, 'night1-input.json');
    const night2InputPath = join(dir, 'night2-input.json');
    const night3InputPath = join(dir, 'night3-zero-input.json');

    await writeFile(
      night1InputPath,
      JSON.stringify({
        day: '2026-12-28',
        baselineEditionId: '20261227T120000Z-full',
        candidateEditionId: '20261228T120000Z-full',
        tonightObservations: [
          {
            directory: 'il-county-alpha',
            state: 'IL',
            reader: 'county-civic-reader',
            names: 100,
            placed: 60,
            held: 0,
            waitingForFirstDay: 0,
            expectedLost: 0,
            unexpectedLost: 40,
            losses: [{ reason: 'table_header_changed', title: 'Township Trustee', count: 40 }],
          },
        ],
      }),
      'utf8',
    );

    const { deps } = fixtureDeps({
      loadEnv: () => {
        throw new Error('daily-exception-report reads no environment');
      },
    });

    // Night 1: records streak=1 and writes history file.
    expect(
      await main(
        ['daily-exception-report', '--input', night1InputPath, '--history-out', historyPath],
        deps,
      ),
    ).toBe(0);
    const night1Report = JSON.parse(printed.join('\n')) as {
      repairWorkOrders: unknown[];
      immediateSafetyStops: unknown[];
    };
    expect(night1Report.repairWorkOrders).toHaveLength(0);
    expect(night1Report.immediateSafetyStops).toHaveLength(0);

    // Night 2: second consecutive qualifying night opens 1 work order AND triggers 0-night safety stop.
    await writeFile(
      night2InputPath,
      JSON.stringify({
        day: '2026-12-29',
        baselineEditionId: '20261228T120000Z-full',
        candidateEditionId: '20261229T120000Z-full',
        loadedEditionId: '20261229T120000Z-full',
        tonightObservations: [
          {
            directory: 'il-county-alpha',
            state: 'IL',
            reader: 'county-civic-reader',
            names: 100,
            placed: 64,
            held: 0,
            waitingForFirstDay: 0,
            expectedLost: 0,
            unexpectedLost: 36,
            losses: [{ reason: 'table_header_changed', title: 'Township Trustee', count: 36 }],
          },
        ],
        safetySignals: [
          {
            signalId: 'sig-declined-seat',
            reader: 'pa-writein-reader',
            directory: 'pa-dauphin',
            state: 'PA',
            reason: 'declined_award_seated',
            affectedSeats: 2,
            detectedOn: '2026-12-29',
            evidenceDigest: '0123456789abcdef0123456789abcdef',
          },
        ],
      }),
      'utf8',
    );

    printed.length = 0;
    expect(
      await main(
        [
          'daily-exception-report',
          '--input',
          night2InputPath,
          '--history',
          historyPath,
          '--history-out',
          historyPath,
          '--summary',
        ],
        deps,
      ),
    ).toBe(0);
    const md = printed.join('\n');
    expect(md).toContain('### Daily exception report (2026-12-29)');
    expect(md).toContain('#### Immediate safety stops (0-night wait)');
    expect(md).toContain('#### Two-night shared-cause directory work orders');
    expect(md).toContain('county-civic-reader:table_header_changed');

    // Night 3: successful zero-count night persists cleanly and clears the alarm.
    await writeFile(
      night3InputPath,
      JSON.stringify({
        day: '2026-12-30',
        baselineEditionId: '20261229T120000Z-full',
        candidateEditionId: '20261230T120000Z-full',
        tonightStatus: 'ok',
        tonightObservations: [],
      }),
      'utf8',
    );
    printed.length = 0;
    expect(
      await main(
        [
          'daily-exception-report',
          '--input',
          night3InputPath,
          '--history',
          historyPath,
          '--history-out',
          historyPath,
        ],
        deps,
      ),
    ).toBe(0);
    const night3Report = JSON.parse(printed.join('\n')) as {
      repairWorkOrders: unknown[];
      clearedDirectories: string[];
    };
    expect(night3Report.repairWorkOrders).toHaveLength(0);
    expect(night3Report.clearedDirectories).toEqual(['il-county-alpha']);
    const savedHistory = JSON.parse(await readFile(historyPath, 'utf8')) as {
      nights: { day: string; unexpectedLostTotal: number }[];
    };
    expect(savedHistory.nights.map((n) => [n.day, n.unexpectedLostTotal])).toEqual([
      ['2026-12-28', 40],
      ['2026-12-29', 36],
      ['2026-12-30', 0],
    ]);
  });

  it('ar-counties-local validates arguments and runs locally without cloud environment variables', async () => {
    const calls: unknown[] = [];
    const { deps } = fixtureDeps();
    const arDeps: CliDeps = {
      ...deps,
      arCountiesLocal: (opts) => {
        calls.push(opts);
        return Promise.resolve({
          ok: true,
          today: opts.today,
          robotsAllowed: true,
          pagesAttempted: 2,
          countiesParsed: 1,
          rowOfficers: 5,
          justicesOfThePeace: 11,
          droppedContact: 0,
          renewedCounties: [],
          heldCounties: ['Cleburne County'],
          refused: [],
          failed: [],
          unreadLines: [],
          rows: [],
          outPath: null,
        });
      },
    };

    expect(await main(['ar-counties-local', '--state', 'AR'], arDeps)).toBe(2);
    expect(await main(['ar-counties-local', '--delay-ms', 'abc'], arDeps)).toBe(2);
    expect(await main(['ar-counties-local', '--as-of', 'bad-date'], arDeps)).toBe(2);

    printed.length = 0;
    expect(
      await main(
        [
          'ar-counties-local',
          '--county',
          'cleburne',
          '--delay-ms',
          '0',
          '--as-of',
          '2027-01-02',
          '--dry-run',
          '--json',
        ],
        arDeps,
      ),
    ).toBe(0);
    expect(calls).toHaveLength(1);
    const out = JSON.parse(printed.join('\n')) as {
      ok: boolean;
      countiesParsed: number;
      justicesOfThePeace: number;
      heldCounties: string[];
    };
    expect(out).toMatchObject({
      ok: true,
      countiesParsed: 1,
      justicesOfThePeace: 11,
      heldCounties: ['Cleburne County'],
    });
  });

  it('exa-pilot runs --dry-run without EXA_API_KEY, writes GITHUB_STEP_SUMMARY, and rejects bad flags', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'exa-pilot-cli-'));
    const summaryPath = join(dir, 'summary.md');
    const printed: string[] = [];
    const logSpy = vi.spyOn(console, 'log').mockImplementation((...args: unknown[]) => {
      printed.push(args.map(String).join(' '));
    });
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      bucketCalls.memory = true;
      const base = defaultCliDeps();
      const { log } = captureLogger();
      const deps: CliDeps = {
        ...base,
        validateDataFiles: () => Promise.resolve(),
        makeLogger: () => log,
        loadEnv: () =>
          loadEnv(
            {
              DATA_BUCKET: 'fixture-bucket',
              DATA_ENDPOINT: 'http://localhost:8333',
              DATA_REGION: 'us-east-1',
              DATA_ACCESS_KEY_ID: 'fixture-access',
              DATA_SECRET_ACCESS_KEY: 'fixture-secret',
              GITHUB_STEP_SUMMARY: summaryPath,
            },
            log,
          ),
      };

      expect(
        await main(
          [
            'exa-pilot',
            '--dry-run',
            '--state',
            'CA',
            '--gap-classes',
            'off_ballot_notice,vacancy_writ',
            '--max-requests',
            '10',
            '--max-dollars',
            '0.50',
            '--verify',
          ],
          deps,
        ),
      ).toBe(0);
      expect(printed.join('\n')).toContain('## Exa Discovery Pilot');
      expect(printed.join('\n')).toContain('`dry-run`');
      expect(await readFile(summaryPath, 'utf8')).toContain('`off_ballot_notice`');

      // Invalid gap class and over-ceiling caps exit 2 before env.
      expect(await main(['exa-pilot', '--dry-run', '--gap-classes', 'bogus_class'], deps)).toBe(2);
      expect(await main(['exa-pilot', '--dry-run', '--max-requests', '251'], deps)).toBe(2);
      expect(await main(['exa-pilot', '--dry-run', '--max-dollars', '2.01'], deps)).toBe(2);
    } finally {
      bucketCalls.memory = false;
      logSpy.mockRestore();
      errSpy.mockRestore();
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('filings special-watch runs the daily special-order watch caller over all 17 entries and rejects unknown flags', async () => {
    const preset = newMemoryBucket();
    bucketCalls.memory = true;
    bucketCalls.preset = preset;
    const { deps } = fixtureDeps();
    const errLines: string[] = [];
    vi.spyOn(console, 'error').mockImplementation((...parts: unknown[]) => {
      errLines.push(parts.map(String).join(' '));
    });

    expect(await main(['filings', 'special-watch', '--unknown', '1'], deps)).toBe(2);
    printed.length = 0;
    expect(await main(['filings', 'special-watch', '--dry-run'], deps)).toBe(0);
    expect(printed.some((line) => line.includes('filings special-watch: 17 watches'))).toBe(true);
  });

  it('adapter-health --from-bucket reads bucket reports and daily-exception-report --require-input fails on missing or empty input', async () => {
    const preset = newMemoryBucket();
    bucketCalls.memory = true;
    bucketCalls.preset = preset;
    const { deps } = fixtureDeps();

    printed.length = 0;
    expect(await main(['adapter-health', '--from-bucket', '--summary'], deps)).toBe(0);
    expect(printed.join('\n')).toContain('### Adapter drift & failure classification');

    const { deps: localDeps } = noEnvDeps({
      dailyExceptionReportDefaultPath: () => join(dir, 'absent-daily-exception-input.json'),
    });
    expect(await main(['daily-exception-report', '--require-input'], localDeps)).toBe(2);
    const emptyFile = join(dir, 'empty-daily-exception-input.json');
    await writeFile(emptyFile, '   \n', 'utf8');
    expect(
      await main(['daily-exception-report', '--input', emptyFile, '--require-input'], localDeps),
    ).toBe(2);
  });

  it('engine-dispatch plans daily engine dispatches and fallback promotions from a watches file', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'openseats-engine-dispatch-'));
    const watchesPath = join(dir, 'watches.json');
    await writeFile(
      watchesPath,
      JSON.stringify([
        {
          office_key: 'oh:census-390001:city-council',
          office_slug: 'oh-sample-city-council',
          state: 'OH',
          unit_key: 'census:390001',
          office_kind: 'municipal_board',
          term_start: null,
          field_routes: [
            {
              field: 'holder_name',
              primary_route: {
                source_id: 'oh-city-site',
                publisher: 'Sample City',
                url: 'https://sample-city.example.gov/council',
                health: 'broken',
                consecutive_failures: 3,
                last_checked_at: '2026-08-14T00:00:00.000Z',
                last_succeeded_at: '2026-08-10T00:00:00.000Z',
                cadence_days: 7,
              },
              fallback_route: {
                source_id: 'oh-auditor-hinkle',
                publisher: 'Ohio Auditor of State',
                url: 'https://ohioauditor.gov/financialreporting/hinkle.html',
                health: 'healthy',
                consecutive_failures: 0,
                last_checked_at: '2026-08-01T00:00:00.000Z',
                last_succeeded_at: '2026-08-01T00:00:00.000Z',
                cadence_days: 30,
              },
              active_route: 'primary',
              gap_latch: {
                latched: true,
                latched_at: '2026-08-10T00:00:00.000Z',
                latched_source: 'oh-city-site',
                latched_value_digest: 'a'.repeat(64),
                latched_summary: '5 council members',
                reopened_alarm_active: false,
                last_alarm_at: null,
              },
            },
          ],
        },
      ]),
      'utf8',
    );
    const { deps } = fixtureDeps();
    printed.length = 0;
    expect(
      await main(
        ['engine-dispatch', '--watches', watchesPath, '--day', '2026-08-15', '--summary'],
        deps,
      ),
    ).toBe(0);
    expect(
      printed.some(
        (line) =>
          line.includes('engine-dispatch day=2026-08-15') &&
          line.includes('offices=1') &&
          line.includes('fallbacks=1'),
      ),
    ).toBe(true);
  });
});
