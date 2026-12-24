import { resolve } from 'node:path';

import { expect, test } from '@playwright/test';
import type { Response } from '@playwright/test';
import { z } from 'zod';

import { SELECTORS } from '../selectors.ts';
import { apiHeaders, operationPath } from './helpers/api.ts';
import { picture } from './helpers/picture.ts';
import { signedInState } from './helpers/session.ts';
import type { SeedUser } from './helpers/session.ts';

// A video chosen in a browser goes to the details, is uploaded as it is, and is live on its post
// page with a video in it. As seed user 02. The post is deleted at the end, passed or not, so the
// other journeys see the seed they expect.

const { feed, post, shell } = SELECTORS;

const JOURNEY_TIMEOUT_MS = 240_000;
const LIVE_WITHIN_MS = 120_000;
const LIVE_POLL_MS = 1_000;
const AUTHOR: SeedUser = {
  handle: 'seed_user_02',
  email: 'seed_user_02@example.test',
  address: '198.51.100.102',
};
/** The seed's own synthetic clip: six seconds of 720p. */
const VIDEO_FILE = resolve(
  import.meta.dirname,
  '../../../../packages/db/src/seed/media/seed-video-720p-6s.mp4',
);
const PostSchema = z
  .object({ id: z.string().min(1), media: z.array(z.object({ kind: z.string() }).loose()) })
  .loose();

function createsPost(response: Response): boolean {
  const request = response.request();
  return (
    request.method() === 'POST' && new URL(request.url()).pathname === operationPath('createPost')
  );
}

test.use({
  extraHTTPHeaders: { 'x-real-ip': AUTHOR.address },
  storageState: async ({ browser, baseURL }, use) => {
    await use(await signedInState(browser, baseURL, AUTHOR));
  },
});

let postId = '';

test.beforeEach(() => {
  postId = '';
});

test.afterEach(async ({ page }) => {
  if (postId === '') return;
  const deleted = await page.request.delete(
    operationPath('deletePost').replace('{id}', encodeURIComponent(postId)),
    { headers: await apiHeaders(page) },
  );
  expect([204, 404], 'E-POST-03 deletes the post').toContain(deleted.status());
});

test('a video chosen in a browser goes live', async ({ page }, testInfo) => {
  test.setTimeout(JOURNEY_TIMEOUT_MS);
  await page.goto('/');
  await expect(page.getByTestId(feed.home)).toBeVisible();
  const choose = page.getByTestId(post.fileInput);
  if (testInfo.project.name.startsWith('desktop')) {
    await page.getByTestId(shell.createOpenDesktop.id('post')).click();
  } else {
    await page.getByTestId(shell.createOpenPhone.id('post')).click();
  }
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), choose.click()]);
  await chooser.setFiles(VIDEO_FILE);

  await page.getByTestId(post.captionField).fill('Fixture caption from the video journey.');
  await picture(page, '1-details');
  const [created] = await Promise.all([
    page.waitForResponse(createsPost),
    page.getByTestId(post.submit).click(),
  ]);
  expect(created.status(), 'E-POST-01 creates the post').toBe(201);
  postId = PostSchema.parse(await created.json()).id;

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
  const read = await page.request.get(`/v1/posts/${encodeURIComponent(postId)}`, {
    headers: await apiHeaders(page),
  });
  expect(PostSchema.parse(await read.json()).media.map((item) => item.kind)).toEqual(['video']);
  await expect(page.getByTestId(post.media)).toBeVisible();
  await picture(page, '2-live');
});
