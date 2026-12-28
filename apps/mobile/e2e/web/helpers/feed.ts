import { FeedPageSchema, ListSuggestionsResponseSchema } from '@citizenrun/shared';
import type {
  FeedItem,
  FeedPage,
  FeedReasonView,
  Page,
  SuggestionView,
  TFunction,
} from '@citizenrun/shared';
import { expect } from '@playwright/test';
import type { APIResponse, Locator, Page as PwPage } from '@playwright/test';

import { SELECTORS } from '../../selectors.ts';
import { apiHeaders } from './api.ts';
import { t } from './catalog.ts';

export async function nextFeedPage(
  page: PwPage,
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
async function getFeed(page: PwPage, params: Record<string, string>): Promise<APIResponse> {
  return page.request.get('/v1/feed', { headers: await apiHeaders(page), params });
}
export async function readFeed(page: PwPage, params: Record<string, string>): Promise<FeedPage> {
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
async function pageAfter(page: PwPage, first: FeedPage, cursor: string): Promise<FeedPage | null> {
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
  page: PwPage,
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
  page: PwPage,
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
  page: PwPage,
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

/** The turns one item may take when it is higher than a turn, or when the list has to go back to it. */
const TURNS_PER_ITEM = 3;
const EXTRA_TURNS = 10;

/** The place of each item of the list that is drawn, from 0, read from its label ("Item 12"). */
async function drawnPositions(page: PwPage): Promise<number[]> {
  const labels = await page
    .getByTestId(SELECTORS.feed.list)
    .getByRole('group', { name: /^Item [\d,]+$/u })
    .evaluateAll((items) => items.map((item) => item.getAttribute('aria-label') ?? ''));
  return labels.map((label) => Number(label.replace(/\D/gu, '')) - 1);
}

/**
 * Brings the item at `position` of the feed the page shows into view, stops there and returns it.
 * It goes by the item's place and not by its words: a card's drawing arrives after its row, and a
 * wheel that waits for the words runs past it. Turns back when the list has gone past, and fails
 * with the places it reached when the item is not drawn.
 */
export async function scrollToFeedItem(page: PwPage, position: number): Promise<Locator> {
  const list = page.getByTestId(SELECTORS.feed.list);
  const place = (position + 1).toLocaleString('en');
  const item = list.getByRole('group', { name: `Item ${place}`, exact: true });
  await list.hover();
  const most = (position + 1) * TURNS_PER_ITEM + EXTRA_TURNS;
  let drawn: number[] = [];
  for (let turn = 0; turn < most; turn += 1) {
    if (await item.isVisible()) {
      await item.scrollIntoViewIfNeeded();
      return item;
    }
    drawn = await drawnPositions(page);
    const isPast = drawn.length > 0 && drawn.every((each) => each > position);
    await page.mouse.wheel(0, isPast ? -WHEEL_TURN_PX : WHEEL_TURN_PX);
    await page.waitForTimeout(TURN_EVERY_MS);
  }
  throw new Error(
    `The feed did not draw its item ${place} in ${String(most)} turns; it stands at the items ${drawn.map((each) => each + 1).join(', ')}`,
  );
}

/** Turns the mouse wheel over the feed's list `turns` times, as `scrollFeedUntilVisible` does. */
export async function turnFeed(page: PwPage, turns: number): Promise<void> {
  await page.getByTestId(SELECTORS.feed.list).hover();
  for (let turn = 0; turn < turns; turn += 1) {
    await page.mouse.wheel(0, WHEEL_TURN_PX);
  }
}

/** A suggestion of an office. */
export type OfficeSuggestion = Extract<SuggestionView, { targetType: 'office' }>;

/** Resolves with the JSON of the next GET /v1/suggestions answer. Set it up before the action that sends the request. */
export async function nextSuggestions(page: PwPage): Promise<Page<SuggestionView>> {
  const response = await page.waitForResponse(
    (r) => new URL(r.url()).pathname === '/v1/suggestions' && r.request().method() === 'GET',
  );
  expect(response.status(), 'E-FEED-04 answers the suggestions').toBe(200);
  return ListSuggestionsResponseSchema.parse(await response.json());
}

/**
 * The English of an office suggestion's row: its title and its line (the feed catalog). The place
 * follows the title only where the title does not name it.
 */
export function officeSuggestionText(view: OfficeSuggestion): { name: string; line: string } {
  const translate = t as unknown as TFunction;
  const { title, jurisdiction } = view.office;
  return {
    name: title.includes(jurisdiction.name)
      ? title
      : translate('feed:suggestion.officeName', { office: title, place: jurisdiction.name }),
    line: translate('feed:suggestion.similarOffice'),
  };
}

/** The English title of a suggestions module that holds an office row. */
export function mixedSuggestionsTitle(): string {
  return (t as unknown as TFunction)('feed:suggestion.mixedTitle');
}

/** C-SuggestedFollows' derived id of a row under the right column's module. */
export function asideRowId(targetId: string): string {
  return `${SELECTORS.feed.asidePeople}-row-${targetId}`;
}

/** C-SuggestedFollows' derived id of a row's Follow button under the right column's module. */
export function asideFollowId(targetId: string): string {
  return `${SELECTORS.feed.asidePeople}-${targetId}`;
}

/** C-FollowButton's two labels in English: idle ("Follow") and done ("Following"). */
export function followButtonLabels(): { idle: string; done: string } {
  const translate = t as unknown as TFunction;
  return {
    idle: translate('common:ui.actions.follow'),
    done: translate('common:ui.actions.following'),
  };
}
