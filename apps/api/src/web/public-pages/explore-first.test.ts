import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Deps } from '../../deps.ts';
import type * as ExploreGrid from '../../services/explore/explore-grid.ts';
import { testApiEnv } from '../../testing/env.ts';
import {
  EXPLORE_FIRST_KEEP_MS,
  EXPLORE_FIRST_RETRY_MS,
  EXPLORE_FIRST_STALE_MS,
  exploreFirstSource,
} from './explore-first.ts';

const exploreGrid = vi.hoisted(() => vi.fn<typeof ExploreGrid.exploreGrid>());
vi.mock('../../services/explore/explore-grid.ts', async (original) => ({
  ...(await original<typeof ExploreGrid>()),
  exploreGrid,
}));
vi.mock('../og.ts', () => ({
  previewImageMeta: () => Promise.resolve({ hash: '0123456789abcdef' }),
}));

const ENV = testApiEnv();
const START = Date.parse('2026-11-15T12:00:00.000Z');
const at = (ms: number): Date => new Date(START + ms);
const warn = vi.fn();

/** Its own object each time: a source belongs to one. Only the logger is read here. */
function newDeps(): Deps {
  return { logger: { warn } } as unknown as Deps;
}

/** A page that is told apart by its cursor. */
function answer(nextCursor: string): Awaited<ReturnType<typeof ExploreGrid.exploreGrid>> {
  return { items: [], nextCursor };
}

beforeEach(() => {
  exploreGrid.mockReset();
  warn.mockReset();
});

describe('exploreFirstSource', () => {
  it('asks as a visitor who has chosen nothing, and keeps no post', async () => {
    exploreGrid.mockResolvedValue({
      items: [{ kind: 'post' }, { kind: 'office' }] as never,
      nextCursor: null,
    });
    const { page } = await exploreFirstSource(newDeps(), ENV).get(at(0));
    expect(page?.items).toEqual([{ kind: 'office' }]);
    expect(exploreGrid.mock.calls[0]?.[1]).toMatchObject({
      viewerId: null,
      home: null,
      issue: null,
      scope: null,
      state: null,
      cursor: null,
    });
  });

  it('requests that come together share one read, and later ones the kept page', async () => {
    exploreGrid.mockResolvedValue(answer('one'));
    const source = exploreFirstSource(newDeps(), ENV);
    await Promise.all([source.get(at(0)), source.get(at(0)), source.get(at(1))]);
    await source.get(at(EXPLORE_FIRST_KEEP_MS - 1));
    expect(exploreGrid).toHaveBeenCalledTimes(1);
  });

  it('hands out the old page while it reads the next', async () => {
    exploreGrid.mockResolvedValueOnce(answer('one')).mockResolvedValueOnce(answer('two'));
    const source = exploreFirstSource(newDeps(), ENV);
    await source.get(at(0));
    expect((await source.get(at(EXPLORE_FIRST_KEEP_MS))).page?.nextCursor).toBe('one');
    await vi.waitFor(async () => {
      const { page } = await source.get(at(EXPLORE_FIRST_KEEP_MS));
      expect(page?.nextCursor).toBe('two');
    });
    expect(exploreGrid).toHaveBeenCalledTimes(2);
  });

  it('waits for the next one once the old page is an hour old', async () => {
    exploreGrid.mockResolvedValueOnce(answer('one')).mockResolvedValueOnce(answer('two'));
    const source = exploreFirstSource(newDeps(), ENV);
    await source.get(at(0));
    expect((await source.get(at(EXPLORE_FIRST_STALE_MS))).page?.nextCursor).toBe('two');
  });

  it('a list that cannot be read is no page, and is asked for again after a minute', async () => {
    exploreGrid.mockRejectedValueOnce(new Error('no answer')).mockResolvedValueOnce(answer('one'));
    const source = exploreFirstSource(newDeps(), ENV);
    expect((await source.get(at(0))).page).toBeNull();
    expect(warn).toHaveBeenCalledWith('web.explore_first_failed', {
      errorClass: 'Error',
      served: 0,
    });
    expect((await source.get(at(EXPLORE_FIRST_RETRY_MS - 1))).page).toBeNull();
    expect(exploreGrid).toHaveBeenCalledTimes(1);
    await source.get(at(EXPLORE_FIRST_RETRY_MS));
    await vi.waitFor(async () => {
      const { page } = await source.get(at(EXPLORE_FIRST_RETRY_MS));
      expect(page?.nextCursor).toBe('one');
    });
  });
});
