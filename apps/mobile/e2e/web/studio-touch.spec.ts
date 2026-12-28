import { expect, test } from '@playwright/test';
import type { CDPSession, Page } from '@playwright/test';

import { SELECTORS } from '../selectors.ts';

// Two fingers on a slide, sent to a real browser as touches: what they hold follows them one to one
// from the first point, beside the text as well as on it. The slide is a fixture, which keeps nothing
// of a gesture, so everything is measured while the fingers are down.

const { post } = SELECTORS;

type Point = readonly [x: number, y: number];
/** The size and the turn of a box, and where its centre is, as the page draws them. */
type Drawn = { scale: number; turn: number; x: number; y: number };

const FRAMES = 12;

// A laptop may have a touch screen too.
test.use({ hasTouch: true });

async function touch(cdp: CDPSession, type: string, points: readonly Point[]): Promise<void> {
  await cdp.send('Input.dispatchTouchEvent', {
    type: type as 'touchStart',
    touchPoints: points.map(([x, y], id) => ({ x, y, id })),
  });
}

/** What the page has drawn of the first text, in its frame's own turn and size. */
async function drawn(page: Page): Promise<Drawn> {
  await page.evaluate(
    () =>
      new Promise((done) => {
        requestAnimationFrame(() => requestAnimationFrame(done));
      }),
  );
  return page.getByTestId(post.canvasBox.id('0')).evaluate((stop) => {
    const placed = stop.parentElement;
    if (placed === null) throw new Error('the text is drawn');
    const matrix = new DOMMatrix(getComputedStyle(placed).transform);
    const at = placed.getBoundingClientRect();
    return {
      scale: Math.hypot(matrix.a, matrix.b),
      turn: (Math.atan2(matrix.b, matrix.a) * 180) / Math.PI,
      x: at.x + at.width / 2,
      y: at.y + at.height / 2,
    };
  });
}

test('two fingers scale and turn a text one to one, on it and beside it', async ({ page }) => {
  await page.goto('/dev/screens/create/createTextIdle');
  await expect(page.getByTestId(post.canvasBox.id('0'))).toBeVisible();
  const cdp = await page.context().newCDPSession(page);
  const canvas = await page.getByTestId(post.canvas).boundingBox();
  if (canvas === null) throw new Error('the slide is drawn');
  const middle = canvas.x + canvas.width / 2;

  /** Two fingers go from one distance to another round `y`, and turn by 30 degrees on the way. */
  const spread = async (y: number, from: number, to: number): Promise<void> => {
    const at = (share: number): readonly [Point, Point] => {
      const half = (from + (to - from) * share) / 2;
      const angle = (30 * share * Math.PI) / 180;
      const [dx, dy] = [half * Math.cos(angle), half * Math.sin(angle)];
      return [
        [middle - dx, y - dy],
        [middle + dx, y + dy],
      ];
    };
    const start = await drawn(page);
    await touch(cdp, 'touchStart', [at(0)[0]]);
    await touch(cdp, 'touchStart', at(0));
    let before = await drawn(page);
    expect(before.scale).toBeCloseTo(start.scale, 2);
    for (let frame = 1; frame <= FRAMES; frame += 1) {
      await touch(cdp, 'touchMove', at(frame / FRAMES));
      const grown = 1 + ((to / from - 1) * frame) / FRAMES;
      await expect.poll(async () => (await drawn(page)).scale / start.scale).toBeCloseTo(grown, 1);
      const now = await drawn(page);
      // A turn may be held for a moment on a line, and is let go without a jump.
      expect(Math.abs(now.turn - before.turn)).toBeLessThan(8);
      before = now;
    }
    expect(before.scale / start.scale).toBeCloseTo(to / from, 1);
    expect(before.turn - start.turn).toBeCloseTo(30, 0);
    // Turned and scaled where it stands: the centre does not run away.
    expect(Math.hypot(before.x - start.x, before.y - start.y)).toBeLessThan(12);
    await touch(cdp, 'touchEnd', []);
    // The fixture takes it back to where it was.
    await expect.poll(async () => (await drawn(page)).turn).toBeCloseTo(start.turn, 1);
  };

  await spread((await drawn(page)).y, 140, 100);
  // On the empty ground above it they hold the text that was last in the hand.
  await spread(canvas.y + canvas.height * 0.08, 100, 140);
});

test('the button that takes a slide away takes a press on 44 points', async ({ page }) => {
  await page.goto('/dev/screens/create/createTextIdle');
  const button = page.getByTestId(post.stripRemove.id('remove'));
  await expect(button).toBeVisible();
  const box = await button.boundingBox();
  expect(box?.width).toBeGreaterThanOrEqual(44);
  expect(box?.height).toBeGreaterThanOrEqual(44);
});
