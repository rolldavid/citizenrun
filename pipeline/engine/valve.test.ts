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
import { CUT_CHAINS_PREFIX, VALVE_STATE_KEY } from './files.ts';
import { CutChainSchema, ValveStateSchema } from './plan.ts';
import type { FakeRun } from './testing.ts';
import { FakeGitHub } from './testing.ts';
import { runValve } from './valve.ts';
import type { ValveResult } from './valve.ts';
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

  look(): Promise<ValveResult> {
    return runValve({
      bucket: this.bucket,
      github: this.github,
      readWorkflows: () => Promise.resolve({ workflows: this.github.workflows, problems: [] }),
      readPaused: () => Promise.resolve(this.paused),
      now: () => this.github.now,
      dryRun: this.dryRun,
      say: (line) => this.said.push(line),
    });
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
  const busy = workflow('pipeline-busy.yml', [timer('0 6 * * *'), timer('10 6 * * *')]);

  it('lets a run finish, cancels one that only waits, and counts that as missed', async () => {
    const engine = new Engine([busy], '2026-12-01T05:00');
    engine.github.minutes = () => 120;
    await engine.set(true);
    engine.github.advance(at('2026-12-01T06:15'));
    await engine.set(false);
    await engine.look();
    expect(engine.github.runs.map((run) => run.conclusion)).toEqual([null, 'cancelled']);
    expect((await engine.report()).finishing).toEqual([{ name: 'busy', every: null }]);
    await engine.until('2026-12-01T09:00');
    expect(engine.github.runs.map((run) => run.conclusion)).toEqual(['success', 'cancelled']);
    expect((await engine.report()).finishing).toEqual([]);
    await engine.set(true);
    await engine.until('2026-12-01T12:00');
    expect(engine.caughtUp().map((run) => run.cron)).toEqual(['10 6 * * *']);
  });

  it('leaves a waiting run that a person started', async () => {
    const engine = new Engine([busy], '2026-12-01T05:00');
    engine.github.minutes = () => 60;
    engine.github.advance(at('2026-12-01T06:05'));
    engine.github.add('pipeline-busy.yml', 'workflow_dispatch', '', { states: 'WA' });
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
});

describe('when something does not work', () => {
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

  it('keeps the gap of one that is renamed, and forgets one that is removed', async () => {
    const engine = new Engine([daily, weekly], '2026-12-05T00:00');
    await engine.set(false);
    await engine.until('2026-12-08T00:00');
    later(engine, [{ ...weekly, file: 'pipeline-renamed.yml', group: 'pipeline-renamed.yml' }]);
    await engine.until('2026-12-09T00:00');
    await engine.set(true);
    await engine.until('2026-12-09T05:00');
    expect(engine.off()).toEqual([]);
    expect(engine.caughtUp().map((run) => run.file)).toEqual(['pipeline-renamed.yml']);
    const state = await engine.bucket.getJson(VALVE_STATE_KEY, ValveStateSchema);
    expect(state?.turned_off).toEqual([]);
  });

  it('keeps the gap of a timer that gets another time', async () => {
    const engine = new Engine([weekly], '2026-12-05T00:00');
    await engine.set(false);
    await engine.until('2026-12-08T00:00');
    later(engine, [{ ...weekly, timers: [timer('30 8 * * 1')] }]);
    await engine.until('2026-12-09T00:00');
    await engine.set(true);
    await engine.until('2026-12-09T05:00');
    expect(engine.caughtUp().map((run) => run.cron)).toEqual(['30 8 * * 1']);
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
