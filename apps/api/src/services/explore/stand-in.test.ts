import type { ExploreItemPage } from '@citizenrun/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createUnitDeps } from '../../testing/unit-deps.ts';
import {
  keepStandIn,
  LATE_KEEP_MS,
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
    queue: {
      enqueue: () => Promise.reject(busy()),
      enqueueEach: () => Promise.reject(busy()),
    },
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

  describe("a person's own page that came too late", () => {
    // As the database gives it: with its holder, the money and record lines, a candidate and a post.
    const read = [
      {
        ...office,
        office: {
          ...office.office,
          featuredOfficeholder: { name: 'Someone' },
          featuredHolderParty: 'A party',
          winLine: { money: { cents: 1 }, record: { votes: 1 } },
        },
      },
      { kind: 'candidate', candidacy: {}, office: {} },
      { kind: 'post', post: {} },
    ];
    const READ_MS = OPENING_PATIENCE_MS + 4_000;
    let reads: number;
    let order: string;
    const ask = (who: string) =>
      openingOrStandIn(
        deps,
        { now, restart: 'begin', own: { who, order: () => Promise.resolve(order) } },
        () => {
          reads += 1;
          const page = pageOf(read, `${who} ${String(reads)}`);
          return new Promise((resolve) => {
            setTimeout(() => {
              resolve(page);
            }, READ_MS);
          });
        },
      );
    const answerOf = async (who: string): Promise<ExploreItemPage> => {
      const answer = ask(who);
      await vi.advanceTimersByTimeAsync(OPENING_PATIENCE_MS);
      return answer;
    };

    beforeEach(() => {
      reads = 0;
      order = 'schools';
      keepStandIn(deps, OWN, now);
    });

    it('is there at the next request, once, and with nothing that may be taken down meanwhile', async () => {
      expect((await answerOf('ann')).standIn).toBe(true);
      await vi.advanceTimersByTimeAsync(10_000);
      const page = await ask('ann');
      expect(page).toMatchObject({ nextCursor: 'ann 1' });
      expect(page.standIn).toBeUndefined();
      expect(page.items.map((item) => item.kind)).toEqual(['office']);
      expect(page.items[0]).toMatchObject({
        office: {
          id: 'an office',
          featuredOfficeholder: null,
          featuredHolderParty: null,
          winLine: { money: null, record: null },
        },
      });
      expect(reads).toBe(1);
      expect((await answerOf('ann')).standIn).toBe(true);
      expect(reads).toBe(2);
    });

    it('a request while it is still being read waits for it and starts no other', async () => {
      expect((await answerOf('ann')).standIn).toBe(true);
      await vi.advanceTimersByTimeAsync(2_000);
      const second = ask('ann');
      await vi.advanceTimersByTimeAsync(2_000);
      expect(await second).toMatchObject({ nextCursor: 'ann 1' });
      expect(reads).toBe(1);
    });

    it('is given to no one else, in no other order and not after a minute', async () => {
      await answerOf('ann');
      await vi.advanceTimersByTimeAsync(5_000);
      expect((await answerOf('bea')).standIn).toBe(true);
      order = 'transit';
      expect((await answerOf('ann')).standIn).toBe(true);
      expect(reads).toBe(3);
      await vi.advanceTimersByTimeAsync(4_000 + LATE_KEEP_MS);
      expect((await answerOf('ann')).standIn).toBe(true);
      expect(reads).toBe(4);
    });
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
