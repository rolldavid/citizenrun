/// <reference lib="dom" />
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { PostViewPageSchema, PostViewSchema, UnrepostPostResponseSchema } from '@citizenrun/shared';
import type { FeedItem, FeedPage, PostView, RepostPostBody } from '@citizenrun/shared';
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { z } from 'zod';

import { SELECTORS } from '../selectors.ts';
import { expectNoA11yViolations } from './helpers/a11y.ts';
import { apiHeaders, pathOf } from './helpers/api.ts';
import { freezeClock } from './helpers/clock.ts';
import {
  findInSnapshot,
  nextFeedPage,
  refreshUntil,
  repostHeaderText,
  scrollFeedUntilVisible,
  turnFeed,
} from './helpers/feed.ts';
import type { RepostItem } from './helpers/feed.ts';
import { memberFor } from './helpers/messages.ts';
import type { Member } from './helpers/messages.ts';
import { shot } from './helpers/shot.ts';

// TEST-e2e-repost: a seed account reposts another's post with a line, a follower's feed shows the
// repost under its header, the original's count rises by one, and the undo takes it away again.
// The four projects share one seeded database, so the set-up makes the start state each time.

const { feed, post } = SELECTORS;
/** The line the repost carries: a fixed sentence, so each project's captures stay the same. */
const NOTE = 'A line from the repost journey.';
const REPOSTER = 'seed_user_03';
const FOLLOWER = 'seed_user_04';
/** The account whose newest post the journey reposts. */
const AUTHOR = 'seed_user_02';
/** The pages of one feed snapshot the journey reads. */
const SNAPSHOT_PAGES = 25;
/** How many more wheel turns than the item's place in the feed the scroll may take. */
const EXTRA_TURNS = 10;

const SEED_FACTS_FILE = resolve(import.meta.dirname, '../.stack/seed-facts.json');
const SeedFactsSchema = z.object({ postOfSeed02: z.uuid().optional() }).loose();

/**
 * The seed fact `postOfSeed02`, the id of the newest live post of seed account 02; while the facts
 * file does not carry it, the same post read from E-USR-02, which lists an account's posts newest
 * first.
 */
async function postOfSeed02(member: Member): Promise<string> {
  const facts = existsSync(SEED_FACTS_FILE)
    ? SeedFactsSchema.parse(JSON.parse(readFileSync(SEED_FACTS_FILE, 'utf8')))
    : {};
  if (facts.postOfSeed02 !== undefined) {
    return facts.postOfSeed02;
  }
  const answer = await member.context.request.get(pathOf('listUserPosts', AUTHOR), {
    headers: await apiHeaders(member.page),
  });
  expect(answer.status(), 'E-USR-02 lists the posts').toBe(200);
  const newest = PostViewPageSchema.parse(await answer.json()).items.find(
    (entry) => entry.status === 'live',
  );
  if (newest === undefined) {
    throw new Error(`${AUTHOR} has no live post`);
  }
  return newest.id;
}

/** E-POST-02 as `member`. */
async function readPost(member: Member, postId: string): Promise<PostView> {
  const answer = await member.context.request.get(pathOf('getPost', postId), {
    headers: await apiHeaders(member.page),
  });
  expect(answer.status(), 'E-POST-02 answers').toBe(200);
  return PostViewSchema.parse(await answer.json());
}

/** Reloads the page and returns the first feed page the new document asks for. */
async function reloadFeed(page: Page): Promise<FeedPage> {
  // Listen from the new document's commit, so a refetch of the outgoing one is not taken.
  const first = page
    .waitForEvent('framenavigated', (frame) => frame === page.mainFrame())
    .then(() => nextFeedPage(page, { cursor: false }));
  const [result] = await Promise.all([first, page.reload()]);
  return result;
}

test('a repost reaches a follower and its undo leaves', async ({ browser }) => {
  const reposter = await memberFor(browser, REPOSTER);
  const follower = await memberFor(browser, FOLLOWER);
  try {
    await freezeClock(reposter.page);
    await freezeClock(follower.page);

    // Set-up: the follower follows the reposter (a repeat answers the current state), and an
    // earlier project's repost is taken back, so the journey starts with none.
    const followed = await follower.context.request.post(pathOf('followUser', reposter.id), {
      headers: await apiHeaders(follower.page),
    });
    expect(followed.ok(), 'E-USR-05 follows the reposter').toBe(true);
    const postId = await postOfSeed02(reposter);
    const repostPath = pathOf('repostPost', postId);
    const cleared = await reposter.context.request.delete(repostPath, {
      headers: await apiHeaders(reposter.page),
    });
    expect(cleared.status(), 'E-POST-08 takes back any earlier repost').toBe(200);
    const original = await readPost(reposter, postId);
    const before = original.counts.reposts;

    // Step 1: the reposter reposts the post with a line; the control turns before the answer.
    const page = reposter.page;
    await page.goto(`/p/${postId}`);
    const control = page.getByTestId(post.repostButton);
    const count = page.getByTestId(post.repostCount);
    const note = page.getByTestId(post.repostNote);
    await expect(control).toBeVisible();
    await expect(control).toBeEnabled();
    await expect(control).toHaveAttribute('aria-pressed', 'false');
    await control.click();
    await expect(note).toBeVisible();
    await note.fill(NOTE);
    await expectNoA11yViolations(page);
    await shot(page, 'repost-sheet');
    let release: () => void = () => undefined;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    const route = '**/v1/posts/*/repost';
    await page.route(route, async (request) => {
      await held;
      await request.continue();
    });
    const reposted = page.waitForResponse(
      (r) => new URL(r.url()).pathname === repostPath && r.request().method() === 'POST',
    );
    try {
      await page.getByTestId(post.repostConfirm).click();
      await expect(control).toHaveAttribute('aria-pressed', 'true');
      await expect(count).toHaveText(String(before + 1));
    } finally {
      release();
    }
    const answer = await reposted;
    expect(answer.status(), 'E-POST-07 makes the repost').toBe(201);
    const sent: RepostPostBody = z
      .object({ note: z.string().nullable() })
      .parse(answer.request().postDataJSON());
    expect(sent.note).toBe(NOTE);
    await expect(note).toBeHidden();
    await page.unroute(route);
    await page.reload();
    await expect(control).toHaveAttribute('aria-pressed', 'true');
    await expect(count).toHaveText(String(before + 1));
    await expectNoA11yViolations(page);

    // Step 2: the follower's rebuilt feed holds the repost, drawn under its header with the line.
    const isTarget = (item: FeedItem): boolean =>
      item.type === 'repost' &&
      item.original.id === postId &&
      item.reposts.some((entry) => entry.author.handle === REPOSTER);
    const opening = nextFeedPage(follower.page, { cursor: false });
    await follower.page.goto('/');
    await opening;
    const fresh = await refreshUntil(follower.page, (found) => found !== null, isTarget);
    const found = await findInSnapshot(follower.page, fresh, isTarget, SNAPSHOT_PAGES);
    if (found?.type !== 'repost') {
      throw new Error('The rebuilt feed lost the repost');
    }
    const item: RepostItem = found;
    const reloaded = await reloadFeed(follower.page);
    expect(reloaded.snapshotId).toBe(fresh.snapshotId);
    const headerText = repostHeaderText(item);
    // The post's own card: another repost by the same account carries the same header line.
    const withHeader = follower.page.getByTestId(feed.item).filter({
      has: follower.page.getByTestId(feed.repostHeader).filter({ hasText: headerText }),
    });
    const card =
      item.original.caption === null
        ? withHeader
        : withHeader.filter({ hasText: item.original.caption });
    const header = card.getByTestId(feed.repostHeader);
    const turns = await scrollFeedUntilVisible(follower.page, header, item.position + EXTRA_TURNS);
    await expect(header.first()).toHaveText(headerText);
    if (item.repostCount === 1) {
      await expect(card.first().getByTestId(feed.itemNote.id('note'))).toContainText(NOTE);
    }
    await expectNoA11yViolations(follower.page);
    await shot(follower.page, 'repost-in-feed');

    // Step 3: the original counts the repost.
    expect((await readPost(follower, postId)).counts.reposts).toBe(before + 1);

    // Step 4: one press takes the repost back with no dialog, and the follower's feed loses it.
    const undone = page.waitForResponse(
      (r) => new URL(r.url()).pathname === repostPath && r.request().method() === 'DELETE',
    );
    await control.click();
    await expect(note).toBeHidden();
    const undoAnswer = await undone;
    expect(undoAnswer.status(), 'E-POST-08 takes the repost back').toBe(200);
    expect(UnrepostPostResponseSchema.parse(await undoAnswer.json())).toEqual({
      reposted: false,
      repostCount: before,
    });
    await expect(control).toHaveAttribute('aria-pressed', 'false');
    if (before === 0) {
      await expect(count).toHaveCount(0);
    } else {
      await expect(count).toHaveText(String(before));
    }
    await expectNoA11yViolations(page);
    await refreshUntil(follower.page, (gone) => gone === null, isTarget);
    await reloadFeed(follower.page);
    await turnFeed(follower.page, turns);
    await expect(follower.page.getByTestId(feed.list)).toBeVisible();
    await expect(header).toHaveCount(0);
    await expectNoA11yViolations(follower.page);
  } finally {
    await reposter.context.close();
    await follower.context.close();
  }
});
