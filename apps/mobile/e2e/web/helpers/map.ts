/// <reference lib="dom" />
import { expect } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';

import { SELECTORS } from '../../selectors.ts';

// The web map as the journeys see it: the container PM-map marks with `data-map-*` (TC-38), and
// its drawn pixels. No wait here is a fixed one: each is on an attribute, a line the app writes, a
// polled comparison or the frames the page draws.

const READY_TIMEOUT_MS = 20_000;
const CHANGE_TIMEOUT_MS = 5_000;

/** The map's container, which carries the `data-map-*` attributes. */
export function mapLocator(page: Page): Locator {
  return page.locator(`[data-testid="${SELECTORS.explore.map}"]`);
}

/** Waits until the map reports `data-map-state="ready"`. */
export async function waitForMapReady(page: Page, timeoutMs = READY_TIMEOUT_MS): Promise<void> {
  await expect(mapLocator(page)).toHaveAttribute('data-map-state', 'ready', {
    timeout: timeoutMs,
  });
}

/**
 * Runs `action`, then waits until the map has drawn what it caused: the container's
 * `data-map-features` is taken off first, and the map's next `idle` sets it again (TC-38). A press
 * on the map before then finds the features of the level that was shown before.
 */
export async function afterMapIdle(page: Page, action: () => Promise<void>): Promise<void> {
  await mapLocator(page).evaluate((element) => {
    element.removeAttribute('data-map-features');
  });
  await action();
  await expect(mapLocator(page)).toHaveAttribute('data-map-features', /^\d+$/, {
    timeout: READY_TIMEOUT_MS,
  });
}

/**
 * Waits until the map stands at the place it was sent to, with a level chosen: `prompt` is the line
 * that asks for a place of that level. From the view of the whole country the app says to zoom in
 * instead, until the camera has come to rest where the level is drawn. A key pressed before then
 * ends the flight half way.
 */
export async function waitForMapAtPlace(page: Page, prompt: string): Promise<void> {
  await waitForMapReady(page);
  await expect(
    page.getByTestId(SELECTORS.explore.mapPrompt),
    'the map stands at the place',
  ).toHaveText(prompt, { timeout: READY_TIMEOUT_MS });
}

/**
 * Waits until the page has drawn past `ms` from now, by its own clock. A move of the map that takes
 * `ms` ends in the first frame after them, however slowly the page draws; the frame after that one
 * finds it at rest. For a map whose layers go on fading, which is never idle.
 */
export async function waitForFramesPast(page: Page, ms: number): Promise<void> {
  await page.evaluate(
    (span) =>
      new Promise<void>((resolve) => {
        const from = performance.now();
        const frame = (): void => {
          if (performance.now() - from <= span) {
            requestAnimationFrame(frame);
            return;
          }
          requestAnimationFrame(() => {
            resolve();
          });
        };
        requestAnimationFrame(frame);
      }),
    ms,
  );
}

/**
 * Waits until the map's sheet on a phone has faded in: under reduced motion MO-sheet fades its
 * content in with a CSS transition that can start after the page looks settled, and an
 * accessibility check taken half way reads its text against a paler ground.
 */
export async function mapSheetAtRest(page: Page): Promise<void> {
  await expect(page.getByTestId(`${SELECTORS.explore.mapSheet}-content`)).toHaveCSS('opacity', '1');
}

/** The centre of the map's container, in page coordinates. */
export async function mapCentre(page: Page): Promise<{ x: number; y: number }> {
  const box = await mapLocator(page).boundingBox();
  if (box === null) {
    throw new Error('The map has no box on the page');
  }
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

/** One capture of the map's container. */
function capture(page: Page): Promise<Buffer> {
  return mapLocator(page).screenshot({ animations: 'disabled', caret: 'hide' });
}

/**
 * The map's pixels at rest: captures of the container, animations disabled, taken until two in a
 * row are the same, so a camera still easing is not taken for its end.
 */
export async function mapPixels(page: Page): Promise<Buffer> {
  let last = await capture(page);
  await expect
    .poll(
      async () => {
        const next = await capture(page);
        const same = next.equals(last);
        last = next;
        return same;
      },
      { message: 'the map comes to rest', timeout: CHANGE_TIMEOUT_MS },
    )
    .toBe(true);
  return last;
}

/** Waits until the map's pixels differ from `before`. */
export async function expectMapChanged(page: Page, before: Buffer): Promise<void> {
  await expect
    .poll(async () => !(await capture(page)).equals(before), {
      message: 'the map changes',
      timeout: CHANGE_TIMEOUT_MS,
    })
    .toBe(true);
}

/** Waits until the map's pixels equal `before` again. */
export async function expectMapSame(page: Page, before: Buffer): Promise<void> {
  await expect
    .poll(async () => (await capture(page)).equals(before), {
      message: 'the map is drawn as before',
      timeout: CHANGE_TIMEOUT_MS,
    })
    .toBe(true);
}
