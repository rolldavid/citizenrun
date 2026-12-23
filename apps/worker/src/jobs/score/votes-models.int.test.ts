import type { Db } from '@citizenrun/db';
import { captureLogs, getTestDb, insertModelVersion } from '@citizenrun/db/testing';
import { createLogger, featureVector, predict } from '@citizenrun/shared';
import type { CompiledGbdt, Logger } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { feedModelFixture } from '../ml/models-poll.fixtures.ts';
import { loadActiveVotesModels } from './votes-models.ts';
import { VOTES_FIXTURE_VERSION, insertVotesModelRows } from './votes-models.fixtures.ts';

// L-votes-model on factory rows: the one read of the active votes models and its log lines.

class FixtureFailure extends Error {
  override readonly name = 'FixtureFailure';
}

function testLog(): Logger {
  return createLogger({ service: 'worker', level: 'debug', sink: captureLogs().sink });
}

function votesLines(): Record<string, unknown>[] {
  return captureLogs()
    .lines.map((line) => line.parsed)
    .filter((line) => line.event === 'score.votes_models');
}

function unusableLines(): Record<string, unknown>[] {
  return captureLogs()
    .lines.map((line) => line.parsed)
    .filter((line) => line.event === 'score.votes_models_unusable');
}

/** The model's share for an office whose estimate base is 10^log10Electorate; every other input missing. */
function shareAt(model: CompiledGbdt, log10Electorate: number): number {
  return predict(
    model,
    featureVector(model, {
      office_type: null,
      state: null,
      turnout_class: null,
      log10_electorate: log10Electorate,
      contested_last: null,
    }),
  );
}

describe('loadActiveVotesModels', () => {
  it('none', async () => {
    expect(await loadActiveVotesModels(getTestDb(), testLog())).toBeNull();
    expect(votesLines()).toHaveLength(1);
    expect(votesLines()[0]).toMatchObject({
      level: 'info',
      set: 'none',
      active: 0,
      versions: null,
    });
  });

  it('incomplete', async () => {
    const db = getTestDb();
    await insertVotesModelRows(db, { point: 'active' });
    expect(await loadActiveVotesModels(db, testLog())).toBeNull();
    await insertVotesModelRows(db, { q90: 'active' });
    expect(await loadActiveVotesModels(db, testLog())).toBeNull();
    expect(votesLines()).toEqual([
      expect.objectContaining({ level: 'info', set: 'incomplete', active: 1, versions: null }),
      expect.objectContaining({ level: 'info', set: 'incomplete', active: 2, versions: null }),
    ]);
  });

  it('active', async () => {
    const db = getTestDb();
    await insertVotesModelRows(db, { point: 'active', q10: 'active', q90: 'active' });
    const loaded = await loadActiveVotesModels(db, testLog());
    if (loaded === null) {
      throw new Error('The active set did not load.');
    }
    expect(shareAt(loaded.models.point, 5)).toBe(0.12);
    expect(shareAt(loaded.models.q10, 5)).toBe(0.08);
    expect(shareAt(loaded.models.q90, 5)).toBe(0.21);
    expect(shareAt(loaded.models.point, 3)).toBe(0.3);
    expect(loaded.versions).toEqual({
      point: VOTES_FIXTURE_VERSION,
      q10: VOTES_FIXTURE_VERSION,
      q90: VOTES_FIXTURE_VERSION,
    });
    expect(votesLines()).toEqual([
      expect.objectContaining({
        level: 'info',
        set: 'active',
        active: 3,
        versions: `${VOTES_FIXTURE_VERSION}+${VOTES_FIXTURE_VERSION}+${VOTES_FIXTURE_VERSION}`,
      }),
    ]);
    expect(unusableLines()).toEqual([]);
  });

  it('only the three names count', async () => {
    const db = getTestDb();
    await insertModelVersion(db, {
      name: 'feed_engage',
      version: VOTES_FIXTURE_VERSION,
      model: feedModelFixture('feed_engage', VOTES_FIXTURE_VERSION),
      status: 'active',
      activatedAt: new Date(),
    });
    await insertVotesModelRows(db, { point: 'active', q10: 'active' });
    expect(await loadActiveVotesModels(db, testLog())).toBeNull();
    expect(votesLines()).toEqual([
      expect.objectContaining({ set: 'incomplete', active: 2, versions: null }),
    ]);
  });

  it('never reads a candidate or a retired row', async () => {
    const db = getTestDb();
    await insertVotesModelRows(db, { point: 'candidate', q10: 'retired', q90: 'active' });
    expect(await loadActiveVotesModels(db, testLog())).toBeNull();
    expect(votesLines()).toEqual([
      expect.objectContaining({ set: 'incomplete', active: 1, versions: null }),
    ]);
  });

  it('a null model column is unusable', async () => {
    const db = getTestDb();
    await insertVotesModelRows(
      db,
      { point: 'active', q10: 'active', q90: 'active' },
      { q10: null },
    );
    expect(await loadActiveVotesModels(db, testLog())).toBeNull();
    expect(unusableLines()).toEqual([
      expect.objectContaining({
        level: 'warn',
        reason: 'parse',
        name: 'votes_share_q10',
        version: VOTES_FIXTURE_VERSION,
      }),
    ]);
    expect(votesLines()).toEqual([]);
  });

  it('a database error is not swallowed', async () => {
    const real = getTestDb();
    await insertVotesModelRows(real, { point: 'active', q10: 'active', q90: 'active' });
    const failure = new FixtureFailure('query refused');
    const failing: Db = new Proxy(real, {
      get(target, property, receiver) {
        if (property === 'execute') {
          return () => Promise.reject(failure);
        }
        return Reflect.get(target, property, receiver);
      },
    });
    await expect(loadActiveVotesModels(failing, testLog())).rejects.toBe(failure);
    expect(votesLines()).toEqual([]);
    expect(unusableLines()).toEqual([]);
  });
});
