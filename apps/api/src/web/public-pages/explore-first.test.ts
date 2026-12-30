import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Deps } from '../../deps.ts';
import type * as ExploreGrid from '../../services/explore/explore-grid.ts';
import type * as ListIssues from '../../services/reference/list-issues.ts';
import { testApiEnv } from '../../testing/env.ts';
import {
  EXPLORE_FIRST_KEEP_MS,
  EXPLORE_FIRST_RENEW_MS,
  EXPLORE_FIRST_RETRY_MS,
  EXPLORE_FIRST_STUCK_MS,
  EXPLORE_FIRST_WAIT_MS,
  exploreFirstSource,
} from './explore-first.ts';

const exploreGrid = vi.hoisted(() => vi.fn<typeof ExploreGrid.exploreGrid>());
vi.mock('../../services/explore/explore-grid.ts', async (original) => ({
  ...(await original<typeof ExploreGrid>()),
  exploreGrid,
}));
const listIssues = vi.hoisted(() => vi.fn<typeof ListIssues.listIssues>());
vi.mock('../../services/reference/list-issues.ts', () => ({ listIssues }));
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

const ISSUES = [{ id: 'rent-housing', name: 'Housing and rent', icon: 'rent', sort: 1 }];

/** A page that is told apart by its cursor. */
function answer(nextCursor: string): Awaited<ReturnType<typeof ExploreGrid.exploreGrid>> {
  return { items: [], nextCursor };
}

beforeEach(() => {
  exploreGrid.mockReset();
  listIssues.mockReset();
  listIssues.mockResolvedValue(ISSUES);
  warn.mockReset();
});

afterEach(() => {
  vi.useRealTimers();
});

/** A list whose reads are answered by hand, in the order they began. */
function byHand() {
  type Grid = Awaited<ReturnType<typeof ExploreGrid.exploreGrid>>;
  const reads: { resolve: (grid: Grid) => void; reject: (error: Error) => void }[] = [];
  exploreGrid.mockImplementation(
    () =>
      new Promise<Grid>((resolve, reject) => {
        reads.push({ resolve, reject });
      }),
  );
  return reads;
}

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
      allIssues: true,
      scope: null,
      state: null,
      cursor: null,
    });
  });

  it('keeps the topics with the list, and hands out neither where one cannot be read', async () => {
    exploreGrid.mockResolvedValue(answer('one'));
    const source = exploreFirstSource(newDeps(), ENV);
    expect(await source.get(at(0))).toMatchObject({ page: { nextCursor: 'one' }, issues: ISSUES });
    await source.get(at(1));
    expect(listIssues).toHaveBeenCalledTimes(1);
    listIssues.mockRejectedValue(new Error('no answer'));
    expect(await exploreFirstSource(newDeps(), ENV).get(at(0))).toMatchObject({
      page: null,
      issues: null,
    });
  });

  it('hands on what the list says of its parts', async () => {
    const items = [{ kind: 'office', phase: 'nation' }] as never;
    exploreGrid.mockResolvedValue({ items, nextCursor: null, state: null });
    const { page } = await exploreFirstSource(newDeps(), ENV).get(at(0));
    expect(page).toEqual({ items, nextCursor: null, state: null });
  });

  it('a stand-in replaces no page that may still go out, and the list is read again soon', async () => {
    const standIn = { ...answer('kept for a busy hour'), standIn: true as const };
    exploreGrid
      .mockResolvedValueOnce(answer('one'))
      .mockResolvedValueOnce(standIn)
      .mockResolvedValueOnce(answer('two'));
    const source = exploreFirstSource(newDeps(), ENV);
    await source.get(at(0));
    await source.get(at(EXPLORE_FIRST_RENEW_MS));
    // The read that began with that request is over before the next one asks.
    await new Promise(setImmediate);
    const next = await source.get(at(EXPLORE_FIRST_RENEW_MS + EXPLORE_FIRST_RETRY_MS - 1));
    expect(next.page?.nextCursor).toBe('one');
    expect(exploreGrid).toHaveBeenCalledTimes(2);
    expect((await source.get(at(EXPLORE_FIRST_KEEP_MS))).page?.nextCursor).toBe('two');
  });

  it('a stand-in is better than no list, and says what it is', async () => {
    const standIn = { ...answer('kept for a busy hour'), standIn: true as const };
    exploreGrid.mockResolvedValueOnce(standIn).mockResolvedValueOnce(answer('two'));
    const source = exploreFirstSource(newDeps(), ENV);
    expect((await source.get(at(0))).page).toEqual(standIn);
    expect((await source.get(at(EXPLORE_FIRST_RETRY_MS - 1))).page).toEqual(standIn);
    await source.get(at(EXPLORE_FIRST_RETRY_MS));
    await vi.waitFor(async () => {
      const { page } = await source.get(at(EXPLORE_FIRST_RETRY_MS));
      expect(page?.nextCursor).toBe('two');
    });
  });

  it('requests that come together share one read, and later ones the kept page', async () => {
    exploreGrid.mockResolvedValue(answer('one'));
    const source = exploreFirstSource(newDeps(), ENV);
    await Promise.all([source.get(at(0)), source.get(at(0)), source.get(at(1))]);
    await source.get(at(EXPLORE_FIRST_RENEW_MS - 1));
    expect(exploreGrid).toHaveBeenCalledTimes(1);
  });

  it('reads the next page in its last minute, and nobody waits for it', async () => {
    exploreGrid.mockResolvedValueOnce(answer('one')).mockResolvedValueOnce(answer('two'));
    const source = exploreFirstSource(newDeps(), ENV);
    await source.get(at(0));
    await source.get(at(EXPLORE_FIRST_RENEW_MS - 1));
    expect(exploreGrid).toHaveBeenCalledTimes(1);
    expect((await source.get(at(EXPLORE_FIRST_RENEW_MS))).page?.nextCursor).toBe('one');
    await vi.waitFor(async () => {
      const { page } = await source.get(at(EXPLORE_FIRST_RENEW_MS));
      expect(page?.nextCursor).toBe('two');
    });
    expect(exploreGrid).toHaveBeenCalledTimes(2);
  });

  it('hands out no page older than five minutes, however few ask for it', async () => {
    exploreGrid.mockResolvedValueOnce(answer('one')).mockResolvedValueOnce(answer('two'));
    const source = exploreFirstSource(newDeps(), ENV);
    await source.get(at(0));
    expect((await source.get(at(EXPLORE_FIRST_KEEP_MS))).page?.nextCursor).toBe('two');
  });

  it('while reading fails, the last page goes out until it is five minutes old, then none', async () => {
    exploreGrid.mockResolvedValueOnce(answer('one')).mockRejectedValue(new Error('no answer'));
    const source = exploreFirstSource(newDeps(), ENV);
    const { image } = await source.get(at(0));
    await source.get(at(EXPLORE_FIRST_RENEW_MS));
    await vi.waitFor(() => {
      expect(warn).toHaveBeenCalledTimes(1);
    });
    expect((await source.get(at(EXPLORE_FIRST_KEEP_MS - 1))).page?.nextCursor).toBe('one');
    expect(await source.get(at(EXPLORE_FIRST_KEEP_MS))).toMatchObject({ page: null, image });
    expect((await source.get(at(EXPLORE_FIRST_KEEP_MS + 1))).page).toBeNull();
  });

  it('a read that fails late gives no one a page older than five minutes', async () => {
    const reads = byHand();
    const source = exploreFirstSource(newDeps(), ENV);
    const first = source.get(at(0));
    await vi.waitFor(() => {
      expect(reads).toHaveLength(1);
    });
    reads[0]?.resolve(answer('one'));
    await first;
    // It begins while the page is still young, and has failed for a visitor of fifteen seconds later.
    expect((await source.get(at(EXPLORE_FIRST_KEEP_MS - 5_000))).page?.nextCursor).toBe('one');
    const late = source.get(at(EXPLORE_FIRST_KEEP_MS + 4_000));
    await vi.waitFor(() => {
      expect(reads).toHaveLength(2);
    });
    reads[1]?.reject(new Error('no answer'));
    expect((await late).page).toBeNull();
  });

  it('a read that never ends holds a visitor for two seconds, then the page goes out without a list', async () => {
    vi.useFakeTimers();
    const reads = byHand();
    const source = exploreFirstSource(newDeps(), ENV);
    const answered = vi.fn();
    const visit = source.get(at(0)).then(answered);
    await vi.advanceTimersByTimeAsync(EXPLORE_FIRST_WAIT_MS - 1);
    expect(answered).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    await visit;
    expect(answered).toHaveBeenCalledWith({
      page: null,
      issues: null,
      image: expect.objectContaining({ hash: '0123456789abcdef' }) as unknown,
      readAt: at(0),
    });
    // The wait of a visitor who has the answer leaves no timer behind.
    expect(vi.getTimerCount()).toBe(0);
    expect(reads).toHaveLength(1);
  });

  it('a read that is stuck is left for a new one, and what it says later changes nothing', async () => {
    vi.useFakeTimers();
    const reads = byHand();
    const source = exploreFirstSource(newDeps(), ENV);
    const visit = async (ms: number) => {
      const got = source.get(at(ms));
      await vi.advanceTimersByTimeAsync(EXPLORE_FIRST_WAIT_MS);
      return (await got).page?.nextCursor;
    };
    expect(await visit(0)).toBeUndefined();
    expect(await visit(EXPLORE_FIRST_STUCK_MS - 1)).toBeUndefined();
    expect(reads).toHaveLength(1);
    const next = source.get(at(EXPLORE_FIRST_STUCK_MS));
    await vi.advanceTimersByTimeAsync(0);
    expect(reads).toHaveLength(2);
    reads[1]?.resolve(answer('two'));
    expect((await next).page?.nextCursor).toBe('two');
    reads[0]?.resolve(answer('one'));
    expect(await visit(EXPLORE_FIRST_STUCK_MS + 1)).toBe('two');
  });

  it('a stuck read that fails in the end does not take the newer page away', async () => {
    vi.useFakeTimers();
    const reads = byHand();
    const source = exploreFirstSource(newDeps(), ENV);
    const stuck = source.get(at(0));
    await vi.advanceTimersByTimeAsync(EXPLORE_FIRST_WAIT_MS);
    await stuck;
    const next = source.get(at(EXPLORE_FIRST_STUCK_MS));
    await vi.advanceTimersByTimeAsync(0);
    reads[0]?.reject(new Error('no answer'));
    await vi.advanceTimersByTimeAsync(0);
    reads[1]?.resolve(answer('two'));
    expect((await next).page?.nextCursor).toBe('two');
    // The newer page keeps its own times: it is not read again before its last minute.
    const calls = exploreGrid.mock.calls.length;
    await source.get(at(EXPLORE_FIRST_STUCK_MS + EXPLORE_FIRST_RENEW_MS - 1));
    expect(exploreGrid).toHaveBeenCalledTimes(calls);
  });

  it('gives the image of the preview without reading the list', async () => {
    exploreGrid.mockReturnValue(new Promise(() => undefined));
    const source = exploreFirstSource(newDeps(), ENV);
    expect(await source.image(at(0))).toMatchObject({ hash: '0123456789abcdef' });
    expect(exploreGrid).not.toHaveBeenCalled();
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
