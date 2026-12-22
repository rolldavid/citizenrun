import { FeedPageSchema } from '@citizenrun/shared';
import type { FeedItem, FeedPage, FeedReasonView, TFunction } from '@citizenrun/shared';
import { expect } from '@playwright/test';
import type { APIResponse, Locator, Page } from '@playwright/test';

import { SELECTORS } from '../../selectors.ts';
import { apiHeaders } from './api.ts';
import { t } from './catalog.ts';

export async function nextFeedPage(
  page: Page,
  match: { cursor: boolean; refresh?: boolean },
): Promise<FeedPage> {
  const response = await page.waitForResponse((r) => {
    const url = new URL(r.url());
    return (
      url.pathname === '/v1/feed' &&
      r.request().method() === 'GET' &&
      r.ok() &&
      url.searchParams.has('cursor') === match.cursor &&
      url.searchParams.has('refresh') === (match.refresh ?? false)
    );
  });
  return FeedPageSchema.parse(await response.json());
}
function label({ labelKey, params }: FeedReasonView, t: TFunction): string {
  const { name, office, place, state, issue } = params;
  switch (labelKey) {
    case 'feed:why.explore':
    case 'feed:why.suggestions':
    case 'feed:why.setLocation':
      return t(labelKey);
    case 'feed:why.followUser':
    case 'feed:why.followPerson':
      if (name) return t(labelKey, { name });
      break;
    case 'feed:why.followOffice':
    case 'feed:why.deadline':
      if (office) return t(labelKey, { office });
      break;
    case 'feed:why.district':
      if (place) return t(labelKey, { place });
      break;
    case 'feed:why.state':
      if (state) return t(labelKey, { state });
      break;
    case 'feed:why.issue':
      if (issue) return t(labelKey, { issue });
      break;
  }
  return t('feed:why.popular');
}
export function reasonSentence(reason: FeedReasonView): string {
  return label(reason, t as unknown as TFunction);
}
const TOO_MANY_REQUESTS = 429;
async function getFeed(page: Page, params: Record<string, string>): Promise<APIResponse> {
  return page.request.get('/v1/feed', { headers: await apiHeaders(page), params });
}
export async function readFeed(page: Page, params: Record<string, string>): Promise<FeedPage> {
  const result = await getFeed(page, params);
  expect(result.status(), 'E-FEED-01 answers a page').toBe(200);
  return FeedPageSchema.parse(await result.json());
}

/**
 * The page a cursor of the snapshot of `first` leads to, or null when the cursor stands at the
 * snapshot's end. There E-FEED-01 goes on to a continuation: it answers the first page of a newer
 * snapshot, or an empty last page, or 429 while the newest snapshot is under 30 seconds old. The
 * request limit answers 429 too, and then for every read until its minute ends: a first page is
 * read to tell the two apart, and the journey fails when that is refused as well.
 */
async function pageAfter(page: Page, first: FeedPage, cursor: string): Promise<FeedPage | null> {
  const result = await getFeed(page, { cursor });
  if (result.status() === TOO_MANY_REQUESTS) {
    await readFeed(page, {});
    return null;
  }
  expect(result.status(), 'E-FEED-01 answers a page').toBe(200);
  const next = FeedPageSchema.parse(await result.json());
  if (next.snapshotId === first.snapshotId) {
    return next.endOfFeed ? null : next;
  }
  if (Date.parse(next.snapshotCreatedAt) <= Date.parse(first.snapshotCreatedAt)) {
    throw new Error('Unexpected feed snapshot change');
  }
  return null;
}

/**
 * The first item of the snapshot of `first` that `matches`, reading at most `maxPages` pages of
 * it; null when none of them holds one, or when the snapshot ends before.
 */
export async function findInSnapshot(
  page: Page,
  first: FeedPage,
  matches: (item: FeedItem) => boolean,
  maxPages: number,
): Promise<FeedItem | null> {
  let current = first;
  for (let count = 0; count < maxPages; count += 1) {
    const found = current.items.find(matches);
    if (found) return found;
    if (!current.nextCursor || count + 1 >= maxPages) break;
    const next = await pageAfter(page, first, current.nextCursor);
    if (next === null) break;
    current = next;
  }
  return null;
}

/** A repost item of the feed. */
export type RepostItem = Extract<FeedItem, { type: 'repost' }>;

/** A reposter's name as the header writes it: the name, or the handle with its `@`. */
function nameOf(user: RepostItem['reposts'][number]['author']): string {
  return user.name ?? `@${user.handle}`;
}

/**
 * The English line a repost item shows over its post: one reposter by name, two by both names,
 * more by the first name and the count of the others.
 */
export function repostHeaderText(item: RepostItem): string {
  const translate = t as unknown as TFunction;
  const [first, second] = item.reposts;
  if (first === undefined) {
    throw new Error('A repost item names no reposter');
  }
  if (item.repostCount <= 1) {
    return translate('cards:repost.one', { name: nameOf(first.author) });
  }
  if (item.repostCount === 2 && second !== undefined) {
    return translate('cards:repost.two', {
      first: nameOf(first.author),
      second: nameOf(second.author),
    });
  }
  return translate('cards:repost.more', {
    name: nameOf(first.author),
    count: item.repostCount - 1,
  });
}

/** How often, and for how long, `refreshUntil` asks for a rebuilt feed. */
const REFRESH_EVERY_MS = 5_000;
const REFRESH_FOR_MS = 45_000;
/** The pages of one snapshot `refreshUntil` reads. */
const REFRESH_PAGES = 25;

/**
 * Asks for a rebuilt feed (`refresh=1`) every five seconds, for at most 45 seconds, until
 * `predicate` holds for the item of its snapshot that `matches` finds (null when none); returns the
 * snapshot's first page. A rebuild asked for too soon after the last returns the same snapshot, so
 * the poll outwaits that rule without a fixed sleep.
 */
export async function refreshUntil(
  page: Page,
  predicate: (found: FeedItem | null) => boolean,
  matches: (item: FeedItem) => boolean,
): Promise<FeedPage> {
  // Held in an object: the poll's callback fills it in.
  const answer: { page: FeedPage | null } = { page: null };
  await expect
    .poll(
      async () => {
        const first = await readFeed(page, { refresh: '1' });
        const found = await findInSnapshot(page, first, matches, REFRESH_PAGES);
        if (!predicate(found)) {
          return false;
        }
        answer.page = first;
        return true;
      },
      {
        message: 'A rebuilt feed holds the expected item',
        intervals: [REFRESH_EVERY_MS],
        timeout: REFRESH_FOR_MS,
      },
    )
    .toBe(true);
  if (answer.page === null) {
    throw new Error('No rebuilt feed was read');
  }
  return answer.page;
}

/** One turn of the mouse wheel over the feed, and the pause between turns while it settles. */
const WHEEL_TURN_PX = 1_200;
const TURN_EVERY_MS = 150;

/**
 * Turns the mouse wheel 1,200 px at a time over the feed's list until the locator is visible, at
 * most `turns` times; fails when it is still not visible. Returns the number of turns it took, so a
 * later step can scroll as far again.
 */
export async function scrollFeedUntilVisible(
  page: Page,
  locator: Locator,
  turns: number,
): Promise<number> {
  await page.getByTestId(SELECTORS.feed.list).hover();
  const state = { turned: 0 };
  await expect
    .poll(
      async () => {
        if (await locator.first().isVisible()) {
          return 'visible';
        }
        if (state.turned >= turns) {
          return 'out of turns';
        }
        await page.mouse.wheel(0, WHEEL_TURN_PX);
        state.turned += 1;
        return 'turning';
      },
      { intervals: [TURN_EVERY_MS], timeout: (turns + 1) * TURN_EVERY_MS * 4 + 10_000 },
    )
    .not.toBe('turning');
  await expect(locator.first()).toBeVisible();
  return state.turned;
}

/** Turns the mouse wheel over the feed's list `turns` times, as `scrollFeedUntilVisible` does. */
export async function turnFeed(page: Page, turns: number): Promise<void> {
  await page.getByTestId(SELECTORS.feed.list).hover();
  for (let turn = 0; turn < turns; turn += 1) {
    await page.mouse.wheel(0, WHEEL_TURN_PX);
  }
}
