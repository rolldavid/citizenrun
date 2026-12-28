/// <reference lib="dom" />
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { UserProfileSchema } from '@citizenrun/shared';
import { nextFeedPage, findInSnapshot, readFeed } from './helpers/feed.ts';
import { expect, test } from '@playwright/test';
import type { Request, Response } from '@playwright/test';
import { z } from 'zod';

import { SELECTORS } from '../selectors.ts';
import { expectNoA11yViolations } from './helpers/a11y.ts';
import { apiHeaders, operationPath } from './helpers/api.ts';
import { t } from './helpers/catalog.ts';
import { freezeClock } from './helpers/clock.ts';
import { signedInState } from './helpers/session.ts';
import type { SeedUser } from './helpers/session.ts';
import { shot } from './helpers/shot.ts';

// TEST-e2e-photo-post: one photo picked, kept at the portrait crop, a caption and one office tag,
// then "Post": Home shows the post once it is live and never before, the post page shows it, and
// another user finds it on the author's profile. As seed user 02, with seed user 03 in a second
// context, in all four projects. The post of a passing attempt stays in the seeded database, which
// every run of the stack recreates, and the later journeys' images of the office page show it. An
// attempt that fails deletes the posts it made, so a retry leaves what one passing attempt leaves.

const { feed, post, profile, shell } = SELECTORS;

const JOURNEY_TIMEOUT_MS = 180_000;
/** The author, and the one client address it sends (TC-26). */
const AUTHOR: SeedUser = {
  handle: 'seed_user_02',
  email: 'seed_user_02@example.test',
  address: '198.51.100.102',
};
/** The reader, who does not follow the author in the seed. */
const READER: SeedUser = {
  handle: 'seed_user_03',
  email: 'seed_user_03@example.test',
  address: '198.51.100.103',
};
const MOBILE_DIR = resolve(import.meta.dirname, '../..');
/** The seeded stack's facts (TC-33), written at each start of the stack. */
const SEED_FACTS_FILE = resolve(MOBILE_DIR, 'e2e/.stack/seed-facts.json');
/** Synthetic test media: 1600 by 2000, flat shapes only. */
const PHOTO_FILE = resolve(MOBILE_DIR, 'e2e/fixtures/photo-1600x2000.jpg');
const CAPTION = 'Fixture caption from the photo post journey.';
/** How long a photo post may take from E-POST-01's answer to live. */
const LIVE_WITHIN_MS = 10_000;
const LIVE_POLL_MS = 500;
/** The post page's author row at expanded, whose second line ends with the post's age. */
const POST_AUTHOR = `[data-testid="${post.author}"]`;

const SeedFactsSchema = z.object({ officeWithDeadline: z.string().min(1) });
const OfficeSchema = z.object({ id: z.string().min(1), title: z.string().min(1) }).loose();
const CreatedPostSchema = z.object({ id: z.string().min(1) }).loose();
/** The items of a search in the order E-EXP-04 lists them; an office item names its office. */
const SearchSchema = z
  .object({ items: z.array(z.object({ kind: z.string(), office: z.unknown() }).loose()) })
  .loose();
/** E-POST-01's body carries the id the app made for the post (D-239). */
const CreatePostBodySchema = z.object({ id: z.string().min(1) }).loose();

function seedFacts(): z.infer<typeof SeedFactsSchema> {
  return SeedFactsSchema.parse(JSON.parse(readFileSync(SEED_FACTS_FILE, 'utf8')));
}

/** Whether a request is E-POST-01. */
function isCreatePost(request: Request): boolean {
  return (
    request.method() === 'POST' && new URL(request.url()).pathname === operationPath('createPost')
  );
}

/** Whether a response answers E-POST-01. */
function createsPost(response: Response): boolean {
  return isCreatePost(response.request());
}

/** The post id an E-POST-01 request carries, or null when its body has none. */
function postIdOf(request: Request): string | null {
  let body: unknown;
  try {
    body = request.postDataJSON();
  } catch {
    return null;
  }
  const parsed = CreatePostBodySchema.safeParse(body);
  return parsed.success ? parsed.data.id : null;
}

test.use({
  extraHTTPHeaders: { 'x-real-ip': AUTHOR.address },
  storageState: async ({ browser, baseURL }, use) => {
    await use(await signedInState(browser, baseURL, AUTHOR));
  },
});

/** The ids of the posts this attempt sent E-POST-01 for, whether or not an answer came back. */
let sentPostIds: string[] = [];

test.beforeEach(({ page }) => {
  sentPostIds = [];
  page.on('request', (request) => {
    if (!isCreatePost(request)) return;
    const id = postIdOf(request);
    if (id !== null && !sentPostIds.includes(id)) sentPostIds.push(id);
  });
});

// An attempt that fails deletes the posts it made (E-POST-03): the office page's posts grid, which
// the later journeys capture, then holds one post of this journey per project, retried or not.
test.afterEach(async ({ page }, testInfo) => {
  if (testInfo.status === testInfo.expectedStatus) return;
  const headers = await apiHeaders(page);
  for (const id of sentPostIds) {
    const deleted = await page.request.delete(
      operationPath('deletePost').replace('{id}', encodeURIComponent(id)),
      { headers },
    );
    // 404: E-POST-01 never created it.
    expect([204, 404], `E-POST-03 deletes the attempt's post ${id}`).toContain(deleted.status());
  }
});

test('a photo post goes live and shows on the profile', async ({
  page,
  browser,
  baseURL,
}, testInfo) => {
  test.setTimeout(JOURNEY_TIMEOUT_MS);
  const desktop = testInfo.project.name.startsWith('desktop');
  // The upload tickets expire by the server's real clock (PM-upload), so the browser keeps real time
  // until E-POST-01 has answered and fixes it before the first time-dependent assertion and capture.
  let postId = '';
  let postedAt = 0;

  await test.step('1: one photo, at the portrait crop', async () => {
    // Create opens from Home, which stays mounted under it and takes the new post in by itself.
    await page.goto('/');
    await expect(page.getByTestId(feed.home)).toBeVisible();
    const choose = page.getByTestId(post.fileInput);
    if (desktop) {
      await page.getByTestId(shell.createOpenDesktop.id('post')).click();
      await expect(page.getByTestId(post.createDialog)).toBeVisible();
    } else {
      await page.getByTestId(shell.createOpenPhone.id('post')).click();
      await expect.poll(() => new URL(page.url()).pathname, { message: 'Create' }).toBe('/create');
    }
    const [chooser] = await Promise.all([page.waitForEvent('filechooser'), choose.click()]);
    await chooser.setFiles(PHOTO_FILE);
    await expect(page.getByTestId(post.canvas)).toBeVisible();
    // The one button for the shape names the other one.
    await expect(page.getByTestId(post.stripRatio.id('ratio'))).toHaveAccessibleName(
      t('post:studio.makeSquare'),
    );
    await expectNoA11yViolations(page);
    await shot(page, 'post-create');
  });

  await test.step('2: a caption and one office tag', async () => {
    await page.getByTestId(post.cropConfirm).click();
    const caption = page.getByTestId(post.captionField);
    await caption.fill(CAPTION);
    await expect(caption).toHaveValue(CAPTION);
    const { officeWithDeadline } = seedFacts();
    const read = await page.request.get(
      operationPath('getOffice').replace('{idOrSlug}', encodeURIComponent(officeWithDeadline)),
      { headers: await apiHeaders(page) },
    );
    expect(read.ok(), 'GET /v1/offices/:slug answers').toBe(true);
    const office = OfficeSchema.parse(await read.json());

    await page.getByTestId(post.tagRow).click();
    await expect(page.getByTestId(post.tagSheet)).toBeVisible();
    await page.getByTestId(post.tagOfficeSearch.id('search')).fill(office.title);
    // A result row's id names its kind. Several offices may share a title, so the row is the one
    // at this office's place among the offices of the search the picker asks (ten offices at most).
    const query = new URLSearchParams({ q: office.title, type: 'all', limit: '10' });
    const found = await page.request.get(`${operationPath('search')}?${query.toString()}`, {
      headers: await apiHeaders(page),
    });
    expect(found.ok(), 'GET /v1/search answers').toBe(true);
    const place = SearchSchema.parse(await found.json())
      .items.filter((item) => item.kind === 'office')
      .findIndex((item) => OfficeSchema.parse(item.office).id === office.id);
    expect(place, 'the office is among the search results').toBeGreaterThanOrEqual(0);
    await page.getByTestId(post.tagOfficeResult.id('office')).nth(place).click();
    const chosen = page.getByTestId(post.tagOfficeChosen.id(office.id));
    await expect(chosen).toBeVisible();
    await expect(chosen).toContainText(office.title);
    await expectNoA11yViolations(page);
    await page.keyboard.press('Escape');
    await expect(page.getByTestId(post.tagSheet)).toBeHidden();
    await expect(page.getByTestId(post.tagRow)).toContainText(
      t('post:create.tagCount', { count: 1 }),
    );
    await expectNoA11yViolations(page);
  });

  await test.step('3: Post returns to Home, where the post appears once it is live', async () => {
    const [created] = await Promise.all([
      page.waitForResponse(createsPost),
      page.getByTestId(post.submit).click(),
    ]);
    expect(created.status(), 'E-POST-01 creates the post').toBe(201);
    postedAt = Date.now();
    postId = CreatedPostSchema.parse(await created.json()).id;
    await freezeClock(page);
    await expect.poll(() => new URL(page.url()).pathname, { message: 'Home' }).toBe('/');
    // Nothing is loaded again: Home follows the post until the server has finished it.
    const own = page.getByTestId(feed.ownPost);
    await expect(own.getByTestId(feed.itemMedia).first()).toBeVisible({ timeout: LIVE_WITHIN_MS });
    expect(Date.now() - postedAt, 'in the feed within ten seconds').toBeLessThanOrEqual(
      LIVE_WITHIN_MS,
    );
    await expect(own.getByTestId(post.processing)).toHaveCount(0);
    await expect(page.getByTestId(feed.upload)).toHaveCount(0);
    await expectNoA11yViolations(page);
  });

  await test.step('4: the post page shows the photo within ten seconds', async () => {
    await expect
      .poll(
        async () => {
          await page.goto(`/p/${postId}`);
          const drawn = page.getByTestId(post.media).or(page.getByTestId(post.processing));
          await drawn.first().waitFor();
          return page.getByTestId(post.processing).count();
        },
        { timeout: LIVE_WITHIN_MS, intervals: [LIVE_POLL_MS] },
      )
      .toBe(0);
    await expect(page.getByTestId(post.media)).toBeVisible();
    expect(Date.now() - postedAt, 'live within ten seconds of E-POST-01').toBeLessThanOrEqual(
      LIVE_WITHIN_MS,
    );
    await expectNoA11yViolations(page);
    // The side pane's author row is not live, but the post's age is the end of its second line.
    await shot(page, 'post-live', { mask: [POST_AUTHOR] });
  });

  await test.step("5: another user finds the post on the author's profile", async () => {
    const reader = await browser.newContext({
      extraHTTPHeaders: { 'x-real-ip': READER.address },
      storageState: await signedInState(browser, baseURL, READER),
    });
    try {
      const other = await reader.newPage();
      await freezeClock(other);
      const headers = await apiHeaders(other);
      const profileAnswer = await other.request.get('/v1/users/' + AUTHOR.handle, { headers });
      const author = UserProfileSchema.parse(await profileAnswer.json());
      const follow = await other.request.post('/v1/users/' + author.id + '/follow', {
        headers,
        data: {},
      });
      expect(follow.ok()).toBe(true);
      const loading = nextFeedPage(other, { cursor: false });
      await other.goto('/');
      const before = await loading;
      let fresh = before;
      await expect
        .poll(
          async () => {
            fresh = await readFeed(other, { refresh: '1' });
            return fresh.snapshotId;
          },
          { intervals: [5000], timeout: 45000 },
        )
        .not.toBe(before.snapshotId);
      const found = await findInSnapshot(
        other,
        fresh,
        (item) => item.type === 'post' && item.post.id === postId,
        25,
      );
      expect(found).not.toBeNull();
      const reloading = nextFeedPage(other, { cursor: false });
      await other.reload();
      expect((await reloading).snapshotId).toBe(fresh.snapshotId);
      await expect(other.getByTestId(feed.item).first()).toBeVisible();
      await expectNoA11yViolations(other);
      await other.goto(`/u/${AUTHOR.handle}`);
      await expect(other.getByTestId(profile.postGrid)).toBeVisible();
      await expect(other.getByTestId(profile.postCell.id(postId))).toBeVisible();
      await expectNoA11yViolations(other);
    } finally {
      await reader.close();
    }
  });
});
