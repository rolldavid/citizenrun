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

test('two fingers scale and turn a text one to one, with no jump', async ({ page }) => {
  await page.goto('/dev/screens/create/createTextIdle');
  await expect(page.getByTestId(post.canvasBox.id('0'))).toBeVisible();
  const cdp = await page.context().newCDPSession(page);
  const start = await drawn(page);
  // Shares of the way the fingers go: from 100 points apart to 160, and round by 30 degrees.
  const at = (share: number, down: number): readonly [Point, Point] => {
    const half = 50 + 30 * share;
    const angle = (30 * share * Math.PI) / 180;
    const [dx, dy] = [half * Math.cos(angle), half * Math.sin(angle)];
    return [
      [start.x - dx, start.y + down - dy],
      [start.x + dx, start.y + down + dy],
    ];
  };
  for (const down of [0, 120]) {
    await touch(cdp, 'touchStart', [at(0, down)[0]]);
    await touch(cdp, 'touchStart', at(0, down));
    let before = await drawn(page);
    expect(before.scale).toBeCloseTo(start.scale, 2);
    for (let frame = 1; frame <= FRAMES; frame += 1) {
      await touch(cdp, 'touchMove', at(frame / FRAMES, down));
      const now = await drawn(page);
      const grown = 1 + (0.6 * frame) / FRAMES;
      expect(now.scale / start.scale).toBeCloseTo(grown, 1);
      // A turn may be held for a moment on a line, and is let go without a jump.
      expect(Math.abs(now.turn - before.turn)).toBeLessThan(8);
      before = now;
    }
    expect(before.scale / start.scale).toBeCloseTo(1.6, 1);
    expect(before.turn - start.turn).toBeCloseTo(30, 0);
    // Turned and scaled where it stands: the centre stays under the middle of the fingers.
    expect(Math.hypot(before.x - start.x, before.y - start.y)).toBeLessThan(12);
    await touch(cdp, 'touchEnd', []);
    await page.reload();
    await expect(page.getByTestId(post.canvasBox.id('0'))).toBeVisible();
  }
});
