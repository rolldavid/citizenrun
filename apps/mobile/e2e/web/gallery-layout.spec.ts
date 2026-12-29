/// <reference lib="dom" />
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';

import { expectNoA11yViolations } from './helpers/a11y.ts';

// The slots of C-ActionRow keep their place when Follow and Bookmark turn on and when Run changes
// its label: each part of a row is measured against the row's own box in the two states. A test
// in jsdom lays nothing out, so this runs in the browser, in all four projects. It takes no
// screenshot.

/** The parts of a row a screen can press. */
type Part = 'run' | 'follow' | 'bookmark';

/** Two rows of the gallery that differ only in what their controls say, and the parts both draw. */
const PAIRS: readonly { before: string; after: string; parts: readonly Part[] }[] = [
  {
    before: 'gallery.action-row-row-run-idle',
    after: 'gallery.action-row-row-running',
    parts: ['run', 'follow', 'bookmark'],
  },
  {
    before: 'gallery.action-row-sticky-run-idle',
    after: 'gallery.action-row-sticky-running',
    parts: ['run', 'follow', 'bookmark'],
  },
  {
    before: 'gallery.action-row-row-run-idle',
    after: 'gallery.action-row-running-following-bookmarked',
    parts: ['run', 'follow', 'bookmark'],
  },
];
/** The last row of the section: when it is drawn, every row is. */
const LAST_ROW = 'gallery.action-row-post-repost-disabled';
/** How far a part may be from its twin, in CSS pixels. */
const TOLERANCE = 1;

/** Where a part stands in its row: its left edge from the row's own, and its width. */
type Slot = { left: number; width: number };

async function slotOf(page: Page, row: string, part: Part): Promise<Slot> {
  const rowBox = await page.getByTestId(row).boundingBox();
  const partBox = await page.getByTestId(`${row}-${part}`).boundingBox();
  if (rowBox === null || partBox === null) {
    throw new Error(`${row}-${part} is not drawn`);
  }
  return { left: partBox.x - rowBox.x, width: partBox.width };
}

test('action row slots keep their place', async ({ page }) => {
  await page.goto('/dev/gallery?only=action-row');
  await expect(page.getByTestId(LAST_ROW)).toBeVisible();
  // A label is measured in its own face.
  await page.evaluate(async () => {
    await document.fonts.ready;
  });
  await expectNoA11yViolations(page);

  for (const { before, after, parts } of PAIRS) {
    await expect(page.getByTestId(before)).toBeVisible();
    await expect(page.getByTestId(after)).toBeVisible();
    for (const part of parts) {
      const first = await slotOf(page, before, part);
      const second = await slotOf(page, after, part);
      const name = `${before} and ${after}, ${part}`;
      expect(first.width, name).toBeGreaterThan(0);
      expect(Math.abs(first.left - second.left), `${name}: left`).toBeLessThanOrEqual(TOLERANCE);
      expect(Math.abs(first.width - second.width), `${name}: width`).toBeLessThanOrEqual(TOLERANCE);
    }
  }
});

/** The office row under a card, before and after its three actions are taken. */
const OFFICE_ROW = 'gallery.action-row-row-run-idle';
const OFFICE_ROW_DONE = 'gallery.action-row-running-following-bookmarked';
/** The smallest press target, which the third slot of every row under a card is as wide as. */
const TARGET = 44;

/** A box as a row's own box places it: its edges from the row's left edge, and its size. */
type Placed = { left: number; right: number; width: number; height: number };

/** The row's own box, and where each of its slots stands in it, left to right. */
async function slotsOf(page: Page, row: string): Promise<{ row: Placed; slots: Placed[] }> {
  const rowBox = await page.getByTestId(row).boundingBox();
  if (rowBox === null) {
    throw new Error(`${row} is not drawn`);
  }
  const slots: Placed[] = [];
  for (const slot of await page.getByTestId(row).locator(':scope > *').all()) {
    const box = await slot.boundingBox();
    if (box === null) {
      throw new Error(`a slot of ${row} is not drawn`);
    }
    slots.push({
      left: box.x - rowBox.x,
      right: box.x + box.width - rowBox.x,
      width: box.width,
      height: box.height,
    });
  }
  return {
    row: { left: 0, right: rowBox.width, width: rowBox.width, height: rowBox.height },
    slots,
  };
}

/** Where a control stands in its row: its edges from the row's left edge. */
async function placedIn(page: Page, row: string, control: string): Promise<Placed> {
  const rowBox = await page.getByTestId(row).boundingBox();
  const box = await page.getByTestId(control).boundingBox();
  if (rowBox === null || box === null) {
    throw new Error(`${control} is not drawn in ${row}`);
  }
  return {
    left: box.x - rowBox.x,
    right: box.x + box.width - rowBox.x,
    width: box.width,
    height: box.height,
  };
}

function near(first: number, second: number, name: string): void {
  expect(
    Math.abs(first - second),
    `${name}: ${String(first)} and ${String(second)}`,
  ).toBeLessThanOrEqual(TOLERANCE);
}

/**
 * A row is as high as its tallest button and the room the office row keeps above and below Run.
 * With every label on one line that is the office row's own height; a label that takes two lines
 * makes its button, and the row with it, taller by the second line and no more.
 */
function expectRowHeight(
  row: Placed,
  buttons: readonly Placed[],
  office: { row: Placed; run: Placed },
  name: string,
): void {
  const tallest = Math.max(...buttons.map((button) => button.height));
  near(row.height - tallest, office.row.height - office.run.height, `${name}: room round a button`);
  if (Math.abs(tallest - office.run.height) <= TOLERANCE) {
    near(row.height, office.row.height, `${name}: row height`);
  } else {
    expect(row.height, `${name}: a second line makes the row taller`).toBeGreaterThan(
      office.row.height,
    );
  }
}

// A title page's one button and a prompt's two stand in the office row's own grid: the first
// button starts where Run does, the last ends where Follow does, and the third slot, left empty,
// is where Bookmark is, so a feed's rows line up whatever card they are under.
test('every row under a card keeps the office row grid', async ({ page }) => {
  await page.goto('/dev/gallery?only=action-row');
  await expect(page.getByTestId(LAST_ROW)).toBeVisible();
  // A label is measured in its own face.
  await page.evaluate(async () => {
    await document.fonts.ready;
  });
  await expectNoA11yViolations(page);

  // The office row: two equal slots, then the slot of one target, the same before and after its
  // three actions are taken.
  const idle = await slotsOf(page, OFFICE_ROW);
  const done = await slotsOf(page, OFFICE_ROW_DONE);
  expect(idle.slots).toHaveLength(3);
  expect(done.slots).toHaveLength(3);
  for (const [at, slot] of idle.slots.entries()) {
    const after = done.slots[at];
    if (after === undefined) {
      throw new Error('the done row has a slot less');
    }
    near(slot.width, after.width, `office slot ${String(at)}: width`);
    near(slot.left, after.left, `office slot ${String(at)}: left`);
  }
  const [runSlot, followSlot, bookmarkSlot] = idle.slots;
  if (runSlot === undefined || followSlot === undefined || bookmarkSlot === undefined) {
    throw new Error('the office row has a slot less');
  }
  near(runSlot.width, followSlot.width, 'office row: the two equal slots');
  near(bookmarkSlot.width, TARGET, 'office row: the third slot');
  near(idle.row.height, done.row.height, 'office row: height');
  const run = await placedIn(page, OFFICE_ROW, `${OFFICE_ROW}-run`);
  const follow = await placedIn(page, OFFICE_ROW, `${OFFICE_ROW}-follow`);
  const office = { row: idle.row, run };

  // A title page: one button from Run's left edge to Follow's right edge, and the empty slot.
  for (const button of ['gallery.action-row-single', 'gallery.action-row-single-states']) {
    const row = `${button}-row`;
    const single = await slotsOf(page, row);
    const placed = await placedIn(page, row, button);
    near(placed.left, run.left, `${button}: left`);
    near(placed.right, follow.right, `${button}: right`);
    const empty = single.slots.at(-1);
    expect(single.slots, button).toHaveLength(2);
    near(empty?.width ?? 0, TARGET, `${button}: the third slot`);
    near(empty?.left ?? 0, bookmarkSlot.left, `${button}: where the third slot stands`);
    near(single.row.width, idle.row.width, `${button}: row width`);
    expectRowHeight(single.row, [placed], office, button);
    await expect(page.getByTestId(row).locator(':scope > *').last().locator('*')).toHaveCount(0);
  }

  // A label that takes two lines: the button grows, and the third slot stays where it is.
  const long = await slotsOf(page, 'gallery.action-row-single-long-row');
  const longButton = await placedIn(
    page,
    'gallery.action-row-single-long-row',
    'gallery.action-row-single-long',
  );
  near(longButton.left, run.left, 'a long label: left');
  near(longButton.right, follow.right, 'a long label: right');
  near(long.slots.at(-1)?.width ?? 0, TARGET, 'a long label: the third slot');
  near(
    long.slots.at(-1)?.left ?? 0,
    bookmarkSlot.left,
    'a long label: where the third slot stands',
  );
  expectRowHeight(long.row, [longButton], office, 'a long label');
  expect(longButton.height, 'a long label: the button grows').toBeGreaterThan(run.height);

  // A prompt: its two buttons in the two slots, and the empty slot.
  const prompt = 'gallery.action-row-location';
  const location = await slotsOf(page, prompt);
  const primary = await placedIn(page, prompt, `${prompt}-primary`);
  const secondary = await placedIn(page, prompt, `${prompt}-secondary`);
  expect(location.slots).toHaveLength(3);
  near(primary.left, run.left, 'location: the first button, left');
  near(primary.right, run.right, 'location: the first button, right');
  near(secondary.left, follow.left, 'location: the last button, left');
  near(secondary.right, follow.right, 'location: the last button, right');
  near(location.slots.at(-1)?.width ?? 0, TARGET, 'location: the third slot');
  near(
    location.slots.at(-1)?.left ?? 0,
    bookmarkSlot.left,
    'location: where the third slot stands',
  );
  near(location.row.width, idle.row.width, 'location: row width');
  expectRowHeight(location.row, [primary, secondary], office, 'location');
  await expect(page.getByTestId(prompt).locator(':scope > *').last().locator('*')).toHaveCount(0);
});

/** The box of the text that reads `text` inside one row of the gallery. */
async function textBox(
  page: Page,
  row: string,
  text: string,
): Promise<{ x: number; y: number; width: number; height: number; lineHeight: number }> {
  const element = page.getByTestId(row).getByText(text, { exact: true });
  const box = await element.boundingBox();
  if (box === null) {
    throw new Error(`${row} does not draw "${text}"`);
  }
  const lineHeight = await element.evaluate((node) =>
    Number.parseFloat(getComputedStyle(node).lineHeight),
  );
  return { ...box, lineHeight };
}

// A fact row's label keeps its words on one line beside a short value and above a long one: a
// value never squeezes it into a column of letters.
test('fact row labels keep their line', async ({ page }) => {
  await page.goto('/dev/gallery?only=fact-row');
  const long = 'gallery.fact-row-long-place';
  await expect(page.getByTestId(long)).toBeVisible();
  await page.evaluate(async () => {
    await document.fonts.ready;
  });

  for (const [row, label, value] of [
    ['gallery.fact-row-known', 'Term', '4 years'],
    [long, 'Where to file', 'The county board of elections office'],
  ] as const) {
    const rowBox = await page.getByTestId(row).boundingBox();
    const labelBox = await textBox(page, row, label);
    const valueElement = page.getByTestId(row).getByText(new RegExp(`^${value}`));
    const valueBox = await valueElement.boundingBox();
    if (rowBox === null || valueBox === null) {
      throw new Error(`${row} is not drawn`);
    }
    // One line of the label, whatever its value.
    expect(labelBox.height, `${row}: the label's lines`).toBeLessThan(labelBox.lineHeight * 1.5);
    // The value stays inside the row, at its right edge.
    expect(valueBox.x + valueBox.width, `${row}: the value's right edge`).toBeLessThanOrEqual(
      rowBox.x + rowBox.width + TOLERANCE,
    );
    if (row === long) {
      // Too long to stand beside the label: it starts under it.
      expect(valueBox.y, `${row}: the value under its label`).toBeGreaterThanOrEqual(
        labelBox.y + labelBox.height - TOLERANCE,
      );
    } else {
      // A short value shares the label's line.
      expect(Math.abs(valueBox.y - labelBox.y), `${row}: one line`).toBeLessThanOrEqual(
        labelBox.lineHeight,
      );
    }
  }
});

// No scroller of the app, and none of a page the server writes, draws a scrollbar: the two rules of
// NO_SCROLLBAR_CSS in the shell's stylesheet and in the document pages'. A bar that is drawn takes
// room inside its box, so the inside of a box that draws none is the box less its borders; the
// style says the same where the browser lays a bar over the content and it takes no room.
const SCROLLING_PAGES: readonly { path: string; ready: string | null }[] = [
  { path: '/dev/screens/campaigns/campaignsReady', ready: 'campaigns.list' },
  { path: '/dev/gallery?only=table', ready: 'gallery.theme-system' },
  { path: '/dev/gallery?only=sheet', ready: 'gallery.theme-system' },
  // A document page, which the server writes whole.
  { path: '/privacy', ready: null },
];

test('no scroller draws a scrollbar', async ({ page }) => {
  for (const { path, ready } of SCROLLING_PAGES) {
    await page.goto(path);
    await (ready === null
      ? expect(page.getByRole('heading', { level: 1 })).toBeVisible()
      : expect(page.getByTestId(ready).first()).toBeVisible());
    const found = await page.evaluate(() => {
      const bars: string[] = [];
      let scrollers = 0;
      const root = document.documentElement;
      if (window.innerWidth - root.clientWidth > 0 || window.innerHeight - root.clientHeight > 0) {
        bars.push('the window');
      }
      for (const element of document.querySelectorAll<HTMLElement>('*')) {
        const style = getComputedStyle(element);
        const scrolls = [style.overflowX, style.overflowY].some(
          (each) => each === 'auto' || each === 'scroll',
        );
        if (!scrolls && element !== root) continue;
        scrollers += 1;
        const across =
          element.offsetWidth -
          element.clientWidth -
          Number.parseFloat(style.borderLeftWidth) -
          Number.parseFloat(style.borderRightWidth);
        const down =
          element.offsetHeight -
          element.clientHeight -
          Number.parseFloat(style.borderTopWidth) -
          Number.parseFloat(style.borderBottomWidth);
        if (
          (element !== root && (across > 0.5 || down > 0.5)) ||
          style.getPropertyValue('scrollbar-width') !== 'none'
        ) {
          bars.push(element.dataset['testid'] ?? element.tagName.toLowerCase());
        }
      }
      return { bars, scrollers };
    });
    expect(found.bars, path).toEqual([]);
    // The page was read: its root at least is a scroller, and an app page has more.
    expect(found.scrollers, path).toBeGreaterThanOrEqual(ready === null ? 1 : 2);
  }
});
