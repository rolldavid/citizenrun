import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { defaultCliDeps, main } from '../../cli.ts';
import type { CliDeps } from '../../cli.ts';
import { NO_FETCHER, createRunContext } from '../../lib/runner.ts';
import { captureLogger } from '../../testing/capture-log.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import { BUILD_ENV } from '../build-testing.ts';
import { fakeRepo, fakeEntries } from './__fixtures__/fake/zz-fake-adapter.ts';
import { moneyStateCommand } from './run.ts';

const USAGE = 'usage: pnpm run pipeline money-state --state <ST|all>';

let errors: string[] = [];

beforeEach(() => {
  errors = [];
  vi.spyOn(console, 'error').mockImplementation((...parts: unknown[]) => {
    errors.push(parts.map(String).join(' '));
  });
});

afterEach(() => {
  vi.restoreAllMocks();
});

/** The command line with no data-file check, and an environment a refused argument never reads. */
function cliDeps(): CliDeps {
  const { log } = captureLogger();
  return {
    ...defaultCliDeps(),
    validateDataFiles: () => Promise.resolve(),
    loadEnv: () => {
      throw new Error('a refused argument reads no environment');
    },
    makeLogger: () => log,
    makeFetcher: () => Promise.resolve(null),
  };
}

describe('the money-state command line', () => {
  it('money-state with no --state exits 2', async () => {
    expect(await main(['money-state'], cliDeps())).toBe(2);
    expect(errors).toEqual([USAGE]);
  });

  it('--state WA,TX exits 2', async () => {
    expect(await main(['money-state', '--state', 'WA,TX'], cliDeps())).toBe(2);
    expect(errors).toEqual([USAGE]);
  });

  it('any other option, a dry run or a code that is not a state exits 2', async () => {
    expect(await main(['money-state', '--state', 'WA', '--out', 'x'], cliDeps())).toBe(2);
    expect(await main(['money-state', '--state', 'WA', '--dry-run'], cliDeps())).toBe(2);
    expect(await main(['money-state', '--state', 'wa'], cliDeps())).toBe(2);
  });

  it('--state all with no reviewed state exits 0 and logs money_state.none_reviewed', async () => {
    const { log, lines } = captureLogger();
    const bucket = createMemoryBucket();
    const ctx = createRunContext({
      env: { ...BUILD_ENV, PIPELINE_RUN_ID: 'fixture-money-state-cli' },
      now: new Date('2026-06-01T12:00:00.000Z'),
      bucket,
      fetcher: NO_FETCHER,
      log,
    });
    // Only ZX is registered here, and its donor table has no reviewed_on.
    const zx = fakeEntries().filter((entry) => entry.state === 'ZX');
    expect(
      await moneyStateCommand(ctx, { state: 'all' }, { repoRoot: fakeRepo(), adapters: zx }),
    ).toBe(0);
    // The repository's registry registers no state yet.
    expect(await moneyStateCommand(ctx, { state: 'all' }, { repoRoot: fakeRepo() })).toBe(0);
    expect(lines.map((line) => line.parsed['event'])).toEqual([
      'money_state.none_reviewed',
      'money_state.none_reviewed',
    ]);
    expect(bucket.keys()).toEqual([]);
  });
});
