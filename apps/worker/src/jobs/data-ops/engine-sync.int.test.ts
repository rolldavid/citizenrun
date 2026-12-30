import { appFlags, engineQuiet, readDataEngine } from '@citizenrun/db';
import type { DataEngine } from '@citizenrun/db';
import {
  captureLogs,
  getTestDb,
  getTestObject,
  putTestObject,
  resetStorage,
} from '@citizenrun/db/testing';
import {
  ENGINE_LOOK_KEY,
  ENGINE_REPORT_KEY,
  ENGINE_SWITCH_KEY,
  EngineSwitchFileSchema,
} from '@citizenrun/shared';
import type { EngineReport } from '@citizenrun/shared';
import { FakeClock } from '@citizenrun/shared/testing';
import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { runJob } from '../../testing/job.ts';
import { engineValues } from './engine-line.ts';
import { dataEngineSync } from './engine-sync.ts';

const NOW = new Date('2027-01-11T13:05:00.000Z');
const OFF_AT = new Date('2027-01-11T13:00:00.000Z');

const report = (more: Partial<EngineReport> = {}): EngineReport => ({
  version: 1,
  reported_at: '2027-01-11T13:02:00.000Z',
  state: 'off',
  switch_changed_at: OFF_AT.toISOString(),
  since: OFF_AT.toISOString(),
  turned_off: 19,
  finishing: [{ name: 'money', every: null }],
  off_elsewhere: [],
  memory_lost_at: null,
  catch_up: { total: 0, done: 0, waiting: [], running: [], failed: [] },
  ...more,
});

const run = async (at = NOW) => {
  const { outcome, error } = await runJob(dataEngineSync, {}, { clock: new FakeClock(at) });
  expect(outcome, String(error)).toBe('completed');
};
const put = (key: string, value: unknown) =>
  putTestObject(
    'data',
    key,
    new TextEncoder().encode(typeof value === 'string' ? value : JSON.stringify(value)),
    'application/json',
  );
const switchFile = async () =>
  EngineSwitchFileSchema.parse(
    JSON.parse(
      new TextDecoder().decode(
        (await getTestObject('data', ENGINE_SWITCH_KEY)) ?? new Uint8Array(),
      ),
    ),
  );
const setSwitch = (on: boolean) =>
  getTestDb()
    .update(appFlags)
    .set({ enabled: on, updatedAt: OFF_AT })
    .where(eq(appFlags.key, 'data_engine_on'));

describe('the switch of the data engine', () => {
  beforeEach(resetStorage);

  it('starts on, reaches the bucket, and is written again only when it changed', async () => {
    expect(await readDataEngine(getTestDb())).toMatchObject({
      on: true,
      writtenAt: null,
      lookedAt: null,
      report: null,
    });
    await run();
    expect((await switchFile()).on).toBe(true);
    await setSwitch(false);
    await run();
    expect(await switchFile()).toEqual({ version: 1, on: false, changed_at: OFF_AT.toISOString() });
    const first = (await readDataEngine(getTestDb())).writtenAt;
    expect(first).toEqual(NOW);
    await run(new Date(NOW.getTime() + 60_000));
    expect((await readDataEngine(getTestDb())).writtenAt).toEqual(first);
  });

  it('brings back what the valve says, and keeps the last good word over a broken file', async () => {
    await put(ENGINE_LOOK_KEY, {
      version: 1,
      looked_at: '2027-01-11T13:03:00.000Z',
      switch_on: false,
      problem: 'partly',
    });
    await put(ENGINE_REPORT_KEY, report());
    await run();
    const known = await readDataEngine(getTestDb());
    expect(known).toMatchObject({
      lookedAt: new Date('2027-01-11T13:03:00.000Z'),
      problem: 'partly',
      report: { state: 'off', turned_off: 19 },
    });
    await put(ENGINE_REPORT_KEY, '{"state":"asleep"}');
    await put(ENGINE_LOOK_KEY, '<html>');
    const logs = captureLogs();
    logs.clear();
    await run();
    expect(
      logs.lines.filter((line) => line.parsed.event === 'data_engine.file_invalid'),
    ).toHaveLength(2);
    expect(await readDataEngine(getTestDb())).toEqual(known);
  });
});

describe('alarms about work that did not run', () => {
  const engine = (on: boolean, hoursAgo: number, said: EngineReport | null): DataEngine => ({
    on,
    changedAt: new Date(NOW.getTime() - hoursAgo * 3_600_000),
    changedBy: null,
    writtenAt: null,
    lookedAt: null,
    problem: null,
    report: said,
  });
  const caught = { total: 8, done: 3, waiting: [], running: [], failed: [] };

  it('are quiet while the engine is off, settles and catches up, and not for ever', () => {
    expect(engineQuiet(engine(true, 2, null), NOW)).toBe(false);
    expect(engineQuiet(engine(true, 2, report({ state: 'on' })), NOW)).toBe(false);
    expect(engineQuiet(engine(false, 900, null), NOW)).toBe(true);
    const catching = report({ state: 'catching_up', catch_up: caught });
    expect(engineQuiet(engine(true, 2, catching), NOW)).toBe(true);
    expect(engineQuiet(engine(true, 50, catching), NOW)).toBe(true);
    expect(engineQuiet(engine(true, 120, catching), NOW)).toBe(false);
    const done = report({ state: 'on', catch_up: caught });
    expect(engineQuiet(engine(true, 20, done), NOW)).toBe(true);
    expect(engineQuiet(engine(true, 40, done), NOW)).toBe(false);
  });

  it('give way to one line in the digests', () => {
    expect(engineValues(engine(true, 2, null))).toEqual({});
    expect(engineValues(engine(false, 24, null))).toEqual({
      engine: 'off',
      engineSince: '2027-01-10',
    });
    expect(
      engineValues(engine(true, 24, report({ state: 'catching_up', catch_up: caught }))),
    ).toEqual({
      engine: 'catching_up',
      engineSince: '2027-01-10',
      engineDone: 3,
      engineTotal: 8,
    });
  });
});
