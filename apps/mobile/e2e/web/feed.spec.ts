/// <reference lib="dom" />
import { OfficeListPageSchema, parseFeedCursor } from '@citizenrun/shared';
import { expect, test } from '@playwright/test';
import { z } from 'zod';
import { SELECTORS } from '../selectors.ts';
import { expectNoA11yViolations } from './helpers/a11y.ts';
import { apiHeaders } from './helpers/api.ts';
import { freezeClock } from './helpers/clock.ts';
import {
  findInSnapshot,
  nextFeedPage,
  reasonSentence,
  repostHeaderText,
  scrollFeedUntilVisible,
} from './helpers/feed.ts';
import { signedInState } from './helpers/session.ts';
import { shot } from './helpers/shot.ts';

const viewer = {
  handle: 'seed_user_01',
  email: 'seed_user_01@example.test',
  address: '198.51.100.1',
};
const { feed } = SELECTORS;
test.use({
  extraHTTPHeaders: { 'x-real-ip': viewer.address },
  storageState: async ({ browser, baseURL }, use) => {
    await use(await signedInState(browser, baseURL, viewer));
  },
});

test('the feed pages, likes, hides and explains', async ({ page }, info) => {
  await freezeClock(page);
  const reload = async () => {
    // A mutation can refetch the outgoing document's feed just before reload.
    // Start listening at the new document's commit, before its scripts fetch the feed.
    const first = page
      .waitForEvent('framenavigated', (frame) => frame === page.mainFrame())
      .then(() => nextFeedPage(page, { cursor: false }));
    const [result] = await Promise.all([first, page.reload()]);
    return result;
  };
  const opening = nextFeedPage(page, { cursor: false });
  await page.goto('/');
  const first = await opening;
  const list = page.getByTestId(feed.list);
  const cards = page.getByTestId(feed.item);
  await expect(list).toBeVisible();
  expect(first.items.length).toBeGreaterThan(0);
  expect(first.items.length).toBeLessThanOrEqual(12);
  await expect(cards.first()).toBeVisible();
  const firstCard = cards.first();
  await expect(
    firstCard.getByTestId(feed.itemLike).or(firstCard.getByTestId(feed.itemRun.id('run'))),
  ).toHaveCount(1);
  const box = page.getByTestId(feed.itemMedia).or(page.getByTestId(feed.canvas)).first();
  await expect(box).toBeVisible();
  await expect
    .poll(async () => {
      const rect = await box.boundingBox();
      return rect ? rect.height / rect.width : 0;
    })
    .toBeCloseTo(1.25, 2);
  await expectNoA11yViolations(page);
  await shot(page, 'feed-top');
  const received = { done: false };
  const pagingRequest = page.waitForRequest((request) => {
    const url = new URL(request.url());
    return (
      request.method() === 'GET' && url.pathname === '/v1/feed' && url.searchParams.has('cursor')
    );
  });
  const next = nextFeedPage(page, { cursor: true }).then((result) => {
    received.done = true;
    return result;
  });
  await list.hover();
  for (let index = 0; index < 30 && !received.done; index += 1) await page.mouse.wheel(0, 1200);
  const continuation = await next;
  const cursor = parseFeedCursor(
    new URL((await pagingRequest).url()).searchParams.get('cursor') ?? '',
  );
  expect(cursor.s).toBe(first.snapshotId);
  expect(cursor.o).toBeGreaterThanOrEqual(first.items.length);
  expect(continuation.snapshotId).toBe(first.snapshotId);
  expect(continuation.items.length).toBeGreaterThan(0);
  await expectNoA11yViolations(page);

  let refreshed = await reload();
  expect(refreshed.snapshotId).toBe(first.snapshotId);
  // The first item with a like: a post, or a repost, whose like acts on the original.
  const likeable = (items: typeof refreshed.items) => {
    const item = items.find((entry) => entry.type === 'post' || entry.type === 'repost');
    if (item?.type === 'post') return { item, post: item.post, key: 'post' as const };
    if (item?.type === 'repost') return { item, post: item.original, key: 'original' as const };
    return null;
  };
  const original = likeable(refreshed.items);
  if (!original) throw new Error('Missing seeded post');
  const likePath = '/v1/posts/' + original.post.id + '/like';
  if (original.post.viewer.liked) {
    const off = await page.request.delete(likePath, { headers: await apiHeaders(page) });
    expect(off.ok()).toBe(true);
    refreshed = await reload();
  }
  const target = likeable(refreshed.items);
  if (!target) throw new Error('Missing reloaded post');
  const updated = target.post.counts.likes + 1;
  const like = page.getByTestId(feed.itemLike).first();
  let release: () => void = () => undefined;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  const path = '**' + likePath;
  await page.route(path, async (route) => {
    await held;
    await route.continue();
  });
  const liked = page.waitForResponse(
    (r) => r.url().endsWith(likePath) && r.request().method() === 'POST',
  );
  try {
    await like.click();
    await expect(like).toHaveAccessibleName(new RegExp('\\b' + String(updated) + '\\b'));
  } finally {
    release();
  }
  expect((await liked).ok()).toBe(true);
  await page.unroute(path);
  const after = await reload();
  expect(after.items.find((item) => item.id === target.item.id)).toMatchObject({
    [target.key]: { viewer: { liked: true }, counts: { likes: updated } },
  });
  await expectNoA11yViolations(page);

  const office = cards.filter({ has: page.getByTestId(feed.itemRun.id('run')) }).first();
  // Reload returns to the top. Later cards mount only as the list scrolls.
  await list.hover();
  await expect
    .poll(
      async () => {
        if (await office.count()) return true;
        await page.mouse.wheel(0, 900);
        return false;
      },
      { intervals: [100] },
    )
    .toBe(true);
  await office.getByTestId(feed.itemMenu).click();
  const hidden = page.waitForResponse(
    (r) => r.url().endsWith('/v1/feed/hide') && r.request().method() === 'POST',
  );
  await page.getByTestId(feed.itemHide).click();
  const response = await hidden;
  expect(response.status()).toBe(204);
  const { itemKey } = z.object({ itemKey: z.string() }).parse(response.request().postDataJSON());
  await expect(page.getByTestId(feed.toast)).toBeVisible();
  // Each viewport permanently hides a different office, sometimes on a later page.
  const matchesKey = (item: (typeof after.items)[number]) => item.key === itemKey;
  const remaining = await reload();
  expect(await findInSnapshot(page, remaining, matchesKey, 3)).toBeNull();
  await expectNoA11yViolations(page);
  const explained = remaining.items.find(
    (item) => !['set_location', 'confirm_districts', 'suggested_follows'].includes(item.type),
  );
  if (!explained) throw new Error('No explainable feed item');
  await page.getByTestId(feed.itemMenu).first().click();
  await page.getByTestId(feed.itemWhy).click();
  await expect(page.getByTestId(feed.why)).toContainText(reasonSentence(explained.reason));
  await expectNoA11yViolations(page);
  await expect(page.getByTestId(feed.why).getByRole('link')).toHaveAttribute(
    'href',
    '/settings/privacy',
  );
  await shot(page, 'feed-why');
  await page.keyboard.press('Escape');
  if (info.project.name.startsWith('desktop')) {
    const deadlines = page.waitForResponse(
      (r) => r.url().includes('/v1/offices?') && r.url().includes('deadlineWithin=45'),
    );
    const people = page.waitForResponse((r) => r.url().includes('/v1/suggestions'));
    await page.reload();
    await expect(page.getByTestId(feed.rightColumn)).toBeVisible();
    const answer = await deadlines;
    expect(answer.ok()).toBe(true);
    expect((await people).ok()).toBe(true);
    await expect(page.getByTestId(feed.asidePeople)).toBeVisible();
    // The seeded calendar can have no filings in the next 45 days.
    const { items } = OfficeListPageSchema.parse(await answer.json());
    const ledger = page.getByTestId(feed.asideDeadlines);
    if (items.length === 0) {
      await expect(ledger).toHaveCount(0);
    } else {
      await expect(ledger).toBeVisible();
      for (const office of items) await expect(ledger).toContainText(office.title);
    }
    await expectNoA11yViolations(page);
  }

  // Step 7: the three seeded reposts of seed account 08's post 8, by accounts the viewer follows,
  // collapse into one item under one header that names the first and counts the others, with no
  // reposter's note.
  const latest = await reload();
  const collapsed = await findInSnapshot(
    page,
    latest,
    (item) =>
      item.type === 'repost' &&
      item.original.author.handle === 'seed_user_08' &&
      item.original.caption === 'Seed post 8.',
    25,
  );
  if (collapsed?.type !== 'repost')
    throw new Error('The seeded reposts of post 8 are not in the feed');
  expect(collapsed.repostCount).toBe(3);
  const headerText = repostHeaderText(collapsed);
  const repostCard = cards
    .filter({ has: page.getByTestId(feed.repostHeader).filter({ hasText: headerText }) })
    .filter({ hasText: 'Seed post 8.' });
  const header = repostCard.getByTestId(feed.repostHeader);
  await scrollFeedUntilVisible(page, header, collapsed.position + 10);
  await expect(header.first()).toHaveText(headerText);
  await expect(repostCard.first().getByTestId(feed.itemNote.id('note'))).toHaveCount(0);
  await expectNoA11yViolations(page);
  await shot(page, 'feed-repost-collapse');
});
