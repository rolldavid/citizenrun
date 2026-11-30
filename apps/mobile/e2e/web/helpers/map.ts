import { expect } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';

import { SELECTORS } from '../../selectors.ts';

// The web map as the journeys see it: the container PM-map marks with `data-map-*` (TC-38), and
// its drawn pixels. No wait here is a fixed one: each is on an attribute or a polled comparison.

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
