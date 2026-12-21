import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { defaultCliDeps, main } from '../../cli.ts';
import type { CliDeps } from '../../cli.ts';
import { NO_FETCHER, createRunContext } from '../../lib/runner.ts';
import { captureLogger } from '../../testing/capture-log.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import { BUILD_ENV } from '../build-testing.ts';
import { fakeRepo, fakeEntries } from './__fixtures__/fake/zz-fake-adapter.ts';
import { STATE_ADAPTERS } from './adapters.ts';
import { moneyStateCommand } from './run.ts';

const USAGE = 'usage: pnpm run pipeline money-state --state <ST|all>';
const DRAFT_USAGE = 'usage: pnpm run pipeline money-state --state <ST> --draft --out <dir>';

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

  it('--state ZZ-TOWN is accepted and --state zz-town exits 2', async () => {
    // The test's environment loader throws, so reaching it proves the argument was accepted.
    await expect(main(['money-state', '--state', 'ZZ-TOWN'], cliDeps())).rejects.toThrow(
      'a refused argument reads no environment',
    );
    await expect(main(['money-state', '--state=ZZ-TOWN'], cliDeps())).rejects.toThrow(
      'a refused argument reads no environment',
    );
    await expect(
      main(['money-state', '--state', 'ZZ-TOWN', '--draft', '--out', 'drafts/zz-town'], cliDeps()),
    ).rejects.toThrow('a refused argument reads no environment');
    expect(errors).toEqual([]);
    expect(await main(['money-state', '--state', 'zz-town'], cliDeps())).toBe(2);
    expect(await main(['money-state', '--state', 'ZZ-'], cliDeps())).toBe(2);
    expect(await main(['money-state', '--state', 'ZZ-TOWNSHIPS'], cliDeps())).toBe(2);
    // One --state only, and a local scope never in a list.
    expect(await main(['money-state', '--state', 'ZZ-TOWN', '--state', 'WA'], cliDeps())).toBe(2);
    expect(await main(['money-state', '--state', 'WA,ZZ-TOWN'], cliDeps())).toBe(2);
    // Another command does not take a local scope.
    expect(await main(['money-state-due', '--state', 'ZZ-TOWN', '--days', '1'], cliDeps())).toBe(2);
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
    // The repository's registry without la-ethics: the fixture repository reviews LA, and none of
    // the other registered states.
    const registered = STATE_ADAPTERS.filter((entry) => entry.id !== 'la-ethics');
    expect(registered).toHaveLength(STATE_ADAPTERS.length - 1);
    expect(
      await moneyStateCommand(
        ctx,
        { state: 'all' },
        { repoRoot: fakeRepo(), adapters: registered },
      ),
    ).toBe(0);
    expect(lines.map((line) => line.parsed['event'])).toEqual([
      'money_state.none_reviewed',
      'money_state.none_reviewed',
    ]);
    expect(bucket.keys()).toEqual([]);
  });
});

describe('the money-state --draft command line', () => {
  it('--draft without --out exits 2', async () => {
    expect(await main(['money-state', '--state', 'WA', '--draft'], cliDeps())).toBe(2);
    expect(errors).toEqual([DRAFT_USAGE]);
  });

  it('--out without --draft exits 2', async () => {
    expect(await main(['money-state', '--state', 'WA', '--out', 'drafts/wa'], cliDeps())).toBe(2);
    expect(errors).toEqual([DRAFT_USAGE]);
  });

  it('--state all --draft --out <dir> exits 2', async () => {
    expect(
      await main(['money-state', '--state', 'all', '--draft', '--out', 'drafts/all'], cliDeps()),
    ).toBe(2);
    expect(errors).toEqual([DRAFT_USAGE]);
  });

  it('a draft with a dry run, another option, a value on --draft or --draft twice exits 2', async () => {
    const argv = ['money-state', '--state', 'WA', '--draft', '--out', 'drafts/wa'];
    expect(await main([...argv, '--dry-run'], cliDeps())).toBe(2);
    expect(await main([...argv, '--days', '1'], cliDeps())).toBe(2);
    expect(await main([...argv, '--draft'], cliDeps())).toBe(2);
    expect(
      await main(['money-state', '--state', 'WA', '--draft=yes', '--out', 'drafts/wa'], cliDeps()),
    ).toBe(2);
  });

  it('--state <ST> --draft --out <dir> passes the usage check and goes on to read the environment', async () => {
    // The test's environment loader throws, so reaching it proves the arguments were accepted.
    await expect(
      main(['money-state', '--state', 'WA', '--draft', '--out', 'drafts/wa'], cliDeps()),
    ).rejects.toThrow('a refused argument reads no environment');
    expect(errors).toEqual([]);
  });
});
