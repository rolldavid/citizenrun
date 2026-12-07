/// <reference lib="dom" />
import { expect, test } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';

import { expectNoA11yViolations } from './helpers/a11y.ts';

// The media components in a browser: the player view mounts a real video element, a pointer shows
// the carousel's pager buttons, and the pictures load from the page's own origin. A test in jsdom
// mounts no player and lays nothing out, so this runs in all four projects. Every project asks
// for reduced motion, so no video starts by itself. It takes no screenshot.

const FAILED_TEXT = "This video can't play right now.";
/** How long a video may take to start after a press. */
const START_MS = 5000;

/** The video specimen of one state, by its kebab name. */
function player(page: Page, state: string): Locator {
  return page.getByTestId(`gallery.video-player-${state}`);
}

/** Makes one video specimen the active cell, as a list does once scrolling has settled. */
async function activate(page: Page, state: string): Promise<void> {
  await page.getByTestId(`gallery.video-player-${state}-activate`).click();
}

async function openSection(page: Page, slug: string, last: string): Promise<void> {
  await page.goto(`/dev/gallery?only=${slug}`);
  await expect(page.getByTestId(last)).toBeAttached();
  await page.evaluate(async () => {
    await document.fonts.ready;
  });
}

/** The number of video elements on the page: the app holds one player view at a time. */
async function videoCount(page: Page): Promise<number> {
  return page.locator('video').count();
}

/**
 * True when nothing hides the element: a control drawn at opacity 0 is on the page and takes no
 * pointer, which a visibility check alone does not see.
 */
async function isShown(locator: Locator): Promise<boolean> {
  return locator.evaluate((node) => {
    for (let each: Element | null = node; each !== null; each = each.parentElement) {
      const style = getComputedStyle(each);
      if (style.opacity === '0' || style.visibility === 'hidden' || style.display === 'none') {
        return false;
      }
    }
    return true;
  });
}

test.describe('video player', () => {
  test.beforeEach(async ({ page }) => {
    await openSection(page, 'video-player', 'gallery.video-player-unknown-duration');
  });

  test('the player mounts only when active', async ({ page }) => {
    // A cell that is not the active one keeps its poster, whatever is pressed.
    await activate(page, 'inactive');
    await expect(player(page, 'inactive').locator('video')).toHaveCount(0);
    await expect.poll(() => videoCount(page)).toBe(0);

    await activate(page, 'active-autoplay');
    const video = player(page, 'active-autoplay').locator('video');
    await expect(video).toHaveCount(1);
    await expect.poll(() => video.evaluate((node: HTMLVideoElement) => node.muted)).toBe(true);
    await expect.poll(() => video.evaluate((node: HTMLVideoElement) => node.loop)).toBe(true);
    // No browser controls: the app draws its own two.
    expect(await video.evaluate((node: HTMLVideoElement) => node.controls)).toBe(false);
    await expect(player(page, 'inactive').locator('video')).toHaveCount(0);
  });

  test('reduced motion shows the play block, and it plays', async ({ page }) => {
    await activate(page, 'active-autoplay');
    const play = page.getByTestId('gallery.video-player-active-autoplay-play');
    await expect(play).toBeVisible();
    await expect(play).toHaveAccessibleName('Play video');
    const video = player(page, 'active-autoplay').locator('video');
    await expect(video).toHaveCount(1);
    expect(await video.evaluate((node: HTMLVideoElement) => node.paused)).toBe(true);
    await play.click();
    await expect
      .poll(() => video.evaluate((node: HTMLVideoElement) => node.paused), { timeout: START_MS })
      .toBe(false);
    await expect(play).toHaveCount(0);
  });

  test('one player at a time', async ({ page }) => {
    // The gallery opens with one specimen as the active cell.
    await expect.poll(() => videoCount(page)).toBeLessThanOrEqual(1);
    for (const state of ['active-autoplay', 'landscape', 'autoplay-off', 'unknown-duration']) {
      await activate(page, state);
      await expect(player(page, state).locator('video')).toHaveCount(1);
      await expect.poll(() => videoCount(page)).toBe(1);
    }
    await activate(page, 'inactive');
    await expect.poll(() => videoCount(page)).toBe(0);
  });

  test('a failed video says so', async ({ page }) => {
    await activate(page, 'failed-source');
    const failed = player(page, 'failed-source');
    await expect(failed.getByText(FAILED_TEXT)).toBeVisible();
    await expect(page.getByTestId('gallery.video-player-failed-source-failed')).toHaveRole('alert');
    await expect(failed.getByRole('button', { name: 'Play video' })).toBeVisible();
    // The player view is gone and the mute button with it; the poster stays.
    await expect(failed.locator('video')).toHaveCount(0);
    await expect(page.getByTestId('gallery.video-player-failed-source-mute')).toHaveCount(0);
  });

  test('mute toggles its name', async ({ page }) => {
    await activate(page, 'active-sound-on');
    const mute = page.getByTestId('gallery.video-player-active-sound-on-mute');
    await expect(mute).toHaveAccessibleName('Mute');
    await mute.click();
    await expect(mute).toHaveAccessibleName('Unmute');
    await mute.click();
    await expect(mute).toHaveAccessibleName('Mute');
  });

  test('the video specimens pass the accessibility rules', async ({ page }) => {
    await activate(page, 'active-autoplay');
    await expect(player(page, 'active-autoplay').locator('video')).toHaveCount(1);
    await expectNoA11yViolations(page);
  });
});

test.describe('media carousel in a wide window', () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  test('pager buttons appear on hover', async ({ page }) => {
    await openSection(page, 'media-carousel', 'gallery.media-carousel-prefetching');
    const carousel = page.getByTestId('gallery.media-carousel-three');
    const next = page.getByTestId('gallery.media-carousel-three-next');
    const counter = page.getByTestId('gallery.media-carousel-three-counter');
    await carousel.scrollIntoViewIfNeeded();
    await expect(next).toBeAttached();
    await expect(counter).toHaveText('1 / 3');
    await page.mouse.move(0, 0);
    await expect.poll(() => isShown(next)).toBe(false);

    await carousel.hover();
    await expect.poll(() => isShown(next)).toBe(true);
    // The buttons stand outside the box, never over a photo.
    const box = await carousel.boundingBox();
    const button = await next.boundingBox();
    if (box === null || button === null) {
      throw new Error('the carousel is not drawn');
    }
    expect(button.x).toBeGreaterThanOrEqual(box.x + box.width);

    await page.mouse.move(0, 0);
    await expect.poll(() => isShown(next)).toBe(false);

    await carousel.hover();
    await expect.poll(() => isShown(next)).toBe(true);
    await next.click();
    await expect(counter).toHaveText('2 / 3');
    await expect(counter).toHaveAccessibleName('Photo 2 of 3');
  });
});

test('the photo and held media specimens pass the accessibility rules', async ({ page }) => {
  await openSection(page, 'media-carousel', 'gallery.media-carousel-prefetching');
  await expectNoA11yViolations(page);
  await openSection(page, 'held-media', 'gallery.held-media-long-cover-text');
  await expectNoA11yViolations(page);
  // A revealed picture, with the button that hides it again.
  await page.getByTestId('gallery.held-media-blurred-show').click();
  await expect(page.getByTestId('gallery.held-media-blurred-hide')).toBeVisible();
  await expectNoA11yViolations(page);
});
