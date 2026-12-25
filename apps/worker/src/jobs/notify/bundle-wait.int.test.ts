import { getTestDb, insertDataBundle } from '@citizenrun/db/testing';
import { newId } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { bundleVerdict } from './bundle-wait.ts';

// What a bundle asks of the notices it raised (J-notify.event step 1, D-1115). The waiting itself
// is tested through the job in event.int.test.ts.

const HOUR = 60 * 60 * 1000;
const LOADED_AT = new Date('2027-01-10T06:00:00Z');

async function verdictOf(status: string, loadedAt: Date | null): Promise<string> {
  const row = await insertDataBundle(getTestDb(), {
    kind: 'full',
    version: '20270110T010000Z-full',
    status,
    loadedAt,
  });
  return bundleVerdict(getTestDb(), row.id);
}

const laterLoad = (loadedAt: Date) =>
  insertDataBundle(getTestDb(), {
    kind: 'full',
    version: '20270110T020000Z-full',
    status: 'loaded',
    loadedAt,
  });

describe('bundleVerdict', () => {
  it('sends a notice no bundle raised, and drops one whose bundle is gone', async () => {
    expect(await bundleVerdict(getTestDb(), null)).toBe('go');
    expect(await bundleVerdict(getTestDb(), newId())).toBe('drop');
  });

  it.each([
    ['loaded', LOADED_AT, 'go'],
    ['loading', null, 'wait'],
    ['held', LOADED_AT, 'wait'],
    ['rejected', LOADED_AT, 'wait'], // its rows are live
    ['rejected', null, 'drop'],
    ['reverted', null, 'drop'],
  ])('a %s bundle with loaded_at %s asks %s', async (status, loadedAt, verdict) => {
    expect(await verdictOf(status, loadedAt)).toBe(verdict);
  });

  it.each(['held', 'rejected'])(
    'a %s bundle whose rows are in place sends once a later load took its place',
    async (status) => {
      await laterLoad(new Date(LOADED_AT.getTime() + HOUR));
      expect(await verdictOf(status, LOADED_AT)).toBe('go');
    },
  );

  it('a newer version that loaded before those rows did does not take its place', async () => {
    await laterLoad(new Date(LOADED_AT.getTime() - HOUR));
    expect(await verdictOf('held', LOADED_AT)).toBe('wait');
  });
});
