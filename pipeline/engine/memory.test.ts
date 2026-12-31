import { readFileSync, readdirSync } from 'node:fs';
import {
  ENGINE_LOOK_KEY,
  ENGINE_REPORT_KEY,
  ENGINE_SWITCH_KEY,
  EngineLookFileSchema,
  EngineReportSchema,
  EngineSwitchFileSchema,
} from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import type { MemoryBucket } from '../testing/memory-bucket.ts';
import { VALVE_STATE_BEFORE_KEY, VALVE_STATE_KEY } from './files.ts';
import { recall } from './memory.ts';
import { ValveStateSchema } from './plan.ts';
import { FakeGitHub } from './testing.ts';
import { runCommand } from './valve.ts';
import type { EngineWorkflow, Timer } from './workflows.ts';

// One file for each form the valve's memory has had, as the valve of that time wrote it while the
// engine was off. They are never changed: the engine may be off for months, and what it remembers is
// all that turns the workflows on again.
const SAMPLES = new URL('./samples/', import.meta.url);
const sampleFiles = readdirSync(SAMPLES).sort((a, b) =>
  a.localeCompare(b, 'en', { numeric: true }),
);
const sample = (file: string): string => readFileSync(new URL(file, SAMPLES), 'utf8');

const timer = (cron: string, more: Partial<Timer> = {}): Timer => ({
  cron,
  timezone: null,
  catchUp: 'once',
  step: 'data',
  looksBack: false,
  ...more,
});
const workflow = (file: string, timers: readonly Timer[]): EngineWorkflow => ({
  file,
  timers,
  group: file,
  keepsWaiting: false,
  takesCatchUp: true,
  finishes: null,
});
/** The workflows the samples are about. */
const workflows = [
  workflow('a-daily.yml', [
    timer('0 6 * * *'),
    timer('30 9 * * 1', { timezone: 'America/New_York' }),
  ]),
  workflow('b-monthly.yml', [timer('13 4 1 * *', { step: 'people', looksBack: true })]),
  workflow('c-each.yml', [timer('20 7 * * *', { catchUp: 'each' })]),
];

/** An engine that is off, with these files in its bucket, whose switch is turned on. */
async function turnedOn(files: Readonly<Record<string, string>>) {
  const github = new FakeGitHub(workflows, new Date('2026-12-20T00:00:00.000Z'));
  workflows.forEach(({ file }) => github.state.set(file, 'disabled_manually'));
  const bucket: MemoryBucket = createMemoryBucket({ now: () => github.now });
  for (const [key, text] of Object.entries(files)) {
    await bucket.putBytes(key, new TextEncoder().encode(text), 'application/json');
  }
  await bucket.putJson(
    ENGINE_SWITCH_KEY,
    { version: 1, on: true, changed_at: github.now.toISOString() },
    EngineSwitchFileSchema,
  );
  const look = () =>
    runCommand({
      args: [],
      branch: 'main',
      parts: () => ({
        bucket,
        github,
        readWorkflows: () => Promise.resolve({ workflows, problems: [] }),
        readPaused: () => Promise.resolve([]),
        now: () => github.now,
        say: () => undefined,
      }),
      complain: () => undefined,
    });
  const code = await look();
  const off = [...github.state].flatMap(([file, state]) => (state === 'active' ? [] : [file]));
  const problem = (await bucket.getJson(ENGINE_LOOK_KEY, EngineLookFileSchema))?.problem;
  return { github, bucket, look, code, off, problem };
}

const newest = (): string => sample(sampleFiles.at(-1) ?? '');
const report = JSON.stringify({
  version: 1,
  reported_at: '2026-12-19T00:00:00.000Z',
  state: 'off',
  switch_changed_at: null,
  since: null,
  turned_off: 3,
  finishing: [],
  catch_up: { total: 0, done: 0, waiting: [], running: [], failed: [] },
});

describe('what the valve remembers', () => {
  it.each(sampleFiles)(
    'is read as an earlier valve wrote it, and all goes on again (%s)',
    async (file) => {
      const { code, off, problem, bucket } = await turnedOn({ [VALVE_STATE_KEY]: sample(file) });
      expect({ code, off, problem }).toEqual({ code: 0, off: [], problem: null });
      const queue = (await recall(bucket)).state?.queue ?? [];
      // What it had noted before is caught up, too.
      expect(new Set(queue.map((item) => item.file))).toEqual(
        new Set(workflows.map((one) => one.file)),
      );
    },
  );

  it('has a sample of the form it has now: a new field needs a default and one more sample', () => {
    const { shape } = ValveStateSchema;
    const state = JSON.parse(newest()) as Record<
      'turned_off' | 'cancelled' | 'queue' | 'known',
      object[]
    >;
    const off = state.turned_off[0] as { timers: object[] };
    const keys = (value: object | undefined): string[] => Object.keys(value ?? {}).sort();
    expect(keys(state)).toEqual(keys(shape));
    expect(keys(off)).toEqual(keys(shape.turned_off.element.shape));
    expect(keys(off.timers[0])).toEqual(keys(shape.turned_off.element.shape.timers.element.shape));
    expect(keys(state.cancelled[0])).toEqual(keys(shape.cancelled.element.shape));
    expect(keys(state.queue[0])).toEqual(keys(shape.queue.element.shape));
    const known = state.known[0] as { timers: object[] };
    const { shape: file } = shape.known.unwrap().element;
    expect(keys(known)).toEqual(keys(file));
    expect(keys(known.timers[0])).toEqual(keys(file.timers.element.shape));
  });

  it('keeps what a later valve wrote and this one does not know', async () => {
    const state = JSON.parse(newest()) as { queue: object[] };
    const later = {
      ...state,
      step: { name: 'a-step-of-tomorrow', since: '2026-12-02T06:10:00.000Z' },
      queue: state.queue.map((item) => ({ ...item, new_too: 7 })),
      new_here: { a: 1 },
    };
    const { off, bucket } = await turnedOn({ [VALVE_STATE_KEY]: JSON.stringify(later) });
    expect(off).toEqual([]);
    const kept = JSON.parse(
      new TextDecoder().decode((await bucket.getBytes(VALVE_STATE_KEY)) ?? new Uint8Array()),
    ) as { new_here?: unknown; queue: { new_too?: number }[] };
    expect(kept.new_here).toEqual({ a: 1 });
    expect(kept.queue.some((item) => item.new_too === 7)).toBe(true);
  });

  it('goes on with all it understands when an entry of the queue is strange, and names that one', async () => {
    const state = JSON.parse(newest()) as { queue: Record<string, unknown>[] };
    const [first, ...others] = state.queue;
    const strange = [
      { ...first, state: 'held' },
      { ...first, file: 'b-monthly.yml', cron: '13 4 1 * *', state: 'waiting', mode: 'half' },
      { ...first, file: 'pipeline-c-each.yml', tries: undefined, state: 'done' },
      { ...first, state: 'held', timezone: 'Nowhere/Here' },
      { file: 7 },
      'a word',
    ];
    const text = JSON.stringify({ ...state, queue: [strange[0], ...others, ...strange.slice(1)] });
    const { code, off, problem, bucket, look, github } = await turnedOn({
      [VALVE_STATE_KEY]: text,
    });
    expect({ code, off, problem }).toEqual({ code: 0, off: [], problem: null });
    for (let count = 0; count < 200; count += 1) {
      github.advance(new Date(github.now.getTime() + 15 * 60_000));
      expect(await look()).toBe(0);
    }
    const report = await bucket.getJson(ENGINE_REPORT_KEY, EngineReportSchema);
    expect(report).toMatchObject({
      state: 'on',
      catch_up: {
        waiting: [],
        running: [],
        failed: [
          { name: 'a-daily', every: 'day' },
          { name: 'b-monthly', every: 'month' },
          { name: 'a-daily', every: 'other' },
          { name: 'an unknown job', every: null },
          { name: 'an unknown job', every: null },
        ],
      },
    });
    expect(report?.catch_up.done).toBeGreaterThan(2);
    // As it was, for a valve that understands it, in both places.
    for (const key of [VALVE_STATE_KEY, VALVE_STATE_BEFORE_KEY]) {
      const kept = JSON.parse(
        new TextDecoder().decode((await bucket.getBytes(key)) ?? new Uint8Array()),
      ) as { queue: unknown[] };
      expect(kept.queue).toEqual(
        expect.arrayContaining(JSON.parse(JSON.stringify(strange)) as unknown[]),
      );
      expect(kept).not.toHaveProperty('strange');
    }
  });

  it.each([
    ['is gone', undefined],
    ['is cut off', '{"version":1,"on":fal'],
    ['is not what it should be', '{"version":1,"on":"no"}'],
  ])('is taken from its second place when the first one %s', async (_what, first) => {
    const { code, off, problem, bucket } = await turnedOn({
      [VALVE_STATE_BEFORE_KEY]: newest(),
      [ENGINE_REPORT_KEY]: report,
      ...(first === undefined ? {} : { [VALVE_STATE_KEY]: first }),
    });
    expect({ code, off, problem }).toEqual({ code: 0, off: [], problem: null });
    expect(await bucket.getJson(ENGINE_REPORT_KEY, EngineReportSchema)).toMatchObject({
      memory_lost_at: null,
    });
    // Both places can be read again.
    expect(await bucket.getJson(VALVE_STATE_KEY, ValveStateSchema)).not.toBeNull();
    expect(await bucket.getJson(VALVE_STATE_BEFORE_KEY, ValveStateSchema)).not.toBeNull();
  });

  it('trusts the files more than an older picture of them', async () => {
    // A valve that did not know the picture has followed the files since, and left it as it was.
    const state = JSON.parse(newest()) as { known: object[] };
    const text = JSON.stringify({ ...state, known: state.known.slice(0, 1) });
    const { off, bucket } = await turnedOn({ [VALVE_STATE_KEY]: text });
    expect(off).toEqual([]);
    const queue = (await recall(bucket)).state?.queue ?? [];
    expect(
      queue.filter(({ file }) => file === 'c-each.yml').every(({ mode }) => mode === 'each'),
    ).toBe(true);
    expect(queue.filter(({ state: is }) => is === 'failed')).toEqual([]);
  });

  it('is in both places after one look', async () => {
    const { bucket, look } = await turnedOn({ [VALVE_STATE_KEY]: newest() });
    await look();
    const [first, before] = [
      await bucket.getJson(VALVE_STATE_KEY, ValveStateSchema),
      await bucket.getJson(VALVE_STATE_BEFORE_KEY, ValveStateSchema),
    ];
    expect(before?.queue).toEqual(first?.queue);
    expect(before?.turned_off).toEqual(first?.turned_off);
  });

  it('changes nothing and gives the reason when neither place can be read', async () => {
    const { code, off, problem } = await turnedOn({
      [VALVE_STATE_KEY]: 'x',
      [VALVE_STATE_BEFORE_KEY]: '{}',
    });
    expect({ code, problem }).toEqual({ code: 1, problem: 'memory' });
    expect(off).toHaveLength(3);
  });

  it('is lost only when both places are empty', async () => {
    const { off, bucket } = await turnedOn({ [ENGINE_REPORT_KEY]: report });
    expect(off).toHaveLength(3);
    expect(await bucket.getJson(ENGINE_REPORT_KEY, EngineReportSchema)).toMatchObject({
      memory_lost_at: '2026-12-20T00:00:00.000Z',
      off_elsewhere: [{ name: 'a-daily' }, { name: 'b-monthly' }, { name: 'c-each' }],
    });
  });
});
