import { getTestDb } from '@citizenrun/db/testing';
import { beforeEach, describe, expect, it } from 'vitest';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import { changeIn, startIn, textOf } from './bytes.ts';

// Without its roster a group goes on, and the server stops knowing who follows its owner.

const NOW = new Date('2027-03-01T12:00:00Z');
const roster = textOf(new Uint8Array([7, 7, 7]));

let testApp: TestApp;
beforeEach(async () => {
  testApp = await createTestApp();
});

const change = {
  ...{ period: 1, epoch: 1, lists: 1, sendNumber: 1, isRenewal: false },
  ...{ change: textOf(new Uint8Array([1])), removed: [], invitation: null },
};
const start = { period: 2, epoch: 0, previousPlace: 1, invitation: null, text: null };

describe('the roster of a group that comes without an invitation', () => {
  it('is handed on with a change and with a start', async () => {
    const { deps } = testApp;
    const [changed, begun] = await getTestDb().transaction(async (tx) => [
      await changeIn(tx, deps, { ...change, roster }, NOW),
      await startIn(tx, deps, { ...start, roster }, NOW),
    ]);
    for (const given of [changed, begun]) {
      expect(given.roster).toEqual(Buffer.from([7, 7, 7]));
    }
  });

  it('is none where nothing is said of it', async () => {
    const { deps } = testApp;
    const [changed, begun] = await getTestDb().transaction(async (tx) => [
      await changeIn(tx, deps, change, NOW),
      await startIn(tx, deps, start, NOW),
    ]);
    expect([changed.roster, begun.roster]).toEqual([null, null]);
  });
});
