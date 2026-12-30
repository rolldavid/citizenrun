import {
  ENGINE_LOOK_KEY,
  ENGINE_REPORT_KEY,
  ENGINE_SWITCH_KEY,
  EngineLookFileSchema,
  EngineReportSchema,
  EngineSwitchFileSchema,
} from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { repoRoot } from '../lib/paths.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import type { MemoryBucket } from '../testing/memory-bucket.ts';
import { CUT_CHAINS_PREFIX, VALVE_STATE_BEFORE_KEY, VALVE_STATE_KEY } from './files.ts';
import { CutChainSchema, ValveStateSchema } from './plan.ts';
import type { ValveState } from './plan.ts';
import type { FakeRun } from './testing.ts';
import { FakeGitHub } from './testing.ts';
import { runCommand, runValve } from './valve.ts';
import type { ValveInput, ValveResult } from './valve.ts';
import { readEngineWorkflows } from './workflows.ts';
import type { EngineWorkflow, Timer } from './workflows.ts';

const MINUTE_MS = 60_000;
const at = (text: string): Date => new Date(`${text}:00.000Z`);

const timer = (cron: string, more: Partial<Timer> = {}): Timer => ({
  cron,
  timezone: null,
  catchUp: 'once',
  step: 'data',
  looksBack: false,
  ...more,
});
const workflow = (
  file: string,
  timers: readonly Timer[],
  more: Partial<EngineWorkflow> = {},
): EngineWorkflow => ({
  file,
  timers,
  group: file,
  keepsWaiting: true,
  takesCatchUp: true,
  finishes: null,
  ...more,
});

class Engine {
  readonly bucket: MemoryBucket;
  readonly github: FakeGitHub;
  readonly said: string[] = [];
  dryRun = false;
  paused: readonly string[] = [];

  constructor(workflows: readonly EngineWorkflow[], start: string) {
    this.github = new FakeGitHub(workflows, at(start));
    this.bucket = createMemoryBucket({ now: () => this.github.now });
  }

  async set(on: boolean): Promise<void> {
    await this.bucket.putJson(
      ENGINE_SWITCH_KEY,
      { version: 1, on, changed_at: this.github.now.toISOString() },
      EngineSwitchFileSchema,
    );
  }

  parts(): Omit<ValveInput, 'dryRun' | 'asIf'> {
    return {
      bucket: this.bucket,
      github: this.github,
      readWorkflows: () => Promise.resolve({ workflows: this.github.workflows, problems: [] }),
      readPaused: () => Promise.resolve(this.paused),
      now: () => this.github.now,
      say: (line) => this.said.push(line),
    };
  }

  look(): Promise<ValveResult> {
    return runValve({ ...this.parts(), dryRun: this.dryRun });
  }

  async state(): Promise<ValveState> {
    const state = await this.bucket.getJson(VALVE_STATE_KEY, ValveStateSchema);
    if (state === null) {
      throw new Error('no state');
    }
    return state;
  }

  /** Lets time pass with a look every quarter of an hour. */
  async until(text: string): Promise<void> {
    while (this.github.now < at(text)) {
      const next = new Date(this.github.now.getTime() + 15 * MINUTE_MS);
      this.github.advance(next < at(text) ? next : at(text));
      await this.look();
    }
  }

  async report() {
    const report = await this.bucket.getJson(ENGINE_REPORT_KEY, EngineReportSchema);
    if (report === null) {
      throw new Error('no report');
    }
    return report;
  }

  caughtUp(): FakeRun[] {
    return this.github.runs.filter((run) => run.event === 'workflow_dispatch');
  }

  off(): string[] {
    return [...this.github.state].flatMap(([file, state]) => (state === 'active' ? [] : [file]));
  }
}

const daily = workflow('pipeline-daily.yml', [timer('0 6 * * *')]);
const weekly = workflow('pipeline-weekly.yml', [timer('0 7 * * 1')]);

describe('turning the engine off and on', () => {
  it('turns every workflow off, runs nothing, and runs a missed timer once', async () => {
    const engine = new Engine([daily, weekly], '2026-12-01T00:00');
    await engine.set(true);
    await engine.until('2026-12-02T10:00');
    expect(engine.off()).toEqual([]);
    await engine.set(false);
    await engine.until('2026-12-20T10:00');
    expect(engine.off()).toEqual(['pipeline-daily.yml', 'pipeline-weekly.yml']);
    expect(engine.github.runs).toHaveLength(2);
    expect(await engine.report()).toMatchObject({ state: 'off', turned_off: 2, finishing: [] });

    await engine.set(true);
    await engine.until('2026-12-20T14:00');
    expect(engine.off()).toEqual([]);
    expect(engine.caughtUp().map((run) => [run.file, run.inputs])).toEqual([
      ['pipeline-daily.yml', { catch_up: '0 6 * * *', missed_since: '2026-12-02T06:00:00.000Z' }],
      ['pipeline-weekly.yml', { catch_up: '0 7 * * 1', missed_since: '2026-11-30T07:00:00.000Z' }],
    ]);
    expect(await engine.report()).toMatchObject({
      state: 'on',
      catch_up: { total: 2, done: 2, waiting: [], running: [], failed: [] },
    });
  });

  it('holds for a month and for a year', async () => {
    const yearly = workflow('pipeline-yearly.yml', [timer('23 6 20 10 *')]);
    const engine = new Engine([daily, yearly], '2026-01-10T12:00');
    await engine.set(false);
    await engine.look();
    engine.github.now = at('2026-02-10T12:00');
    await engine.set(true);
    await engine.until('2026-02-10T14:00');
    // 20 October did not lie in the month.
    expect(engine.caughtUp().map((run) => run.file)).toEqual(['pipeline-daily.yml']);
    await engine.set(false);
    await engine.look();
    engine.github.now = at('2027-02-10T12:00');
    await engine.set(true);
    await engine.until('2027-02-10T16:00');
    expect(engine.caughtUp().map((run) => run.file)).toEqual([
      'pipeline-daily.yml',
      'pipeline-daily.yml',
      'pipeline-yearly.yml',
    ]);
  });

  it('changes nothing when the switch went off and on between two looks', async () => {
    const engine = new Engine([daily], '2026-12-01T05:50');
    await engine.set(true);
    await engine.look();
    await engine.set(false);
    engine.github.advance(at('2026-12-01T05:55'));
    await engine.set(true);
    await engine.until('2026-12-01T09:00');
    expect(engine.caughtUp()).toEqual([]);
    expect(engine.github.runs).toHaveLength(1);
  });

  it('gets over on, off and on again within minutes', async () => {
    const engine = new Engine([daily, weekly], '2026-12-07T05:00');
    await engine.set(false);
    await engine.look();
    engine.github.advance(at('2026-12-07T08:00'));
    await engine.set(true);
    await engine.look();
    await engine.set(false);
    await engine.look();
    await engine.set(true);
    await engine.look();
    await engine.until('2026-12-07T12:00');
    expect(engine.off()).toEqual([]);
    expect(engine.caughtUp().filter((run) => run.conclusion === 'success')).toHaveLength(2);
  });

  it('starts with nothing remembered and the switch already off', async () => {
    const engine = new Engine([daily], '2026-12-01T00:00');
    await engine.set(false);
    await engine.look();
    expect(engine.off()).toEqual(['pipeline-daily.yml']);
  });

  it('leaves off what a person turned off', async () => {
    const engine = new Engine([daily, weekly], '2026-12-01T00:00');
    engine.github.state.set('pipeline-weekly.yml', 'disabled_manually');
    await engine.set(false);
    await engine.until('2026-12-09T00:00');
    await engine.set(true);
    await engine.until('2026-12-09T05:00');
    expect(engine.off()).toEqual(['pipeline-weekly.yml']);
    expect(engine.caughtUp().map((run) => run.file)).toEqual(['pipeline-daily.yml']);
  });

  it('leaves a paused workflow off, and catches it up once its pause is over', async () => {
    const engine = new Engine([daily, weekly], '2026-12-01T00:00');
    await engine.set(true);
    await engine.until('2026-12-02T10:00');
    await engine.set(false);
    await engine.until('2026-12-04T10:00');
    engine.paused = [daily.file];
    await engine.set(true);
    await engine.until('2026-12-06T10:00');
    expect(engine.off()).toEqual([daily.file]);
    expect(engine.caughtUp()).toEqual([]);
    expect(await engine.report()).toMatchObject({ state: 'on', catch_up: { total: 0 } });
    engine.paused = [];
    await engine.until('2026-12-07T12:00');
    expect(engine.off()).toEqual([]);
    expect(engine.caughtUp()).toHaveLength(1);
  });

  it('starts nothing for a workflow that was paused before its catch-up began', async () => {
    const engine = new Engine([daily, weekly], '2026-12-01T00:00');
    await engine.set(true);
    await engine.until('2026-12-02T10:00');
    await engine.set(false);
    await engine.until('2026-12-04T05:30');
    await engine.set(true);
    await engine.until('2026-12-04T05:45'); // Left to its regular time at six.
    engine.github.state.set(daily.file, 'disabled_manually');
    engine.paused = [daily.file];
    await engine.until('2026-12-05T10:00');
    expect(engine.off()).toEqual([daily.file]);
    expect(engine.caughtUp()).toEqual([]);
    expect(await engine.report()).toMatchObject({ state: 'on' });
  });

  it('starts nothing for a paused workflow that GitHub still has turned on', async () => {
    const late = workflow('pipeline-late.yml', [timer('0 7 * * 1', { step: 'checks' })]);
    const engine = new Engine([daily, late], '2026-12-01T00:00');
    await engine.set(true);
    await engine.until('2026-12-02T10:00');
    await engine.set(false);
    await engine.until('2026-12-08T10:00');
    await engine.set(true);
    await engine.look();
    expect(await engine.report()).toMatchObject({ catch_up: { waiting: [{ name: 'late' }] } });
    engine.paused = [late.file];
    await engine.until('2026-12-08T18:00');
    expect(engine.off()).toEqual([]);
    expect(engine.caughtUp().map((run) => run.file)).toEqual([daily.file]);
    expect(await engine.report()).toMatchObject({ state: 'on' });
  });

  it('waits for as long as its group works off what else was missed', async () => {
    const often = workflow('a-often.yml', [timer('0 3 * * *', { catchUp: 'each' })]);
    const monthly = workflow('b-monthly.yml', [timer('13 4 1 * *')], { group: often.file });
    const engine = new Engine([often, monthly], '2026-11-10T00:00');
    engine.github.minutes = () => 300;
    await engine.set(false);
    await engine.look();
    await engine.until('2026-12-20T00:00');
    await engine.set(true);
    await engine.until('2026-12-31T00:00');
    const files = engine.caughtUp().map((run) => run.file);
    expect(files.filter((file) => file === often.file)).toHaveLength(40);
    expect(files.at(-1)).toBe(monthly.file);
    expect(await engine.report()).toMatchObject({ state: 'on', catch_up: { failed: [] } });
  });

  describe('in a group with more work than a day holds', () => {
    // Its runs take longer than the time between them, and when the turn of its step has come, after
    // two long ones, one of them always waits.
    const first = workflow('a-first.yml', [timer('0 5 1 * *', { step: 'sources' })]);
    const second = workflow('b-second.yml', [timer('0 5 1 * *', { step: 'base' })]);
    const crowded = async (queue: { often: boolean; rare: boolean }) => {
      const often = workflow('pipeline-often.yml', [timer('0 */3 * * *', { step: 'records' })], {
        group: 'records',
        keepsWaiting: queue.often,
      });
      const rare = workflow(
        'pipeline-rare.yml',
        ['19 8 * * 6', '41 9 2 * *', '17 6 1 1,7 *'].map((cron) =>
          timer(cron, { step: 'records' }),
        ),
        { group: 'records', keepsWaiting: queue.rare },
      );
      const engine = new Engine([first, second, often, rare], '2026-12-30T00:00');
      engine.github.minutes = (run) =>
        run.file === often.file ? 240 : run.file === rare.file ? 60 : 2000;
      await engine.set(false);
      await engine.until('2027-01-03T12:00');
      await engine.set(true);
      let most = 0;
      while (engine.github.now < at('2027-01-15T00:00')) {
        await engine.until(
          new Date(engine.github.now.getTime() + 60 * MINUTE_MS).toISOString().slice(0, 16),
        );
        const open = engine.caughtUp().filter((run) => run.endedAt === null);
        most = Math.max(most, open.filter((run) => run.file === rare.file).length);
      }
      return { engine, most, rarely: engine.caughtUp().filter((run) => run.file === rare.file) };
    };

    it('lets what was missed join the waiting runs after a day, one at a time', async () => {
      const { engine, most, rarely } = await crowded({ often: true, rare: true });
      expect(rarely.map((run) => `${run.cron} ${String(run.conclusion)}`).sort()).toEqual([
        '17 6 1 1,7 * success',
        '19 8 * * 6 success',
        '41 9 2 * * success',
      ]);
      expect(most).toBe(1);
      expect(engine.github.replaced).toBe(0);
      // For a day it only waits: a free place could still come.
      const turn = engine.caughtUp().find((run) => run.file === second.file)?.endedAt;
      const joined = Math.min(...rarely.map((run) => run.createdAt.getTime()));
      expect(joined - (turn?.getTime() ?? 0)).toBeGreaterThan(24 * 60 * MINUTE_MS);
      expect(joined - (turn?.getTime() ?? 0)).toBeLessThan(26 * 60 * MINUTE_MS);
      expect((await engine.report()).catch_up.failed).toEqual([]);
    });

    it('but not where a waiting run would take the place of another, by any file of the group', async () => {
      for (const queue of [
        { often: false, rare: true },
        { often: true, rare: false },
      ]) {
        const { rarely } = await crowded(queue);
        expect(rarely).toEqual([]);
      }
    });
  });

  it('gives up a missed run that never finds its group free, and says so', async () => {
    // One keeps the group they share busy from its first run on; the other looks back, and waits.
    const shared = { group: 'shared', keepsWaiting: false };
    const often = workflow('pipeline-often.yml', [timer('*/20 * * * *')], shared);
    const rare = workflow(
      'pipeline-rare.yml',
      [timer('0 7 * * 1', { looksBack: true, step: 'checks' })],
      shared,
    );
    const engine = new Engine([often, rare], '2026-12-06T00:00');
    await engine.set(true);
    await engine.look();
    await engine.set(false);
    await engine.until('2026-12-08T00:00');
    await engine.set(true);
    await engine.until('2026-12-11T00:00');
    expect(await engine.report()).toMatchObject({
      state: 'catching_up',
      catch_up: { waiting: [{ name: 'rare' }] },
    });
    await engine.until('2026-12-12T12:00');
    expect(await engine.report()).toMatchObject({
      state: 'on',
      catch_up: { failed: [{ name: 'rare' }] },
    });
    expect(engine.caughtUp().map((run) => run.file)).not.toContain(rare.file);
  });

  it('turns on only what is off the way it turned it off', async () => {
    const engine = new Engine([daily, weekly], '2026-12-01T00:00');
    await engine.set(false);
    await engine.look();
    engine.github.state.set(weekly.file, 'disabled_inactivity');
    await engine.set(true);
    await engine.look();
    expect(engine.off()).toEqual([weekly.file]);
  });

  it('leaves the waiting runs alone of a workflow it does not cover', async () => {
    const other = workflow('other.yml', [timer('0 6 * * *')]);
    const engine = new Engine([daily, other], '2026-12-01T05:30');
    const parts = engine.parts();
    engine.parts = () => ({
      ...parts,
      readWorkflows: () => Promise.resolve({ workflows: [daily], problems: [] }),
    });
    engine.github.minutes = () => 60;
    engine.github.add(other.file, 'workflow_dispatch', '', {});
    engine.github.advance(at('2026-12-01T06:00'));
    await engine.set(false);
    await engine.look();
    expect(engine.off()).toEqual([daily.file]);
    await engine.until('2026-12-01T08:00');
    expect(engine.github.runs.map((run) => run.conclusion)).toEqual([
      'success',
      'success',
      'success',
    ]);
  });

  it('turns off again what somebody turned on meanwhile', async () => {
    const engine = new Engine([daily], '2026-12-01T00:00');
    await engine.set(false);
    await engine.look();
    engine.github.state.set('pipeline-daily.yml', 'active');
    await engine.look();
    expect(engine.off()).toEqual(['pipeline-daily.yml']);
  });
});

describe('what runs or waits when the engine is turned off', () => {
  const busy = workflow('pipeline-busy.yml', [timer('0 6 * * *'), timer('0 7 * * *')]);

  it('lets a run finish, cancels one that only waits, and counts that as missed', async () => {
    const engine = new Engine([busy], '2026-12-01T05:00');
    engine.github.minutes = () => 120;
    await engine.set(true);
    engine.github.advance(at('2026-12-01T07:15'));
    await engine.set(false);
    await engine.look();
    expect(engine.github.runs.map((run) => run.conclusion)).toEqual([null, 'cancelled']);
    expect((await engine.report()).finishing).toEqual([{ name: 'busy', every: null }]);
    await engine.until('2026-12-01T09:00');
    expect(engine.github.runs.map((run) => run.conclusion)).toEqual(['success', 'cancelled']);
    expect((await engine.report()).finishing).toEqual([]);
    await engine.set(true);
    await engine.until('2026-12-01T12:00');
    expect(engine.caughtUp().map((run) => run.cron)).toEqual(['0 7 * * *']);
  });

  it('leaves a waiting run that a person started', async () => {
    const engine = new Engine([busy], '2026-12-01T05:00');
    engine.github.minutes = () => 90;
    engine.github.advance(at('2026-12-01T06:05'));
    engine.github.add('pipeline-busy.yml', 'workflow_dispatch', '', { states: 'WA' });
    engine.github.advance(at('2026-12-01T07:05'));
    await engine.set(false);
    await engine.until('2026-12-01T09:00');
    expect(engine.github.runs.map((run) => [run.event, run.conclusion])).toEqual([
      ['schedule', 'success'],
      ['workflow_dispatch', 'success'],
      ['schedule', 'cancelled'],
    ]);
  });

  it('keeps a workflow on until it has finished what it began, but not for ever', async () => {
    const collect = workflow('pipeline-collect.yml', [timer('17 * * * *', { catchUp: 'none' })], {
      finishes: 'ai-batches/open/',
    });
    const engine = new Engine([daily, collect], '2026-12-01T00:00');
    await engine.bucket.putBytes('ai-batches/open/one.json', new Uint8Array([1]), 'text/plain');
    await engine.set(false);
    await engine.until('2026-12-01T05:00');
    expect(engine.off()).toEqual(['pipeline-daily.yml']);
    expect((await engine.report()).finishing).toEqual([{ name: 'collect', every: null }]);
    await engine.bucket.delete(['ai-batches/open/one.json']);
    await engine.look();
    expect(engine.off()).toHaveLength(2);

    const stuck = new Engine([collect], '2026-12-01T00:00');
    await stuck.bucket.putBytes('ai-batches/open/one.json', new Uint8Array([1]), 'text/plain');
    await stuck.set(false);
    await stuck.until('2026-12-04T01:00');
    expect(stuck.off()).toHaveLength(1);
  });
});

describe('catching up', () => {
  const sources = workflow('a-sources.yml', [timer('0 3 * * 1', { step: 'sources' })]);
  const money = workflow('b-money.yml', [timer('0 4 * * 1', { step: 'money' })]);
  const bundle = workflow('c-bundle.yml', [timer('0 5 * * 1', { step: 'bundle' })]);
  const fresh = workflow('d-new.yml', [timer('0 6 * * 1')]);

  async function missed(workflows: readonly EngineWorkflow[]): Promise<Engine> {
    const engine = new Engine(workflows, '2026-12-05T00:00');
    await engine.set(false);
    await engine.look();
    engine.github.now = at('2026-12-08T00:00');
    await engine.set(true);
    return engine;
  }

  it('goes step by step, and a job without a step comes before the bundle', async () => {
    const engine = await missed([bundle, fresh, money, sources]);
    await engine.until('2026-12-08T06:00');
    expect(engine.caughtUp().map((run) => run.file)).toEqual([
      'a-sources.yml',
      'b-money.yml',
      'd-new.yml',
      'c-bundle.yml',
    ]);
    const [first, second] = engine.caughtUp();
    expect(second?.createdAt.getTime()).toBeGreaterThanOrEqual(first?.endedAt?.getTime() ?? 0);
  });

  it('does not wait for ever for a step that hangs', async () => {
    const engine = await missed([money, sources]);
    engine.github.minutes = (run) => (run.file === 'a-sources.yml' ? 100_000 : 30);
    await engine.until('2026-12-08T07:30');
    expect(engine.caughtUp()).toHaveLength(1);
    await engine.until('2026-12-08T09:00');
    expect(engine.caughtUp().map((run) => run.file)).toEqual(['a-sources.yml', 'b-money.yml']);
  });

  it('runs one at a time for each group and never replaces a waiting run', async () => {
    const many = workflow(
      'pipeline-many.yml',
      ['0 1', '0 2', '0 3', '0 4'].map((time) => timer(`${time} * * 1`)),
      { keepsWaiting: false, group: 'shared' },
    );
    const other = workflow('pipeline-other.yml', [timer('0 1 * * 1'), timer('5 0 * * *')], {
      keepsWaiting: false,
      group: 'shared',
    });
    const engine = await missed([many, other]);
    engine.github.minutes = () => 50;
    await engine.until('2026-12-08T20:00');
    expect(engine.github.replaced).toBe(0);
    const runs = engine.github.runs.filter((run) => run.conclusion === 'success');
    expect(runs.filter((run) => run.event === 'workflow_dispatch')).toHaveLength(6);
    for (const run of runs) {
      const beside = runs.filter(
        (one) =>
          one !== run &&
          (one.begunAt ?? at('2030-01-01T00:00')) < (run.endedAt ?? at('2000-01-01T00:00')) &&
          (run.begunAt ?? at('2030-01-01T00:00')) < (one.endedAt ?? at('2000-01-01T00:00')),
      );
      expect(beside).toEqual([]);
    }
  });

  it('starts nothing where a run that a person started is waiting', async () => {
    const engine = await missed([{ ...money, keepsWaiting: false }]);
    engine.github.minutes = (run) => (run.inputs.states === undefined ? 30 : 90);
    engine.github.state.set('b-money.yml', 'active');
    engine.github.add('b-money.yml', 'workflow_dispatch', '', { states: 'WA' });
    engine.github.add('b-money.yml', 'workflow_dispatch', '', { states: 'NY' });
    await engine.until('2026-12-08T08:00');
    expect(engine.github.replaced).toBe(0);
    expect(engine.caughtUp().map((run) => [run.inputs.states, run.conclusion])).toEqual([
      ['WA', 'success'],
      ['NY', 'success'],
      [undefined, 'success'],
    ]);
  });

  it('starts three at once and no more, and looks again while something waits', async () => {
    const engine = await missed(
      ['a', 'b', 'c', 'd', 'e'].map((name) => workflow(`${name}.yml`, [timer('0 4 * * 1')])),
    );
    engine.github.minutes = () => 60;
    await engine.look();
    expect(engine.caughtUp()).toHaveLength(3);
    expect((await engine.state()).look_again_at).toBe('2026-12-08T00:00:00.000Z');
    await engine.until('2026-12-08T00:45');
    expect(engine.caughtUp()).toHaveLength(3);
    await engine.until('2026-12-08T03:00');
    expect(engine.caughtUp()).toHaveLength(5);
    expect((await engine.state()).look_again_at).toBe('2026-12-09T03:00:00.000Z');
  });

  it('does not start a workflow that cannot stand in for its timer, and says so', async () => {
    const engine = await missed([{ ...money, takesCatchUp: false }, sources]);
    await engine.until('2026-12-08T04:00');
    expect(engine.caughtUp().map((run) => run.file)).toEqual(['a-sources.yml']);
    expect((await engine.report()).catch_up.failed).toEqual([{ name: 'b-money', every: 'week' }]);
  });

  it('lets a regular run take the place of a caught-up one', async () => {
    const engine = new Engine([daily], '2026-12-01T07:00');
    await engine.set(false);
    await engine.look();
    engine.github.now = at('2026-12-03T05:40');
    await engine.set(true);
    await engine.until('2026-12-03T08:00');
    expect(engine.caughtUp()).toEqual([]);
    expect(engine.github.runs.map((run) => run.event)).toEqual(['schedule']);
    expect((await engine.report()).catch_up).toMatchObject({ total: 1, done: 1 });
  });

  it('but runs a job that looks back a fixed time all the same', async () => {
    const due = workflow('pipeline-due.yml', [timer('0 6 * * *', { looksBack: true })]);
    const engine = new Engine([due], '2026-12-01T07:00');
    await engine.set(false);
    await engine.look();
    engine.github.now = at('2026-12-03T05:40');
    await engine.set(true);
    await engine.until('2026-12-03T08:00');
    expect(engine.caughtUp().map((run) => run.inputs.missed_since)).toEqual([
      '2026-12-01T06:00:00.000Z',
    ]);
  });

  it('runs `each` for every missed day, oldest first, and `none` not at all', async () => {
    const each = workflow('pipeline-each.yml', [timer('0 6 * * *', { catchUp: 'each' })]);
    const none = workflow('pipeline-none.yml', [timer('5 * * * *', { catchUp: 'none' })]);
    const engine = new Engine([each, none], '2026-12-01T07:00');
    await engine.set(false);
    await engine.look();
    engine.github.now = at('2026-12-05T07:00');
    await engine.set(true);
    await engine.until('2026-12-05T12:00');
    expect(engine.caughtUp().map((run) => [run.file, run.inputs.missed_since])).toEqual([
      ['pipeline-each.yml', '2026-12-02T06:00:00.000Z'],
      ['pipeline-each.yml', '2026-12-03T06:00:00.000Z'],
      ['pipeline-each.yml', '2026-12-04T06:00:00.000Z'],
      ['pipeline-each.yml', '2026-12-05T06:00:00.000Z'],
    ]);
  });

  it('goes on with the rest when it is turned off in the middle', async () => {
    const engine = await missed([sources, money, bundle]);
    await engine.until('2026-12-08T00:30');
    expect(engine.caughtUp().map((run) => run.file)).toEqual(['a-sources.yml']);
    await engine.set(false);
    await engine.until('2026-12-09T00:00');
    expect(engine.caughtUp()).toHaveLength(1);
    expect(engine.off()).toHaveLength(3);
    await engine.set(true);
    await engine.until('2026-12-09T04:00');
    expect(engine.caughtUp().map((run) => run.file)).toEqual([
      'a-sources.yml',
      'b-money.yml',
      'c-bundle.yml',
    ]);
  });

  it('starts the next part of a chain that was cut', async () => {
    const engine = await missed([sources, money]);
    await engine.bucket.putJson(
      `${CUT_CHAINS_PREFIX}b-money.yml.json`,
      {
        version: 1,
        file: 'b-money.yml',
        inputs: { command: 'chain', from: 'raw' },
        at: '2026-12-05T03:00:00.000Z',
      },
      CutChainSchema,
    );
    await engine.until('2026-12-08T06:00');
    expect(engine.caughtUp().map((run) => run.inputs)).toContainEqual({
      command: 'chain',
      from: 'raw',
    });
    expect(engine.caughtUp()).toHaveLength(3);
    expect(engine.bucket.keys().filter((key) => key.startsWith(CUT_CHAINS_PREFIX))).toEqual([]);
  });

  it('has the next part of a chain in its memory before the note is deleted', async () => {
    const engine = await missed([sources]);
    await engine.bucket.putJson(
      `${CUT_CHAINS_PREFIX}a-sources.yml.json`,
      { version: 1, file: sources.file, inputs: { from: 'raw' }, at: '2026-12-05T03:00:00.000Z' },
      CutChainSchema,
    );
    const remove = engine.bucket.delete.bind(engine.bucket);
    engine.bucket.delete = async (keys) => {
      await remove(keys);
      throw new Error('the machine was lost');
    };
    await expect(engine.look()).rejects.toThrow('the machine was lost');
    engine.bucket.delete = remove;
    await engine.until('2026-12-08T04:00');
    expect(engine.caughtUp().map((run) => run.inputs)).toContainEqual({ from: 'raw' });
  });
});

describe('GitHub makes a scheduled run some minutes after its time', () => {
  const quarterly = workflow('pipeline-quarterly.yml', [timer('41 12 2 1,4,7,10 *')]);
  const runsOf = (engine: Engine): string[] =>
    engine.github.runs
      .filter((run) => run.conclusion === 'success')
      .map((run) => `${run.event} ${run.cron}`);

  it('counts a time as missed whose run was not made yet when the workflow went off', async () => {
    const engine = new Engine([quarterly], '2027-01-02T12:00');
    engine.github.late = () => 14;
    await engine.set(true);
    await engine.look();
    engine.github.advance(at('2027-01-02T12:52'));
    await engine.set(false);
    await engine.look();
    expect(engine.off()).toEqual([quarterly.file]);
    await engine.until('2027-01-02T20:00');
    await engine.set(true);
    await engine.until('2027-01-02T23:00');
    expect(runsOf(engine)).toEqual(['workflow_dispatch 41 12 2 1,4,7,10 *']);
    expect(engine.caughtUp()[0]?.inputs.missed_since).toBe('2026-10-02T12:41:00.000Z');
  });

  it('but not one whose run was made, late or not', async () => {
    const engine = new Engine([quarterly], '2027-01-02T12:00');
    engine.github.late = () => 14;
    engine.github.minutes = () => 90;
    engine.github.advance(at('2027-01-02T12:56'));
    await engine.set(false);
    await engine.until('2027-01-02T20:00');
    await engine.set(true);
    await engine.until('2027-01-02T23:00');
    expect(runsOf(engine)).toEqual(['schedule 41 12 2 1,4,7,10 *']);
  });

  it('does not run a time twice that was due just before the engine went on again', async () => {
    for (const minutes of [14, 40]) {
      const engine = new Engine([quarterly], '2027-01-01T00:00');
      engine.github.late = () => minutes;
      await engine.set(false);
      await engine.look();
      await engine.until('2027-01-02T12:45');
      await engine.set(true);
      await engine.look();
      await engine.until('2027-01-02T16:00');
      expect(runsOf(engine)).toEqual(['schedule 41 12 2 1,4,7,10 *']);
      expect(await engine.report()).toMatchObject({ state: 'on', catch_up: { total: 1, done: 1 } });
    }
  });

  it('catches up the time all the same when no run follows', async () => {
    const engine = new Engine([quarterly], '2027-01-01T00:00');
    engine.github.late = () => 2;
    await engine.set(false);
    await engine.look();
    await engine.until('2027-01-02T12:45');
    await engine.set(true);
    await engine.until('2027-01-02T16:00');
    expect(runsOf(engine)).toEqual(['workflow_dispatch 41 12 2 1,4,7,10 *']);
  });

  it('does not lose a time between the start of a look and the moment it turns a workflow on', async () => {
    const engine = new Engine([quarterly], '2027-01-01T00:00');
    await engine.set(false);
    await engine.look();
    engine.github.advance(at('2027-01-02T12:40'));
    await engine.set(true);
    const enable = engine.github.enable.bind(engine.github);
    engine.github.enable = (file) => {
      engine.github.advance(at('2027-01-02T12:42'));
      return enable(file);
    };
    await engine.look();
    await engine.until('2027-01-02T16:00');
    expect(runsOf(engine)).toEqual(['workflow_dispatch 41 12 2 1,4,7,10 *']);
  });

  it('waits with turning a workflow on when a late run could be of either of two timers', async () => {
    const money = workflow('pipeline-money.yml', [
      timer('41 12 2 1,4,7,10 *'),
      timer('47 12 * * *'),
    ]);
    const engine = new Engine([money], '2027-01-02T00:00');
    // GitHub would still make the run of the second one, but not of the first.
    engine.github.late = (_file, cron) => (cron.startsWith('41') ? 5 : 25);
    await engine.set(false);
    await engine.look();
    await engine.until('2027-01-02T12:50');
    await engine.set(true);
    await engine.look();
    expect(engine.off()).toEqual([money.file]);
    await engine.until('2027-01-02T14:00');
    expect(engine.off()).toEqual([]);
    await engine.until('2027-01-03T00:00');
    expect(runsOf(engine).toSorted()).toEqual([
      'workflow_dispatch 41 12 2 1,4,7,10 *',
      'workflow_dispatch 47 12 * * *',
    ]);
  });

  it('says of a workflow that is on for a late run that it is not done with it', async () => {
    const results = workflow('pipeline-results.yml', [
      timer('7 * * * *', { catchUp: 'none' }),
      timer('37 * * * *'),
    ]);
    const engine = new Engine([results], '2026-12-01T05:30');
    engine.github.minutes = () => 2;
    engine.github.late = () => 14;
    await engine.set(true);
    await engine.until('2026-12-01T06:55');
    await engine.set(false);
    await engine.look();
    expect(engine.off()).toEqual([]);
    expect(await engine.report()).toMatchObject({
      state: 'off',
      finishing: [{ name: 'results', every: null }],
    });
    await engine.until('2026-12-01T08:00');
    expect(engine.off()).toEqual([results.file]);
    expect((await engine.report()).finishing).toEqual([]);
  });

  it('leaves a waiting run alone when it may belong to either of two timers', async () => {
    const money = workflow('pipeline-money.yml', [
      timer('41 12 2 1,4,7,10 *'),
      timer('47 */6 * * *'),
    ]);
    const engine = new Engine([money], '2027-01-02T12:20');
    engine.github.minutes = (run) => (run.cron === '' ? 300 : 30);
    engine.github.late = (_file, cron) => (cron.startsWith('41') ? 14 : 20);
    await engine.set(true);
    await engine.look();
    engine.github.add(money.file, 'workflow_dispatch', '', {});
    engine.github.advance(at('2027-01-02T12:56'));
    await engine.set(false);
    // Which of the two was made is not known yet, so the workflow stays on for the other one.
    await engine.look();
    expect(engine.off()).toEqual([]);
    await engine.until('2027-01-02T14:00');
    expect(engine.off()).toEqual([money.file]);
    await engine.until('2027-01-02T20:00');
    await engine.set(true);
    await engine.until('2027-01-03T00:00');
    const ran = runsOf(engine).filter((run) => run.includes('41 12'));
    expect(ran).toEqual(['schedule 41 12 2 1,4,7,10 *']);
    expect(engine.github.runs.map((run) => run.conclusion)).not.toContain('cancelled');
  });
});

describe('a second pause during the catch-up', () => {
  it('gives nothing up that waited while the engine was off', async () => {
    const first = workflow('a-first.yml', [timer('0 3 * * 5', { step: 'sources' })]);
    const monthly = workflow('b-monthly.yml', [timer('13 4 1 * *', { step: 'money' })]);
    const engine = new Engine([first, monthly], '2026-12-31T22:00');
    engine.github.minutes = () => 240;
    await engine.set(false);
    await engine.until('2027-01-02T20:00');
    await engine.set(true);
    await engine.until('2027-01-02T21:00');
    expect((await engine.report()).catch_up.waiting).toEqual([
      { name: 'b-monthly', every: 'month' },
    ]);
    await engine.set(false);
    await engine.until('2027-01-07T20:00');
    await engine.set(true);
    await engine.until('2027-01-08T08:00');
    expect((await engine.report()).catch_up.failed).toEqual([]);
    expect(engine.caughtUp().map((run) => run.file)).toContain(monthly.file);
  });

  it('keeps what waits while the valve has not turned its workflow on yet', async () => {
    const first = workflow('a-first.yml', [timer('0 3 * * 5', { step: 'sources' })]);
    const monthly = workflow('b-monthly.yml', [timer('13 4 1 * *', { step: 'sources' })], {
      group: 'a-first.yml',
    });
    const engine = new Engine([first, monthly], '2026-12-31T22:00');
    engine.github.minutes = () => 240;
    await engine.set(false);
    await engine.until('2027-01-02T20:00');
    await engine.set(true);
    await engine.until('2027-01-02T21:00');
    await engine.set(false);
    await engine.until('2027-01-03T06:00');
    await engine.set(true);
    engine.github.refuse = (what, file) => what === 'enable' && file === monthly.file;
    await engine.until('2027-01-03T07:00');
    engine.github.refuse = () => false;
    await engine.until('2027-01-04T00:00');
    expect(engine.caughtUp().map((run) => run.file)).toEqual([first.file, monthly.file]);
  });

  it('counts the time without a place from the moment its step had its turn', async () => {
    const hangs = workflow('a-hangs.yml', [timer('0 3 * * 1', { step: 'sources' })]);
    const waits = workflow('b-waits.yml', [timer('0 4 * * 1', { step: 'money' })], {
      keepsWaiting: false,
    });
    const engine = new Engine([hangs, waits], '2026-12-06T00:00');
    // Its step has its turn after eight hours; its own group is free after four days and four hours,
    // because a person starts one run each day.
    engine.github.minutes = (run) =>
      run.file === hangs.file ? 100_000 : run.cron === '' ? 25 * 60 : 30;
    await engine.set(false);
    await engine.look();
    engine.github.now = at('2026-12-08T00:00');
    await engine.set(true);
    for (const day of ['08', '09', '10', '11']) {
      await engine.until(`2026-12-${day}T00:00`);
      engine.github.add(waits.file, 'workflow_dispatch', '', { states: 'WA' });
      await engine.look();
    }
    await engine.until('2026-12-12T03:00');
    expect((await engine.report()).catch_up.waiting).toEqual([{ name: 'b-waits', every: 'week' }]);
    await engine.until('2026-12-12T06:00');
    expect(
      engine
        .caughtUp()
        .filter((run) => run.cron !== '')
        .map((run) => run.file),
    ).toEqual([hangs.file, waits.file]);
  });
});

describe('what the engine began and still has to finish', () => {
  const submit = workflow('pipeline-submit.yml', [timer('0 6 * * *')]);
  const collect = workflow('pipeline-collect.yml', [timer('17 * * * *', { catchUp: 'none' })], {
    finishes: 'ai-batches/open/',
  });

  it('collects what a run opens after the engine went off', async () => {
    const engine = new Engine([submit, collect], '2026-12-01T05:30');
    engine.github.minutes = (run) => (run.file === submit.file ? 300 : 4);
    await engine.set(true);
    await engine.until('2026-12-01T06:10');
    await engine.set(false);
    await engine.until('2026-12-01T10:30');
    expect(engine.off()).toEqual([submit.file]);
    expect((await engine.report()).finishing).toContainEqual({ name: 'collect', every: null });
    await engine.bucket.putBytes('ai-batches/open/one.json', new Uint8Array([1]), 'text/plain');
    await engine.until('2026-12-02T06:00');
    expect(engine.off()).toEqual([submit.file]);
    await engine.bucket.delete(['ai-batches/open/one.json']);
    await engine.until('2026-12-02T09:00');
    expect(engine.off()).toEqual([submit.file, collect.file]);
  });

  it('stays on for one more round after the last run has ended', async () => {
    const engine = new Engine([submit, collect], '2026-12-01T05:30');
    engine.github.minutes = (run) => (run.file === submit.file ? 60 : 4);
    await engine.set(true);
    await engine.until('2026-12-01T06:10');
    await engine.set(false);
    await engine.until('2026-12-01T07:15');
    const before = engine.github.runs.filter((run) => run.file === collect.file).length;
    expect(engine.off()).toEqual([submit.file]);
    await engine.until('2026-12-01T10:00');
    expect(engine.off()).toHaveLength(2);
    expect(engine.github.runs.filter((run) => run.file === collect.file).length).toBeGreaterThan(
      before,
    );
  });
});

describe('when something does not work', () => {
  it('cancels what it started itself and still waits, and starts that again later', async () => {
    const engine = new Engine([daily], '2026-12-01T05:00');
    await engine.set(false);
    await engine.look();
    await engine.until('2026-12-02T12:00');
    await engine.set(true);
    // A person starts one in the same moment, so the one of the valve has to wait.
    engine.github.minutes = (run) => (run.cron === '' ? 300 : 30);
    const start = engine.github.start.bind(engine.github);
    engine.github.start = (file, inputs) => {
      engine.github.start = start;
      engine.github.add(file, 'workflow_dispatch', '', {});
      return start(file, inputs);
    };
    await engine.look();
    const [first] = engine.caughtUp().filter((run) => run.cron !== '');
    expect(first).toMatchObject({ begunAt: null, conclusion: null });
    await engine.set(false);
    await engine.look();
    expect(first?.conclusion).toBe('cancelled');
    await engine.until('2026-12-02T20:00');
    await engine.set(true);
    await engine.until('2026-12-02T23:00');
    expect(
      engine
        .caughtUp()
        .filter((run) => run.cron !== '')
        .map((run) => run.conclusion),
    ).toEqual(['cancelled', 'success']);
  });

  it('has written down what it turns off before the first one is off', async () => {
    const engine = new Engine([daily, weekly], '2026-12-01T00:00');
    await engine.set(false);
    const disable = engine.github.disable.bind(engine.github);
    engine.github.disable = async (file) => {
      await disable(file);
      throw new Error('the machine was lost');
    };
    await expect(engine.look()).rejects.toThrow('the machine was lost');
    expect(engine.off()).toEqual([daily.file]);
    engine.github.disable = disable;
    engine.github.advance(at('2026-12-02T10:00'));
    await engine.set(true);
    await engine.until('2026-12-02T12:00');
    expect(engine.off()).toEqual([]);
    expect(engine.caughtUp().map((run) => run.file)).toEqual([daily.file]);
  });

  it('says so when its memory is gone, and names what is off without turning it on', async () => {
    const paused = workflow('pipeline-paused.yml', [timer('0 9 * * *')]);
    const engine = new Engine([daily, weekly, paused], '2026-12-01T00:00');
    engine.paused = [paused.file];
    await engine.set(true);
    await engine.look();
    expect(await engine.report()).toMatchObject({ off_elsewhere: [], memory_lost_at: null });
    await engine.set(false);
    await engine.look();
    await engine.bucket.delete([VALVE_STATE_KEY, VALVE_STATE_BEFORE_KEY]);
    engine.github.advance(at('2026-12-02T00:00'));
    await engine.look();
    expect(await engine.report()).toMatchObject({ memory_lost_at: '2026-12-02T00:00:00.000Z' });
    await engine.set(true);
    await engine.until('2026-12-03T00:00');
    expect(engine.off()).toHaveLength(3);
    expect(await engine.report()).toMatchObject({
      state: 'on',
      memory_lost_at: '2026-12-02T00:00:00.000Z',
      off_elsewhere: [
        { name: 'daily', every: null },
        { name: 'weekly', every: null },
      ],
    });
    // Somebody turned them on on GitHub: there is nothing left to say.
    engine.github.state.set(daily.file, 'active');
    engine.github.state.set(weekly.file, 'active');
    await engine.until('2026-12-04T00:30');
    expect(await engine.report()).toMatchObject({ off_elsewhere: [], memory_lost_at: null });
  });

  it('starts a caught-up run again that was deleted on GitHub', async () => {
    const engine = new Engine([weekly], '2026-12-06T00:00');
    await engine.set(false);
    await engine.look();
    engine.github.now = at('2026-12-08T00:00');
    await engine.set(true);
    await engine.look();
    expect(engine.caughtUp()).toHaveLength(1);
    engine.github.runs.length = 0;
    await engine.until('2026-12-08T03:00');
    expect(engine.caughtUp()).toHaveLength(1);
    expect(await engine.report()).toMatchObject({ state: 'on', catch_up: { done: 1 } });
  });

  it('changes nothing without a switch, and nothing when GitHub cannot be read', async () => {
    const engine = new Engine([daily], '2026-12-01T00:00');
    expect(await engine.look()).toBe('no_switch');
    expect(await engine.bucket.getJson(ENGINE_LOOK_KEY, EngineLookFileSchema)).toMatchObject({
      switch_on: null,
      problem: 'no_switch',
    });
    await engine.set(false);
    for (const what of ['states', 'unfinished']) {
      engine.github.refuse = (request) => request === what;
      await expect(engine.look()).rejects.toThrow();
      expect(engine.off()).toEqual([]);
    }
  });

  it('changes nothing when the switch or its own memory cannot be understood', async () => {
    const engine = new Engine([daily], '2026-12-01T00:00');
    const broken = new TextEncoder().encode('{"version":1,"on":"no"}');
    await engine.bucket.putBytes(ENGINE_SWITCH_KEY, broken, 'application/json');
    await expect(engine.look()).rejects.toThrow();
    await engine.set(false);
    await engine.bucket.putBytes(VALVE_STATE_KEY, broken, 'application/json');
    await expect(engine.look()).rejects.toThrow();
    expect(engine.off()).toEqual([]);
  });

  it('remembers a workflow before it turns it off, and goes on at the next look', async () => {
    const engine = new Engine([daily, weekly], '2026-12-01T00:00');
    await engine.set(false);
    engine.github.refuse = (what, file) => what === 'disable' && file === 'pipeline-weekly.yml';
    expect(await engine.look()).toBe('partly');
    const state = await engine.bucket.getJson(VALVE_STATE_KEY, ValveStateSchema);
    expect(state?.turned_off).toHaveLength(2);
    engine.github.refuse = () => false;
    expect(await engine.look()).toBe('done');
    expect(engine.off()).toHaveLength(2);
    await engine.set(true);
    engine.github.refuse = (what, file) => what === 'enable' && file === 'pipeline-weekly.yml';
    expect(await engine.look()).toBe('partly');
    expect(engine.off()).toEqual(['pipeline-weekly.yml']);
    engine.github.refuse = () => false;
    await engine.look();
    expect(engine.off()).toEqual([]);
  });

  it('finds a run whose number GitHub did not tell, and never starts it twice', async () => {
    const engine = new Engine([weekly], '2026-12-06T00:00');
    engine.github.tellsRun = false;
    engine.github.minutes = () => 200;
    await engine.set(false);
    await engine.look();
    engine.github.now = at('2026-12-08T00:00');
    await engine.set(true);
    await engine.until('2026-12-08T06:00');
    expect(engine.caughtUp()).toHaveLength(1);
    expect((await engine.report()).catch_up).toMatchObject({ done: 1 });
  });

  it('does not start a run again when it broke off right after the start', async () => {
    const engine = new Engine([weekly], '2026-12-06T00:00');
    await engine.set(false);
    await engine.look();
    engine.github.now = at('2026-12-08T00:00');
    await engine.set(true);
    const start = engine.github.start.bind(engine.github);
    engine.github.start = async (file, inputs) => {
      await start(file, inputs);
      throw new Error('the machine was lost');
    };
    await expect(engine.look()).rejects.toThrow('the machine was lost');
    engine.github.start = start;
    await engine.until('2026-12-08T06:00');
    expect(engine.caughtUp()).toHaveLength(1);
    expect((await engine.report()).catch_up).toMatchObject({ done: 1, waiting: [], running: [] });
  });

  it('gives up after a few refusals, and after two tries of a run that comes once a year', async () => {
    const engine = new Engine([weekly], '2026-12-06T00:00');
    await engine.set(false);
    await engine.look();
    engine.github.now = at('2026-12-08T00:00');
    await engine.set(true);
    engine.github.refuse = (what) => what === 'start';
    await engine.until('2026-12-08T06:00');
    expect((await engine.report()).catch_up.failed).toEqual([{ name: 'weekly', every: 'week' }]);

    const yearly = workflow('pipeline-yearly.yml', [timer('23 6 20 10 *')]);
    const other = new Engine([yearly, weekly], '2026-10-18T00:00');
    other.github.conclusion = () => 'failure';
    await other.set(false);
    await other.look();
    other.github.now = at('2026-10-21T00:00');
    await other.set(true);
    await other.until('2026-10-21T08:00');
    expect(other.caughtUp().map((run) => run.file)).toEqual([
      'pipeline-yearly.yml',
      'pipeline-weekly.yml',
      'pipeline-yearly.yml',
    ]);
  });

  it('only says what it would do in a trial', async () => {
    const engine = new Engine([daily], '2026-12-01T00:00');
    await engine.set(false);
    engine.dryRun = true;
    await engine.look();
    expect(engine.off()).toEqual([]);
    expect(engine.bucket.keys()).toEqual([ENGINE_SWITCH_KEY]);
    expect(engine.said).toContain('Would turn off pipeline-daily.yml.');
  });
});

describe('the command of the valve', () => {
  async function command(
    engine: Engine,
    args: readonly string[],
    branch: string | undefined,
  ): Promise<{ code: number; complaints: string[]; trials: boolean[] }> {
    const complaints: string[] = [];
    const trials: boolean[] = [];
    const code = await runCommand({
      args,
      branch,
      parts: (dryRun) => {
        trials.push(dryRun);
        return engine.parts();
      },
      complain: (line) => complaints.push(line),
    });
    return { code, complaints, trials };
  }

  it('does it on main, and only says it on another branch or when it is told to', async () => {
    const engine = new Engine([daily], '2026-12-01T00:00');
    await engine.set(false);
    for (const [args, branch] of [
      [[], 'feature/a'],
      [[], undefined],
      [['--dry-run'], 'main'],
      [['--as-if=off'], 'main'],
      [['--dry-run', '--as-if=off'], 'main'],
    ] as const) {
      expect(await command(engine, args, branch)).toMatchObject({ code: 0, trials: [true] });
      expect(engine.off()).toEqual([]);
      expect(engine.bucket.keys()).toEqual([ENGINE_SWITCH_KEY]);
    }
    expect(await command(engine, [], 'main')).toMatchObject({ code: 0, trials: [false] });
    expect(engine.off()).toEqual([daily.file]);
    expect(await engine.bucket.getJson(ENGINE_LOOK_KEY, EngineLookFileSchema)).toMatchObject({
      switch_on: false,
      problem: null,
    });
  });

  it('does nothing when it does not understand what it is told', async () => {
    const engine = new Engine([daily], '2026-12-01T00:00');
    await engine.set(false);
    for (const args of [
      ['--as-if=maybe'],
      ['--as-if='],
      ['--dryrun'],
      ['--as-if=off', '--as-if=on'],
    ]) {
      expect(await command(engine, args, 'main')).toMatchObject({ code: 2, trials: [] });
    }
    expect(engine.off()).toEqual([]);
  });

  it('writes down that GitHub did not answer, but not in a trial', async () => {
    const engine = new Engine([daily], '2026-12-01T00:00');
    await engine.set(false);
    engine.github.refuse = () => true;
    expect((await command(engine, ['--dry-run'], 'main')).code).toBe(1);
    expect(engine.bucket.keys()).toEqual([ENGINE_SWITCH_KEY]);
    expect((await command(engine, [], 'main')).code).toBe(1);
    expect(await engine.bucket.getJson(ENGINE_LOOK_KEY, EngineLookFileSchema)).toMatchObject({
      problem: 'github',
    });
  });

  it('says what off and on would do now, and changes nothing, not even its memory', async () => {
    const hourly = workflow('pipeline-hourly.yml', [timer('0 * * * *')]);
    const engine = new Engine([daily, weekly, hourly], '2026-12-01T04:55');
    engine.github.minutes = () => 90;
    engine.github.late = (file) => (file === daily.file ? 20 : 0);
    await engine.set(true);
    await engine.look();
    engine.github.advance(at('2026-12-01T06:10'));
    const files = async () => ({
      off: engine.off(),
      open: engine.github.runs.map((run) => run.conclusion),
      kept: await Promise.all(
        engine.bucket.keys().map(async (key) => [key, String(await engine.bucket.getBytes(key))]),
      ),
    });
    let before = await files();
    engine.said.length = 0;
    expect(await command(engine, ['--as-if=off'], 'main')).toMatchObject({ code: 0 });
    expect(engine.said).toEqual([
      'A trial, as if the engine were turned off now: nothing is changed.',
      'Would note as missed: pipeline-daily.yml for 0 6 * * *, due at 2026-12-01T06:00:00.000Z.',
      'Would note as missed: pipeline-hourly.yml for 0 * * * *, due at 2026-12-01T06:00:00.000Z.',
      'Would turn off pipeline-daily.yml.',
      'Would turn off pipeline-weekly.yml.',
      'Would turn off pipeline-hourly.yml.',
      'Would cancel run 2 of pipeline-hourly.yml, which only waits.',
      expect.stringContaining('The engine is off. Turned off: 3.'),
    ]);
    expect(await files()).toEqual(before);

    await engine.set(false);
    await engine.until('2026-12-08T10:00');
    before = await files();
    engine.said.length = 0;
    expect(await command(engine, ['--as-if=on'], 'main')).toMatchObject({ code: 0 });
    expect(engine.said).toEqual([
      'A trial, as if the engine were turned on now: nothing is changed.',
      'Would turn on pipeline-daily.yml.',
      'Would turn on pipeline-weekly.yml.',
      'Would turn on pipeline-hourly.yml.',
      expect.stringMatching(/^Would note as missed: pipeline-daily.yml for 0 6 \* \* \*, 7 times/),
      expect.stringMatching(/^Would note as missed: pipeline-weekly.yml for 0 7 \* \* 1, once/),
      expect.stringMatching(/^Would note as missed: pipeline-hourly.yml/),
      expect.stringMatching(/^Would start pipeline-daily.yml for 0 6 \* \* \*/),
      expect.stringMatching(/^Would start pipeline-weekly.yml for 0 7 \* \* 1/),
      expect.stringContaining('The engine is on.'),
    ]);
    expect(await files()).toEqual(before);
  });

  it('takes the switch for something else only in a trial', async () => {
    const engine = new Engine([daily], '2026-12-01T00:00');
    await engine.set(true);
    const input = { ...engine.parts(), dryRun: false, asIf: 'off' as const };
    await expect(runValve(input)).rejects.toThrow('only taken for something else in a trial');
    expect(engine.off()).toEqual([]);
  });
});

describe('files that change while the engine is off', () => {
  const later = (engine: Engine, workflows: readonly EngineWorkflow[]): void => {
    engine.github.workflows = workflows;
    const files = new Set(workflows.map(({ file }) => file));
    for (const file of [...engine.github.state.keys()]) {
      if (!files.has(file)) {
        engine.github.state.delete(file);
      }
    }
    for (const file of files) {
      if (!engine.github.state.has(file)) {
        engine.github.state.set(file, 'active');
      }
    }
  };

  it('turns off a workflow that is added, and catches up from that day', async () => {
    const engine = new Engine([daily], '2026-12-01T00:00');
    await engine.set(false);
    await engine.until('2026-12-02T00:00');
    later(engine, [daily, weekly]);
    await engine.until('2026-12-03T00:00');
    expect(engine.off()).toHaveLength(2);
    // No Monday since it was added.
    await engine.set(true);
    await engine.until('2026-12-03T05:00');
    expect(engine.caughtUp().map((run) => run.file)).toEqual(['pipeline-daily.yml']);
  });

  /** What was caught up, and what the card names. */
  const outcome = async (engine: Engine) => ({
    ran: engine
      .caughtUp()
      .filter((run) => run.cron !== 'by hand')
      .map((run) => `${run.file} ${run.cron}`),
    named: (await engine.report()).catch_up.failed,
  });
  const quarterly = '41 12 2 1,4,7,10 *';
  const money = (timers: readonly Timer[], more: Partial<EngineWorkflow> = {}): EngineWorkflow =>
    workflow('pipeline-money.yml', timers, more);
  const other = timer('30 3 * * *');

  // When the files change: well before the engine comes on, shortly before, and while what was
  // missed still waits, because the group is busy.
  const moments = [
    ['a day before', '2027-01-03T09:00'],
    ['in the last quarter of an hour before', '2027-01-04T08:55'],
    ['between the switch and the next look', '2027-01-04T09:01'],
    ['while it waits', '2027-01-04T10:00'],
  ] as const;
  const around = async (
    before: readonly EngineWorkflow[],
    after: readonly EngineWorkflow[],
    changed: string,
  ): Promise<Engine> => {
    const engine = new Engine(before, '2027-01-01T06:00');
    await engine.set(true);
    await engine.until('2027-01-02T06:00');
    await engine.set(false);
    const steps: [string, () => Promise<void> | void][] = [
      [
        changed,
        () => {
          later(engine, after);
        },
      ],
      [
        '2027-01-04T09:00',
        async () => {
          // The first runs that are caught up take their time, so that the others wait.
          engine.github.minutes = (run) => (run.event === 'schedule' ? 5 : 90);
          engine.github.add('pipeline-hold.yml', 'workflow_dispatch', 'by hand', {});
          await engine.set(true);
        },
      ],
    ];
    for (const [moment, act] of steps.sort(([a], [b]) => a.localeCompare(b))) {
      while (engine.github.now < at(moment)) {
        const next = new Date(engine.github.now.getTime() + 15 * MINUTE_MS);
        engine.github.advance(next < at(moment) ? next : at(moment));
        if (engine.github.now.getTime() % (15 * MINUTE_MS) === 0) {
          await engine.look();
        }
      }
      await act();
    }
    await engine.until('2027-01-06T12:00');
    return engine;
  };
  /** A workflow in the same group, whose run by hand holds the group for a while. */
  const hold = workflow('pipeline-hold.yml', [timer('0 0 1 7 *')], {
    group: 'pipeline-money.yml',
    keepsWaiting: false,
  });

  describe.each(moments)('changed %s it is on', (_when, changed) => {
    const same = { group: 'pipeline-money.yml' };

    it('catches up a timer that was moved', async () => {
      const engine = await around(
        [money([other, timer(quarterly)]), hold],
        [money([other, timer('43 12 2 1,4,7,10 *')]), hold],
        changed,
      );
      const { ran, named } = await outcome(engine);
      expect(ran).toContain('pipeline-money.yml 43 12 2 1,4,7,10 *');
      expect(ran.filter((run) => run.includes('1,4,7,10'))).toHaveLength(1);
      expect(named).toEqual([]);
    });

    it('catches up a timer whose new time lies before the gap', async () => {
      const engine = await around(
        [money([timer(quarterly)]), hold],
        [money([timer('41 12 1 1,4,7,10 *')]), hold],
        changed,
      );
      expect(await outcome(engine)).toEqual({
        ran: ['pipeline-money.yml 41 12 1 1,4,7,10 *'],
        named: [],
      });
    });

    it('catches up every timer of a file that was renamed, one of them moved as well', async () => {
      const engine = await around(
        [money([other, timer(quarterly), timer('0 5 3 * *')]), hold],
        [
          workflow('pipeline-funds.yml', [other, timer(quarterly), timer('10 5 3 * *')], same),
          hold,
        ],
        changed,
      );
      const { ran, named } = await outcome(engine);
      expect(ran).toContain(`pipeline-funds.yml ${quarterly}`);
      expect(ran).toContain('pipeline-funds.yml 10 5 3 * *');
      expect(ran.filter((run) => !run.endsWith(other.cron))).toHaveLength(2);
      expect(named).toEqual([]);
      expect(engine.off()).toEqual([]);
      expect(await engine.report()).toMatchObject({ state: 'on', turned_off: 0 });
    });

    it('catches up both timers of a file that swap places', async () => {
      const [a, b] = [timer(quarterly), timer('0 5 3 * *')];
      const engine = await around([money([a, b]), hold], [money([b, a]), hold], changed);
      const { ran, named } = await outcome(engine);
      expect([...ran].sort()).toEqual([
        'pipeline-money.yml 0 5 3 * *',
        `pipeline-money.yml ${quarterly}`,
      ]);
      expect(named).toEqual([]);
    });

    it('catches up every part of a workflow that was split into two', async () => {
      const split = workflow('pipeline-gifts.yml', [timer(quarterly), timer('0 5 3 * *')], same);
      const engine = await around(
        [money([other, timer(quarterly), timer('0 5 3 * *')]), hold],
        [money([other, timer(quarterly)]), split, hold],
        changed,
      );
      const { ran, named } = await outcome(engine);
      // The quarterly timer is in both now: each has a part of what it did.
      expect(ran.filter((run) => !run.endsWith(other.cron)).sort()).toEqual([
        'pipeline-gifts.yml 0 5 3 * *',
        `pipeline-gifts.yml ${quarterly}`,
        `pipeline-money.yml ${quarterly}`,
      ]);
      expect(named).toEqual([]);
      expect(engine.off()).toEqual([]);
    });

    it('names a timer that was taken away, and goes on with the others', async () => {
      const engine = await around(
        [money([other, timer(quarterly)]), hold],
        [money([other]), hold],
        changed,
      );
      const { ran, named } = await outcome(engine);
      expect(ran.filter((run) => run.includes('1,4,7,10'))).toEqual([]);
      expect(named).toEqual([{ name: 'money', every: 'quarter' }]);
    });

    it('names what a workflow missed that was taken away', async () => {
      const engine = await around([money([timer(quarterly)]), hold, daily], [hold, daily], changed);
      expect((await outcome(engine)).named).toEqual([{ name: 'money', every: 'quarter' }]);
      expect(await engine.report()).toMatchObject({ state: 'on', turned_off: 0 });
    });

    it('names a timer that cannot be told from another one, and runs neither for it', async () => {
      const [a, b] = [timer('0 5 3 * *'), timer('0 6 3 * *')];
      const engine = await around(
        [money([a, b]), hold],
        [money([timer('5 7 3 * *'), other, timer('9 8 3 * *')]), hold],
        changed,
      );
      const { named } = await outcome(engine);
      expect(named).toEqual([
        { name: 'money', every: 'month' },
        { name: 'money', every: 'month' },
      ]);
    });

    it('runs each day once that a moved timer missed', async () => {
      const engine = await around(
        [money([timer('0 5 * * *', { catchUp: 'each' })]), hold],
        [money([timer('20 5 * * *', { catchUp: 'each' })]), hold],
        changed,
      );
      const days = engine
        .caughtUp()
        .filter((run) => run.cron !== 'by hand')
        .map((run) => run.inputs.missed_since?.slice(0, 10));
      const regular = engine.github.runs
        .filter((run) => run.event === 'schedule' && run.file === 'pipeline-money.yml')
        .map((run) => run.due?.toISOString().slice(0, 10));
      expect([...days, ...regular].sort()).toEqual([
        '2027-01-02',
        '2027-01-03',
        '2027-01-04',
        '2027-01-05',
        '2027-01-06',
      ]);
    });
  });

  it('does not name a timer that was taken away and had missed nothing, or needs no catch-up', async () => {
    const engine = new Engine(
      [
        daily,
        weekly,
        workflow('pipeline-often.yml', [other, timer('5 * * * *', { catchUp: 'none' })]),
      ],
      '2026-12-01T12:00',
    );
    await engine.set(false);
    await engine.until('2026-12-02T12:00');
    later(engine, [daily, workflow('pipeline-often.yml', [other])]);
    await engine.until('2026-12-03T12:00');
    await engine.set(true);
    await engine.until('2026-12-04T00:00');
    expect((await outcome(engine)).named).toEqual([]);
  });

  it('takes the cancelled run of a timer along when the timer moves or its file is renamed', async () => {
    for (const after of [
      [money([timer('43 12 2 1,4,7,10 *')])],
      [workflow('pipeline-funds.yml', [timer(quarterly)])],
      [money([other, timer('10 4 * * *')])],
    ]) {
      const engine = new Engine(
        [
          money([timer(quarterly)]),
          workflow('pipeline-hold.yml', [timer('0 12 2 1 *')], { group: 'pipeline-money.yml' }),
        ],
        '2027-01-02T11:00',
      );
      engine.github.minutes = () => 300;
      await engine.set(true);
      await engine.until('2027-01-02T12:45');
      // The quarterly run waits behind the other one of its group and is cancelled.
      await engine.set(false);
      await engine.until('2027-01-03T12:00');
      expect((await engine.state()).cancelled).toHaveLength(1);
      later(engine, after);
      await engine.until('2027-01-04T09:00');
      await engine.set(true);
      await engine.until('2027-01-05T00:00');
      const { ran, named } = await outcome(engine);
      const [file] = after;
      const [now] = file?.timers ?? [];
      if (now === other) {
        expect(named).toEqual([{ name: 'money', every: 'quarter' }]);
      } else {
        expect({ ran, named }).toEqual({
          ran: [`${file?.file ?? ''} ${now?.cron ?? ''}`],
          named: [],
        });
      }
    }
  });

  it('starts the next part of a chain under the new name of its file, or names it', async () => {
    for (const [name, ran] of [
      ['pipeline-funds.yml', ['pipeline-funds.yml']],
      [null, []],
    ] as const) {
      const engine = new Engine([daily, weekly], '2026-12-01T12:00');
      await engine.set(false);
      await engine.look();
      await engine.bucket.putJson(
        `${CUT_CHAINS_PREFIX}pipeline-weekly.yml.json`,
        {
          version: 1,
          file: 'pipeline-weekly.yml',
          inputs: { part: '2' },
          at: '2026-12-01T12:05:00.000Z',
        },
        CutChainSchema,
      );
      later(engine, name === null ? [daily] : [daily, { ...weekly, file: name }]);
      await engine.until('2026-12-02T12:00');
      await engine.set(true);
      await engine.until('2026-12-03T00:00');
      const parts = engine.caughtUp().filter((run) => run.inputs.part === '2');
      expect(parts.map((run) => run.file)).toEqual(ran);
      expect((await outcome(engine)).named).toEqual(
        name === null ? [{ name: 'weekly', every: null }] : [],
      );
    }
  });

  it('knows a time that came between the change of the files and the look that saw it', async () => {
    for (const after of ['59 21 * * *', '58 21 5 12 *']) {
      const engine = new Engine(
        [money([timer('35 3 * * *', { catchUp: 'each' })])],
        '2026-12-05T12:00',
      );
      await engine.set(false);
      await engine.until('2026-12-05T21:15');
      // Changed a moment before its new time, and a new timer beside it.
      later(engine, [money([timer('59 21 * * *', { catchUp: 'each' }), timer(after)])]);
      engine.github.advance(at('2026-12-05T23:55'));
      await engine.look();
      await engine.set(true);
      await engine.until('2026-12-06T03:00');
      expect(engine.caughtUp().map((run) => run.cron)).toEqual(
        after === '59 21 * * *' ? ['59 21 * * *'] : ['59 21 * * *', after],
      );
    }
  });

  it('follows a timer that moves twice in one gap', async () => {
    for (const catchUp of ['once', 'each'] as const) {
      const as = (cron: string) => [money([timer(cron, { catchUp })])];
      const engine = new Engine(as('40 6 5 12 *'), '2026-12-05T00:00');
      await engine.set(false);
      await engine.until('2026-12-05T08:00');
      later(engine, as('19 12 8 12 *'));
      await engine.until('2026-12-06T00:00');
      later(engine, as('38 13 9 12 *'));
      await engine.until('2026-12-07T00:00');
      await engine.set(true);
      await engine.until('2026-12-07T03:00');
      const { ran, named } = await outcome(engine);
      expect({ ran, named }).toEqual({ ran: ['pipeline-money.yml 38 13 9 12 *'], named: [] });
    }
  });

  it('follows a timer that is changed where it stands, but not when the job is another step', async () => {
    for (const [step, named] of [
      ['money', []],
      ['checks', [{ name: 'money', every: 'quarter' }]],
    ] as const) {
      const engine = new Engine([money([timer(quarterly, { step: 'money' })])], '2027-01-01T06:00');
      await engine.set(false);
      await engine.until('2027-01-03T06:00');
      later(engine, [money([timer('0 7 * * 6', { step })])]);
      await engine.until('2027-01-04T06:00');
      await engine.set(true);
      await engine.until('2027-01-04T12:00');
      const found = await outcome(engine);
      expect(found.named).toEqual(named);
      expect(found.ran).toHaveLength(named.length === 0 ? 1 : 0);
    }
  });

  it('is not held up by GitHub refusing what is about a file that is gone', async () => {
    const engine = new Engine([daily, weekly], '2026-12-05T00:00');
    engine.github.refuse = (what, file) => file === 'pipeline-weekly.yml' && gone;
    engine.github.refusal = 404;
    let gone = false;
    await engine.set(false);
    await engine.until('2026-12-08T00:00');
    engine.github.workflows = [daily, { ...weekly, file: 'pipeline-funds.yml' }];
    engine.github.state.set('pipeline-funds.yml', 'active');
    gone = true;
    await engine.until('2026-12-09T00:00');
    await engine.set(true);
    await engine.until('2026-12-09T05:00');
    expect(engine.caughtUp().map((run) => run.file)).toContain('pipeline-funds.yml');
    expect(await engine.report()).toMatchObject({ state: 'on', turned_off: 0 });
    expect(await engine.look()).toBe('done');
  });

  it('turns a workflow on again whose timers were all taken away meanwhile', async () => {
    const engine = new Engine([daily, weekly], '2026-12-05T00:00');
    await engine.set(false);
    await engine.until('2026-12-06T00:00');
    engine.github.workflows = [daily];
    await engine.until('2026-12-07T00:00');
    await engine.set(true);
    await engine.until('2026-12-07T05:00');
    expect(engine.off()).toEqual([]);
  });

  it('waits for a renamed file that GitHub does not know yet', async () => {
    const engine = new Engine([daily, weekly], '2026-12-05T00:00');
    await engine.set(false);
    await engine.until('2026-12-08T00:00');
    engine.github.workflows = [daily, { ...weekly, file: 'pipeline-funds.yml' }];
    await engine.set(true);
    await engine.until('2026-12-08T03:00');
    expect(engine.caughtUp().map((run) => run.file)).toEqual(['pipeline-daily.yml']);
    engine.github.state.set('pipeline-funds.yml', 'active');
    await engine.until('2026-12-08T06:00');
    expect(engine.caughtUp().map((run) => run.file)).toContain('pipeline-funds.yml');
  });
});

describe('the workflows of this repository', () => {
  it('catch up after ten days without a run replaced or a timer run twice', async () => {
    const { workflows, problems } = await readEngineWorkflows(repoRoot());
    expect(problems).toEqual([]);
    const engine = new Engine(workflows, '2026-12-01T12:00');
    // A look for a counting night on an ordinary day ends after its plan.
    engine.github.minutes = (run) => (run.cron === '7 * * * *' ? 3 : 30);
    await engine.set(true);
    await engine.look();
    await engine.set(false);
    await engine.look();
    engine.github.now = at('2026-12-11T12:00');
    await engine.set(true);
    const before = engine.github.replaced;
    await engine.until('2026-12-13T12:00');
    expect(engine.off()).toEqual([]);
    const report = await engine.report();
    expect(report.state).toBe('on');
    expect(report.catch_up.failed).toEqual([]);
    const keys = engine.caughtUp().map((run) => `${run.file} ${run.cron}`);
    expect(new Set(keys).size).toBe(keys.length);
    // A group without a queue may replace regular runs by itself, never because of a caught-up one.
    const lost = engine.caughtUp().filter((run) => run.conclusion === 'cancelled');
    expect(lost).toEqual([]);
    expect(engine.github.replaced).toBe(before);
  });
});
