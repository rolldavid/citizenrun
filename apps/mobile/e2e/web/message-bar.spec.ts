/// <reference lib="dom" />
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';

import { SELECTORS } from '../selectors.ts';

import { expectNoA11yViolations } from './helpers/a11y.ts';

// The bar a message is written in stays at the foot of its column, whatever the thread over it
// holds or does. A test in jsdom lays nothing out, so this runs in the browser. The threads are the
// fixtures of the screens; nothing is sent and no screenshot is taken.

const { messages } = SELECTORS;
const NONE = 'threadNewActive';
const ONE = 'threadHelpCandidate';
const MANY = 'threadMany';
/** A discussion with nothing in it and with much, and a group. */
const ROOMS = ['roomEmpty', 'roomMany', 'roomGroup'] as const;
/** How far a place may be from the one it is meant to be, in CSS pixels. */
const TOLERANCE = 1;
/** A phone's keyboard, as a browser that makes the page smaller for it draws one. */
const KEYBOARD = 300;

type Box = { top: number; bottom: number; left: number; right: number };

async function boxOf(page: Page, testId: string): Promise<Box> {
  const box = await page.getByTestId(testId).boundingBox();
  if (box === null) throw new Error(`${testId} is not drawn`);
  return { top: box.y, bottom: box.y + box.height, left: box.x, right: box.x + box.width };
}

async function open(page: Page, thread: string): Promise<void> {
  await page.goto(`/dev/screens/messages-id/${thread}`);
  await expect(page.getByTestId(messages.composer)).toBeVisible();
  await page.evaluate(async () => {
    await document.fonts.ready;
  });
}

/** Where the column of the thread ends: the top of a tab bar where one is drawn, else the window. */
async function columnFoot(page: Page): Promise<number> {
  return page.evaluate(() => {
    const tabs = document.querySelector('[data-testid="nav.tab-bar"]');
    const top = tabs?.getBoundingClientRect().top;
    return top === undefined || top === 0 ? window.innerHeight : top;
  });
}

async function expectAtFoot(page: Page, when: string): Promise<void> {
  await expect
    .poll(
      async () => Math.abs((await boxOf(page, messages.bar)).bottom - (await columnFoot(page))),
      { message: `the bar stands at the foot of its column ${when}` },
    )
    .toBeLessThanOrEqual(TOLERANCE);
  const scrolled = await page.evaluate(() => [window.scrollX, window.scrollY]);
  expect(scrolled, `the page itself does not scroll ${when}`).toEqual([0, 0]);
}

/** The lower edge of the lowest bubble. */
async function newestFoot(page: Page): Promise<number> {
  return page
    .getByTestId(messages.bubble)
    .evaluateAll((all) => Math.max(...all.map((one) => one.getBoundingClientRect().bottom)));
}

test('the bar stands at the foot with none, one and many messages', async ({ page }) => {
  const places: Box[] = [];
  for (const thread of [NONE, ONE, MANY]) {
    await open(page, thread);
    await expectAtFoot(page, `in ${thread}`);
    places.push(await boxOf(page, messages.bar));
    await expect(page.getByTestId(messages.send)).toHaveCount(0);
  }
  for (const place of places) {
    expect(Math.abs(place.top - (places[0]?.top ?? 0))).toBeLessThanOrEqual(TOLERANCE);
  }
  await expectNoA11yViolations(page);
});

test('a group and a discussion have the same bar at the same place', async ({ page }) => {
  await open(page, NONE);
  const direct = await boxOf(page, messages.bar);
  const window = page.viewportSize();
  if (window === null) throw new Error('no window');
  for (const room of ROOMS) {
    await page.setViewportSize(window);
    await page.goto(`/dev/screens/messages-room/${room}`);
    await expect(page.getByTestId(messages.composer)).toBeVisible();
    await page.evaluate(async () => {
      await document.fonts.ready;
    });
    await expectAtFoot(page, `in ${room}`);
    const place = await boxOf(page, messages.bar);
    expect(Math.abs(place.top - direct.top), room).toBeLessThanOrEqual(TOLERANCE);
    await page.getByTestId(messages.composer).fill('Line\nLine\nLine');
    await expectAtFoot(page, `with three lines in ${room}`);
    await page.setViewportSize({ width: window.width, height: window.height - KEYBOARD });
    await expectAtFoot(page, `over a keyboard in ${room}`);
  }
});

test('only the history scrolls', async ({ page }) => {
  await open(page, MANY);
  const before = await boxOf(page, messages.bar);
  const newest = page.getByText(/^60\. /).first();
  await expect(newest).toBeInViewport();
  const thread = await boxOf(page, messages.thread);
  await page.mouse.move((thread.left + thread.right) / 2, (thread.top + before.top) / 2);
  await page.mouse.wheel(0, -900);
  await expect(newest).not.toBeInViewport();
  expect(await boxOf(page, messages.bar)).toEqual(before);
  await page.mouse.move((before.left + before.right) / 2, (before.top + before.bottom) / 2);
  await page.mouse.wheel(0, 900);
  await expectAtFoot(page, 'after a wheel over the bar');
});

test('it stays there as the window is turned, made smaller and taken by a keyboard', async ({
  page,
}) => {
  const start = page.viewportSize();
  if (start === null) throw new Error('no window');
  await open(page, MANY);
  const sizes = [
    { width: 844, height: 390 },
    { width: 360, height: 740 },
    { width: 820, height: 1180 },
    { width: 1440, height: 900 },
    start,
  ];
  for (const size of sizes) {
    await page.setViewportSize(size);
    await expectAtFoot(page, `at ${String(size.width)} by ${String(size.height)}`);
  }
  await page.getByTestId(messages.composer).click();
  await page.setViewportSize({ width: start.width, height: start.height - KEYBOARD });
  await expectAtFoot(page, 'over a keyboard');
  await expect
    .poll(async () => (await newestFoot(page)) - (await boxOf(page, messages.bar)).top, {
      message: 'the newest message stands over the bar',
    })
    .toBeLessThanOrEqual(TOLERANCE);
});

/** What happens in one frame: the page is this much taller than its window, or the reader goes up. */
type Step = { taller?: number; up?: number; frames?: number };

/** The list has come to its end after it was opened, and nothing moves it any more. */
const AT_REST: Step = { frames: 30 };

/** Lets the steps follow each other, a frame each, or as many as said, and waits for what they do. */
async function play(page: Page, steps: readonly Step[]): Promise<void> {
  await page.getByTestId(messages.thread).evaluate(async (thread, all) => {
    const root = document.getElementById('root');
    const list = [...thread.querySelectorAll('*')].find((one) => one.scrollTop > 0);
    if (root === null || list === undefined) throw new Error('no list to scroll');
    const { height } = root.getBoundingClientRect();
    root.style.flex = 'none';
    root.style.height = `${String(height)}px`;
    for (const { taller, up = 0, frames = 1 } of all) {
      if (taller !== undefined) root.style.height = `${String(height + taller)}px`;
      if (up > 0) list.scrollTop -= up;
      for (let frame = 0; frame < frames; frame += 1) {
        await new Promise((done) => requestAnimationFrame(done));
        // The frame is laid out and drawn, and the next one has not begun.
        await new Promise((done) => setTimeout(done, 0));
      }
    }
  }, steps);
}

const underBar = async (page: Page): Promise<number> =>
  (await newestFoot(page)) - (await boxOf(page, messages.bar)).top;

test('a window that is taller for a moment leaves the newest message over the bar', async ({
  page,
}) => {
  for (const after of [0, 100]) {
    await open(page, MANY);
    // The browser takes the list up by itself, and tells of it when the next height is there.
    await play(page, [AT_REST, { taller: 336 }, { taller: after, frames: 10 }]);
    await expect.poll(() => underBar(page)).toBeLessThanOrEqual(TOLERANCE);
    await play(page, [{ taller: -KEYBOARD, frames: 10 }]);
    await expect
      .poll(() => underBar(page), { message: 'the newest message stands over a keyboard' })
      .toBeLessThanOrEqual(TOLERANCE);
  }
});

test('a reader who goes up after the window grew is left there', async ({ page }) => {
  const readers: readonly (readonly Step[])[] = [
    [{ taller: 200, frames: 3 }, { up: 400 }, { up: 400, frames: 10 }],
    [
      { taller: 200, frames: 5 },
      { up: 800, frames: 10 },
    ],
  ];
  for (const steps of readers) {
    await open(page, MANY);
    await play(page, [AT_REST, ...steps]);
    await play(page, [{ taller: -KEYBOARD, frames: 20 }]);
    expect(await underBar(page)).toBeGreaterThan(KEYBOARD);
  }
});

test('the arrow comes with words, and the field grows up to a few lines', async ({ page }) => {
  await open(page, MANY);
  const field = page.getByTestId(messages.composer);
  const empty = await boxOf(page, messages.bar);
  await field.fill('   ');
  await expect(page.getByTestId(messages.send)).toHaveCount(0);
  await field.fill('Hello');
  await expect(page.getByTestId(messages.send)).toBeVisible();
  // The arrow moves nothing up or down.
  expect((await boxOf(page, messages.bar)).top).toBeCloseTo(empty.top, 0);

  const heights: number[] = [];
  for (const lines of [1, 2, 3, 5, 12]) {
    await field.fill(Array.from({ length: lines }, () => 'Line').join('\n'));
    await expectAtFoot(page, `with ${String(lines)} lines`);
    const bar = await boxOf(page, messages.bar);
    heights.push(bar.bottom - bar.top);
  }
  const [one = 0, two = 0, three = 0, five = 0, twelve = 0] = heights;
  expect(two).toBeGreaterThan(one);
  expect(three).toBeGreaterThan(two);
  expect(five).toBeGreaterThan(three);
  expect(twelve).toBeCloseTo(five, 0);
  await expect
    .poll(async () => (await newestFoot(page)) - (await boxOf(page, messages.bar)).top)
    .toBeLessThanOrEqual(TOLERANCE);
});

test('"+", emojis and the field stand in their order and keep their places as the arrow comes and goes', async ({
  page,
}) => {
  await open(page, MANY);
  const field = page.getByTestId(messages.composer);
  const places = async (): Promise<Box[]> =>
    Promise.all([messages.attach, messages.emoji, messages.composer].map((id) => boxOf(page, id)));
  const [plus, emoji, words] = await places();
  if (plus === undefined || emoji === undefined || words === undefined) throw new Error('no bar');
  expect(plus.right).toBeLessThanOrEqual(emoji.left);
  expect(emoji.right).toBeLessThanOrEqual(words.left);

  for (const text of ['Hello', 'Line\nLine\nLine', 'word '.repeat(80)]) {
    await field.fill(text);
    const arrow = await boxOf(page, messages.send);
    const [plusNow, emojiNow, wordsNow] = await places();
    expect([plusNow?.left, emojiNow?.left, wordsNow?.left]).toEqual([
      plus.left,
      emoji.left,
      words.left,
    ]);
    // Inside the frame of the field, at its last line, and beside the words, never over them.
    const frame = await field.evaluate((element) => {
      const box = element.parentElement?.parentElement?.getBoundingClientRect();
      return box === undefined ? null : { right: box.right, top: box.top, bottom: box.bottom };
    });
    if (frame === null) throw new Error('no frame');
    expect(arrow.right).toBeLessThan(frame.right);
    expect(arrow.top).toBeGreaterThan(frame.top);
    expect(arrow.bottom).toBeLessThan(frame.bottom);
    expect(frame.bottom - arrow.bottom).toBeLessThan(arrow.bottom - arrow.top);
    expect(wordsNow?.right ?? Infinity).toBeLessThanOrEqual(arrow.left);
    // What takes a press is 44 points each way: more than the disc, and still beside the words.
    for (const [x, y] of [
      [arrow.left - 3, (arrow.top + arrow.bottom) / 2],
      [(arrow.left + arrow.right) / 2, arrow.top - 3],
      [(arrow.left + arrow.right) / 2, arrow.bottom + 3],
    ] as const) {
      const pressed = await page.evaluate(
        ([left, top]) =>
          document
            .elementFromPoint(left, top)
            ?.closest('[data-testid]')
            ?.getAttribute('data-testid'),
        [x, y] as const,
      );
      expect(pressed).toBe(messages.send);
    }
    expect((wordsNow?.right ?? Infinity) + 4).toBeLessThanOrEqual(arrow.left);
    const foot = await boxOf(page, messages.bar);
    expect(foot.right - frame.right).toBeCloseTo(plus.left - foot.left, 0);
  }

  // Too much to send: the arrow goes, and no line of the text breaks anew.
  const long = 'word '.repeat(399);
  await field.fill(long);
  await expect(page.getByTestId(messages.send)).toHaveCount(1);
  const before = await boxOf(page, messages.composer);
  await field.fill(`${long}words more`);
  await expect(page.getByTestId(messages.send)).toHaveCount(0);
  const after = await boxOf(page, messages.composer);
  expect([after.left, after.right]).toEqual([before.left, before.right]);
});

test('a photo goes by the arrow, and none stands there while it uploads', async ({ page }) => {
  await open(page, 'threadAttachment');
  await expect(page.getByTestId(messages.send)).toHaveCount(1);
  await expect(page.getByText(/^Send/)).toHaveCount(0);
  await expectNoA11yViolations(page);
  const ready = await boxOf(page, messages.bar);
  await open(page, 'threadAttachmentUploading');
  await expect(page.getByTestId(messages.send)).toHaveCount(0);
  // The card is as high, so the thread over it stood still.
  expect((await boxOf(page, messages.bar)).top).toBeCloseTo(ready.top, 0);
});

test('an emoji goes in where the caret stands, and the bar stays', async ({ page }) => {
  await open(page, MANY);
  const field = page.getByTestId(messages.composer);
  await field.fill('Yes please');
  await field.evaluate((element) => {
    (element as HTMLTextAreaElement).setSelectionRange(3, 3);
  });
  await page.getByTestId(messages.emoji).click();
  await expect(page.getByTestId(messages.emojiPanel)).toBeVisible();
  await expectAtFoot(page, 'with the emojis open');
  await page.getByTestId(messages.emojiItem).first().click();
  await expect(field).toHaveValue(/^Yes\S+ please$/u);
  await expectNoA11yViolations(page);
  await page.getByTestId(messages.emoji).click();
  await expect(page.getByTestId(messages.emojiPanel)).toHaveCount(0);
  await expectAtFoot(page, 'after the emojis');
});
