import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { main, defaultCliDeps } from '../../cli.ts';
import type { CliDeps } from '../../cli.ts';
import { repoRoot } from '../../lib/paths.ts';
import { NO_FETCHER } from '../../lib/runner.ts';
import { fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import type { MemoryBucket } from '../../testing/memory-bucket.ts';
import { NOW, expected, keyOf, minutesAfter } from './__fixtures__/zz-replay.ts';
import type { Dispatcher } from './executor.ts';
import { LedgerEventSchema, foldLedger } from './ledger.ts';
import type { ProposedDispatch } from './plan.ts';
import { decisionsOf } from './plan.ts';
import {
  ReplayPlanMissing,
  runReplayExecute,
  runReplayPlan,
  runReplayResume,
  runReplayShadow,
  runReplayStop,
} from './run.ts';
import type { ReplayScopeOptions } from './run.ts';
import { missingParity } from './shadow.ts';
import {
  ImmutableConflict,
  ReplayLedgerError,
  putImmutable,
  readEvents,
  readShadows,
  replayKeys,
  writeEvent,
} from './store.ts';

function ctxAt(bucket: MemoryBucket, at: string) {
  return fixtureContext({ bucket, fetcher: NO_FETCHER, now: new Date(at) });
}

function scope(states: string[], fields: Partial<ReplayScopeOptions> = {}): ReplayScopeOptions {
  return {
    states,
    partitions: ['results.weekly'],
    repairs: [],
    windowDays: 9,
    repoRoot: repoRoot(),
    ...fields,
  };
}

describe('the replay store', () => {
  it('writes each object once: the same bytes change nothing, other bytes are refused', async () => {
    const bucket = createMemoryBucket();
    const event = expected(keyOf('results.history', 'WA', 'from-2018'));
    expect(await writeEvent(bucket, event)).toBe('written');
    expect(await writeEvent(bucket, event)).toBe('unchanged');
    await expect(writeEvent(bucket, { ...event, at: NOW })).rejects.toThrow(ImmutableConflict);
    expect(bucket.keys()).toEqual([replayKeys.expected(event.op)]);
    expect(await readEvents(bucket)).toEqual([event]);
  });

  it('refuses a ledger object kept under a key its content does not name', async () => {
    const bucket = createMemoryBucket();
    const event = expected(keyOf('results.history', 'WA', 'from-2018'));
    const other = expected(keyOf('results.history', 'KY', 'from-2018'));
    await putImmutable(bucket, replayKeys.expected(other.op), event, LedgerEventSchema);
    await expect(readEvents(bucket)).rejects.toThrow(ReplayLedgerError);
  });
});

describe('replay plan', () => {
  it('reads and writes nothing, and plans the same at the same instant', async () => {
    const bucket = createMemoryBucket();
    await writeEvent(bucket, expected(keyOf('results.weekly', 'WA', '2027-01-04')));
    const before = bucket.keys();
    const first = await runReplayPlan(ctxAt(bucket, NOW), scope(['WA', 'KY']));
    const again = await runReplayPlan(
      ctxAt(bucket, minutesAfter(NOW, 30)),
      scope(['KY', 'WA'], { asOf: NOW }),
    );
    expect(again).toEqual(first);
    expect(bucket.keys()).toEqual(before);
    // The stored WA entry is of other inputs than the checkout's: a new generation replaces it.
    expect(first.counts).toMatchObject({ due: 4, superseded: 1 });
    expect(first.writes).toHaveLength(4);
  });
});

describe('the shadow cycle and the executor', () => {
  it('two normal cycles and one interruption give parity, then one bounded dispatch goes out', async () => {
    const bucket = createMemoryBucket();
    const first = await runReplayShadow(ctxAt(bucket, NOW), { ...scope(['WA']), cycle: 'normal' });
    expect(first.shadow).toMatchObject({
      cycle: 'normal',
      passed: true,
      writes: { written: 2, unchanged: 0 },
    });
    expect(bucket.keys()).toContain(replayKeys.plan(first.plan.id));
    const second = await runReplayShadow(ctxAt(bucket, minutesAfter(NOW, 60)), {
      ...scope(['WA']),
      cycle: 'normal',
    });
    expect(second.shadow).toMatchObject({ passed: true, writes: { written: 0, unchanged: 0 } });
    expect(
      missingParity(await readShadows(bucket), ['results.weekly'], minutesAfter(NOW, 60)),
    ).toEqual(['results.weekly']);

    const interrupted = await runReplayShadow(ctxAt(bucket, minutesAfter(NOW, 120)), {
      ...scope(['KY', 'OR']),
      cycle: 'interruption',
    });
    expect(interrupted.shadow).toMatchObject({
      passed: true,
      writes: { written: 4, unchanged: 0 },
    });
    expect(interrupted.shadow.checks.resumed_same).toBe(true);
    // An interruption with too little to interrupt proves nothing.
    const thin = await runReplayShadow(ctxAt(bucket, minutesAfter(NOW, 125)), {
      ...scope(['KY']),
      cycle: 'interruption',
    });
    expect(thin.shadow.checks.resumed_same).toBe(false);
    expect(thin.shadow.passed).toBe(false);

    const latest = await runReplayShadow(ctxAt(bucket, minutesAfter(NOW, 130)), {
      ...scope(['WA']),
      cycle: 'normal',
    });
    expect(
      missingParity(await readShadows(bucket), ['results.weekly'], minutesAfter(NOW, 130)),
    ).toEqual([]);
    expect(
      missingParity(await readShadows(bucket), ['results.history'], minutesAfter(NOW, 130)),
    ).toEqual(['results.history']);

    const sent: ProposedDispatch[] = [];
    const gh: Dispatcher = {
      mode: 'gh',
      send: (dispatch) => {
        sent.push(dispatch);
        return Promise.resolve({ result: 'sent', errorClass: null });
      },
    };
    const result = await runReplayExecute(ctxAt(bucket, minutesAfter(NOW, 140)), {
      plan: latest.plan.id,
      max: 1,
      dispatcher: gh,
      repoRoot: repoRoot(),
    });
    expect(result.refused).toEqual([]);
    expect(sent.map((dispatch) => dispatch.line)).toEqual([
      'gh workflow run pipeline-results.yml --ref main -f command=results -f states=WA',
    ]);
    // Both missed Mondays of WA ride on the one run, each with its own first attempt.
    expect(sent[0]?.ops).toHaveLength(2);
    const after = await runReplayPlan(ctxAt(bucket, minutesAfter(NOW, 150)), scope(['WA']));
    expect(after.operations.map((entry) => entry.disposition)).toEqual(['in_flight', 'in_flight']);
    expect(after.dispatches).toEqual([]);
    const again = await runReplayExecute(ctxAt(bucket, minutesAfter(NOW, 150)), {
      plan: latest.plan.id,
      max: 1,
      dispatcher: gh,
      repoRoot: repoRoot(),
    });
    expect(again.refused).toEqual(['drift']);
    expect(sent).toHaveLength(1);
    await expect(
      runReplayExecute(ctxAt(bucket, NOW), {
        plan: 'rp-20270105T150000Z-000000000000',
        max: 1,
        dispatcher: gh,
        repoRoot: repoRoot(),
      }),
    ).rejects.toThrow(ReplayPlanMissing);
  });

  it('a shadow that interrupts resumes to the same decisions as one that does not', async () => {
    const plain = createMemoryBucket();
    const cut = createMemoryBucket();
    const a = await runReplayShadow(ctxAt(plain, NOW), { ...scope(['KY', 'WA']), cycle: 'normal' });
    const b = await runReplayShadow(ctxAt(cut, NOW), {
      ...scope(['KY', 'WA']),
      cycle: 'interruption',
    });
    expect(b.plan.id).toBe(a.plan.id);
    expect(plain.keys().filter((key) => key.includes('/ledger/'))).toEqual(
      cut.keys().filter((key) => key.includes('/ledger/')),
    );
    const replanned = await runReplayPlan(ctxAt(cut, NOW), scope(['KY', 'WA']));
    expect(decisionsOf(replanned)).toBe(decisionsOf(a.plan));
  });

  it('stop and resume: a stop holds the scope until lifted', async () => {
    const bucket = createMemoryBucket();
    const stop = await runReplayStop(ctxAt(bucket, NOW), {
      states: ['WA'],
      lanes: null,
      partitions: null,
    });
    const held = await runReplayPlan(ctxAt(bucket, minutesAfter(NOW, 1)), scope(['KY', 'WA']));
    expect(held.dispatches.map((dispatch) => dispatch.states)).toEqual([['KY']]);
    expect(await runReplayResume(ctxAt(bucket, minutesAfter(NOW, 2)), ['KY'])).toEqual([]);
    expect(await runReplayResume(ctxAt(bucket, minutesAfter(NOW, 2)), ['WA'])).toEqual([stop.id]);
    expect(foldLedger(await readEvents(bucket)).stops).toEqual([]);
    const free = await runReplayPlan(ctxAt(bucket, minutesAfter(NOW, 3)), scope(['KY', 'WA']));
    expect(free.dispatches.map((dispatch) => dispatch.states)).toEqual([['KY', 'WA']]);
  });
});

describe('the replay commands', () => {
  let errors: string[] = [];
  beforeEach(() => {
    errors = [];
    vi.spyOn(console, 'error').mockImplementation((...parts: unknown[]) => {
      errors.push(parts.map(String).join(' '));
    });
    vi.spyOn(console, 'log').mockImplementation(() => undefined);
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  const deps = (): CliDeps => ({
    ...defaultCliDeps(),
    validateDataFiles: () => Promise.resolve(),
    loadEnv: () => {
      throw new Error('a usage error reads no environment');
    },
  });

  it('a usage error exits 2 before the environment is read: an empty or all scope is never all', async () => {
    for (const argv of [
      ['replay', 'plan'],
      ['replay', 'plan', '--state', 'all'],
      ['replay', 'plan', '--state', 'US'],
      ['replay', 'plan', '--state', 'WA', '--partitions', 'results.everything'],
      ['replay', 'plan', '--state', 'WA', '--repair', 'crawl.everything'],
      ['replay', 'plan', '--state', 'WA', '--repair', 'results.history@FROM'],
      ['replay', 'plan', '--state', 'WA', '--days', '15'],
      ['replay', 'plan', '--state', 'WA', '--as-of', '2027-01-05'],
      ['replay', 'plan', '--state', 'WA', '--cycle', 'normal'],
      ['replay', 'shadow', '--state', 'WA', '--dry-run'],
      ['replay', 'shadow', '--state', 'WA', '--cycle', 'twice'],
      ['replay', 'shadow', '--state', 'WA', '--as-of', '2027-01-05T15:00:00.000Z'],
      ['replay', 'execute', '--plan', 'rp-20270105T150000Z-000000000000'],
      ['replay', 'execute', '--plan', 'rp-20270105T150000Z-000000000000', '--target', 'production'],
      [
        'replay',
        'execute',
        '--plan',
        'rp-20270105T150000Z-000000000000',
        '--target',
        'staging',
        '--max',
        '4',
      ],
      [
        'replay',
        'execute',
        '--plan',
        'rp-20270105T150000Z-000000000000',
        '--target',
        'staging',
        '--dispatch',
        'api',
      ],
      ['replay', 'execute', '--plan', 'latest', '--target', 'staging'],
      ['replay', 'stop'],
      ['replay', 'stop', '--state', 'WA', '--lanes', 'urgent'],
      ['replay', 'resume'],
      ['replay', 'resume', '--state', 'WA', '--lanes', 'live'],
    ]) {
      expect(await main(argv, deps()), argv.join(' ')).toBe(2);
    }
    expect(errors.some((line) => line.includes('a usage error reads no environment'))).toBe(false);
  });

  it('is listed in --help', async () => {
    const printed: string[] = [];
    vi.spyOn(console, 'log').mockImplementation((...parts: unknown[]) => {
      printed.push(parts.map(String).join(' '));
    });
    expect(await main(['--help'], deps())).toBe(0);
    const help = printed.join('\n');
    for (const name of [
      'replay plan',
      'replay shadow',
      'replay execute',
      'replay stop',
      'replay resume',
    ]) {
      expect(help).toContain(`  ${name} `);
    }
  });
});
