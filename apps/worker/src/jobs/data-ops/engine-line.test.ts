import type { DataEngine } from '@citizenrun/db';
import type { EngineReport } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { engineValues } from './engine-line.ts';

const CHANGED_AT = new Date('2027-01-10T13:05:00.000Z');

const report = (state: EngineReport['state']): EngineReport => ({
  version: 1,
  reported_at: '2027-01-11T13:02:00.000Z',
  state,
  switch_changed_at: CHANGED_AT.toISOString(),
  since: CHANGED_AT.toISOString(),
  turned_off: 19,
  finishing: [],
  off_elsewhere: [],
  memory_lost_at: null,
  catch_up: { total: 8, done: 3, waiting: [], running: [], failed: [] },
});
const engine = (on: boolean, said: EngineReport | null): DataEngine => ({
  on,
  changedAt: CHANGED_AT,
  changedBy: null,
  writtenAt: null,
  lookedAt: null,
  problem: null,
  report: said,
});

describe('the line about the data engine in a digest', () => {
  it('is left out while the engine simply runs', () => {
    expect(engineValues(engine(true, null))).toEqual({});
    expect(engineValues(engine(true, report('on')))).toEqual({});
  });

  it('says since when the engine is off, or how far it has caught up', () => {
    expect(engineValues(engine(false, null))).toEqual({ engine: 'off', engineSince: '2027-01-10' });
    expect(engineValues(engine(true, report('catching_up')))).toEqual({
      engine: 'catching_up',
      engineSince: '2027-01-10',
      engineDone: 3,
      engineTotal: 8,
    });
  });
});
