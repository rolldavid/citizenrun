import { expect, test } from '@playwright/test';
import type { Page, Response } from '@playwright/test';
import { z } from 'zod';

import { SELECTORS } from '../selectors.ts';
import { expectNoA11yViolations } from './helpers/a11y.ts';
import { apiHeaders, operationPath } from './helpers/api.ts';
import { t } from './helpers/catalog.ts';
import { picture } from './helpers/picture.ts';
import { signedInState } from './helpers/session.ts';
import type { SeedUser } from './helpers/session.ts';

// Words on a color, made in the studio with no photo at all: written, moved by hand, posted, drawn
// by the server and live on their post page, where a screen reader hears them. As seed user 02. The
// post is deleted at the end, passed or not, so the other journeys see the seed they expect.

const { feed, post, shell } = SELECTORS;

const JOURNEY_TIMEOUT_MS = 240_000;
const LIVE_WITHIN_MS = 120_000;
const LIVE_POLL_MS = 1_000;
const AUTHOR: SeedUser = {
  handle: 'seed_user_02',
  email: 'seed_user_02@example.test',
  address: '198.51.100.102',
};
const WORDS = 'Fixture words';
const PostSchema = z
  .object({
    id: z.string().min(1),
    media: z.array(z.object({ kind: z.string(), description: z.string().nullish() }).loose()),
  })
  .loose();

function createsPost(response: Response): boolean {
  const request = response.request();
  return (
    request.method() === 'POST' && new URL(request.url()).pathname === operationPath('createPost')
  );
}

/**
 * What has the focus as soon as the task of the next press is over. A phone's browser brings its
 * keyboard for a focus given within the press, and may not for a later one.
 */
async function focusAfterPress(
  page: Page,
  by: 'pointerup' | 'click',
  press: () => Promise<void>,
): Promise<string | null> {
  const armed = await page.evaluateHandle((type) => {
    const heard = new Promise<string | null>((resolve) => {
      window.addEventListener(
        type,
        () => {
          const read = (): void => {
            resolve(document.activeElement?.getAttribute('data-testid') ?? null);
          };
          // What comes first after the task the press is heard in: another task or a frame. A focus
          // the app puts off to a frame is given after this one is read.
          const next = new MessageChannel();
          next.port1.onmessage = read;
          next.port2.postMessage(null);
          requestAnimationFrame(read);
        },
        { capture: true, once: true },
      );
    });
    return { heard };
  }, by);
  await press();
  return armed.evaluate(({ heard }) => heard);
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

test('words on a color go live and are heard', async ({ page }, testInfo) => {
  test.setTimeout(JOURNEY_TIMEOUT_MS);
  const desktop = testInfo.project.name.startsWith('desktop');
  await page.goto('/');
  await expect(page.getByTestId(feed.home)).toBeVisible();
  await page
    .getByTestId(desktop ? shell.createOpenDesktop.id('post') : shell.createOpenPhone.id('post'))
    .click();
  await expect(page.getByTestId(post.starter.id('1'))).toBeVisible();
  await picture(page, '1-start');
  await page.getByTestId(post.starter.id('1')).click();

  // The starter opens a slide with a text that is typed in at once.
  const field = page.getByTestId(post.canvasTyping.id('typing'));
  await expect(field).toBeFocused();
  await field.fill(WORDS);
  await picture(page, '2-typing');
  const canvas = page.getByTestId(post.canvas);
  const stage = await canvas.boundingBox();
  if (stage === null) throw new Error('the slide is drawn');
  // A press beside the words ends the typing.
  const pressBeside = (): Promise<void> =>
    page.mouse.click(stage.x + stage.width / 2, stage.y + stage.height * 0.9);
  await pressBeside();
  await expect(field).toHaveCount(0);
  const box = page.getByTestId(post.canvasBox.id('0'));
  await expect(box).toHaveAccessibleName(new RegExp(WORDS, 'u'));
  await expectNoA11yViolations(page);

  // Dragged up with the pointer, then a little further with a key.
  const before = await box.boundingBox();
  if (before === null) throw new Error('the text is drawn');
  const from = { x: before.x + before.width / 2, y: before.y + before.height / 2 };
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x, from.y - 60, { steps: 6 });
  await page.mouse.up();
  await expect
    .poll(async () => (await box.boundingBox())?.y ?? before.y)
    .toBeLessThan(before.y - 40);
  const dragged = (await box.boundingBox())?.y ?? 0;
  await box.focus();
  await page.keyboard.press('ArrowUp');
  await expect.poll(async () => (await box.boundingBox())?.y ?? dragged).toBeLessThan(dragged);

  // Enter opens the words, which stay open when the key comes up; Escape puts them down.
  await page.keyboard.press('Enter', { delay: 100 });
  await expect(field).toBeFocused();
  await page.keyboard.type('!');
  await expect(field).toHaveValue(`${WORDS}!`);
  // Turned on its side a phone goes on at the end of the words.
  const size = page.viewportSize();
  if (!desktop && size !== null) {
    // The page is drawn anew for the other side, and the field with it: keys wait for that one.
    const turn = async (to: { width: number; height: number }): Promise<void> => {
      await field.evaluate((element) => {
        element.setAttribute('data-before-turn', '');
      });
      await page.setViewportSize(to);
      await expect(field).not.toHaveAttribute('data-before-turn');
      await expect(field).toBeFocused();
    };
    await turn({ width: size.height, height: size.width });
    await page.keyboard.type('!');
    await expect(field).toHaveValue(`${WORDS}!!`);
    await turn(size);
    await page.keyboard.press('Backspace');
    await expect(field).toHaveValue(`${WORDS}!`);
  }
  await page.keyboard.press('Escape');
  await expect(field).toHaveCount(0);
  await expect(box).toBeFocused();

  // A press on the words puts the caret there: behind the last letter, and before the first one.
  const pressWords = async (share: number): Promise<void> => {
    const at = await box.boundingBox();
    if (at === null) throw new Error('the text is drawn');
    const [x, y] = [at.x + at.width * share, at.y + at.height / 2];
    if (desktop) await page.mouse.click(x, y);
    else await page.touchscreen.tap(x, y);
    await expect(field).toBeFocused();
  };
  if (!desktop) {
    // Two fingers that rest on the words and go again are no press.
    const at = await box.boundingBox();
    if (at === null) throw new Error('the text is drawn');
    const [x, y] = [at.x + at.width / 2, at.y + at.height / 2];
    const cdp = await page.context().newCDPSession(page);
    const touch = (type: 'touchStart' | 'touchEnd', across: readonly number[]): Promise<unknown> =>
      cdp.send('Input.dispatchTouchEvent', {
        type,
        touchPoints: across.map((way, id) => ({ x: x + way, y, id })),
      });
    await touch('touchStart', [-20]);
    await touch('touchStart', [-20, 20]);
    await touch('touchEnd', []);
    await page.waitForTimeout(300);
    await expect(field).toHaveCount(0);
  }
  expect(await focusAfterPress(page, 'pointerup', () => pressWords(0.98))).toBe(
    post.canvasTyping.id('typing'),
  );
  await page.keyboard.type('?');
  await expect(field).toHaveValue(`${WORDS}!?`);
  await page.keyboard.press('Escape');
  await expect(field).toHaveCount(0);
  await pressWords(0.02);
  await page.keyboard.type('(');
  await expect(field).toHaveValue(`(${WORDS}!?`);
  await page.keyboard.press('Escape');
  await expect(field).toHaveCount(0);

  if (!desktop) {
    // A press on the ground under the slide puts the words down, as "Done" does.
    await pressWords(0.5);
    const slide = await canvas.boundingBox();
    if (slide === null) throw new Error('the slide is drawn');
    await page.touchscreen.tap(slide.x + slide.width / 2, slide.y + slide.height + 24);
    await expect(field).toHaveCount(0);
    await expect(box).toHaveAccessibleName(new RegExp(WORDS, 'u'));
  }

  await picture(page, '3-moved');

  // A sticker is one press in the tray, and says its word with the text. On a phone the tools of
  // the text the pointer left selected stand where the stickers do.
  if (!desktop) {
    await pressBeside();
    // Another text is ready for typing within its press too, and is gone again with no word in it.
    expect(await focusAfterPress(page, 'click', () => page.getByTestId(post.addText).tap())).toBe(
      post.canvasTyping.id('typing'),
    );
    await page.keyboard.press('Escape');
    await expect(field).toHaveCount(0);
  }
  await page.getByTestId(post.addSticker).click();
  // So is the search for the person to mention.
  expect(
    await focusAfterPress(page, 'click', () =>
      page
        .getByTestId(post.stickers)
        .getByRole('button', { name: t('post:studio.mention'), exact: true })
        .click(),
    ),
  ).toBe(post.stickerName);
  await page.getByTestId(post.stickerBack).click();
  await page
    .getByTestId(post.stickers)
    .getByRole('button', { name: t('post:studio.sticker.vote'), exact: true })
    .click();
  await expect(page.getByTestId(post.stickers)).toHaveCount(0);
  await expect(page.getByTestId(post.canvasBox.id('1'))).toHaveAccessibleName(
    t('post:studio.sticker.vote'),
  );

  await page.getByTestId(post.cropConfirm).click();
  const caption = page.getByTestId(post.captionField);
  await expect(caption).toBeFocused();
  await caption.fill('Fixture caption');
  // One step back and forth, and the caption is written on where it ended.
  await page.getByTestId(post.back).click();
  await page.getByTestId(post.cropConfirm).click();
  await expect(caption).toBeFocused();
  await page.keyboard.type('.');
  await expect(caption).toHaveValue('Fixture caption.');
  await picture(page, '4-details');
  await expectNoA11yViolations(page);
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
  const { media } = PostSchema.parse(await read.json());
  expect(media.map((item) => item.kind)).toEqual(['image']);
  expect(media[0]?.description).toContain(WORDS);
  expect(media[0]?.description).toContain(t('post:studio.sticker.vote'));
  await expect(page.getByTestId(post.media)).toBeVisible();
  await expect(page.getByRole('img', { name: new RegExp(WORDS, 'u') }).first()).toBeAttached();
  await picture(page, '5-live');
});
