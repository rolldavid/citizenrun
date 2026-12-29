import type { ExploreItemPage } from '@citizenrun/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createUnitDeps } from '../../testing/unit-deps.ts';
import {
  keepStandIn,
  OPENING_PATIENCE_MS,
  openingOrStandIn,
  STAND_IN_KEEP_MS,
} from './stand-in.ts';

const office = {
  kind: 'office',
  phase: 'nation',
  office: { id: 'an office', winLine: {}, fieldMeta: {} },
};
// The page's own parts are all that is read here.
const pageOf = (items: unknown[], nextCursor: string | null): ExploreItemPage =>
  ({ items, nextCursor }) as ExploreItemPage;
const OWN = pageOf([office], 'own');
const busy = () => Object.assign(new Error('canceled'), { code: '57014' });

let deps: ReturnType<typeof createUnitDeps>;
let now: Date;
const read = (own: () => Promise<ExploreItemPage>, restart: string | null = 'begin') =>
  openingOrStandIn(deps, { now, restart }, own);

beforeEach(() => {
  vi.useFakeTimers();
  deps = {
    ...createUnitDeps(),
    // Counting the minute asks the database too, which is as busy as for the page.
    db: { execute: () => Promise.reject(busy()) } as never,
    queue: { enqueue: () => Promise.reject(busy()) },
  };
  now = deps.clock.now();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('openingOrStandIn', () => {
  it('gives the own page, and nothing in its place while none is kept', async () => {
    expect(await read(() => Promise.resolve(OWN))).toBe(OWN);
    await expect(read(() => Promise.reject(busy()))).rejects.toMatchObject({ code: '57014' });
  });

  it('gives the kept offices, marked, when the database is busy, and begins the own list after them', async () => {
    keepStandIn(deps, pageOf([office, { kind: 'post' }], 'after'), now);
    const page = await read(() => Promise.reject(busy()));
    expect(page).toMatchObject({ standIn: true, nextCursor: 'begin' });
    expect(page.items.map((item) => item.kind)).toEqual(['office']);
    // They are of the whole country, and say so: the own list after them begins another part.
    expect(page.items.map((item) => item.phase)).toEqual(['nation']);
    // A visitor's list goes on where the kept page ends.
    expect(await read(() => Promise.reject(busy()), null)).toMatchObject({ nextCursor: 'after' });
  });

  it('gives them when the own page takes too long, and lets its failure go', async () => {
    keepStandIn(deps, OWN, now);
    let fail: (error: Error) => void = () => undefined;
    const slow = new Promise<ExploreItemPage>((_resolve, reject) => {
      fail = reject;
    });
    const answer = read(() => slow);
    await vi.advanceTimersByTimeAsync(OPENING_PATIENCE_MS);
    expect(await answer).toMatchObject({ standIn: true });
    fail(busy());
    await vi.runAllTimersAsync();
  });

  it('hides no other failure, and gives none that is too old', async () => {
    keepStandIn(deps, OWN, now);
    const wrong = new Error('a mistake');
    await expect(read(() => Promise.reject(wrong))).rejects.toBe(wrong);
    now = new Date(now.getTime() + STAND_IN_KEEP_MS + 1);
    await expect(read(() => Promise.reject(busy()))).rejects.toMatchObject({ code: '57014' });
  });

  it('keeps the page before when a new one has no office', async () => {
    keepStandIn(deps, OWN, now);
    keepStandIn(deps, pageOf([], null), now);
    expect((await read(() => Promise.reject(busy()))).items).toHaveLength(1);
  });

  it('logs that it was given, and nothing about who asked', async () => {
    keepStandIn(deps, OWN, now);
    await read(() => Promise.reject(busy()));
    const line = deps.logs.find((log) => log.parsed.event === 'read.last_good')?.parsed;
    expect(line).toMatchObject({ read: 'explore.opening', ageMs: 0 });
    expect(Object.keys(line ?? {}).sort()).toEqual(
      ['ageMs', 'errorClass', 'event', 'level', 'read', 'service', 'time'].sort(),
    );
  });
});
