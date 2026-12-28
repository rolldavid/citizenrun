/// <reference lib="dom" />
import AxeBuilder from '@axe-core/playwright';
import { expect } from '@playwright/test';
import type { Page } from '@playwright/test';

import { SELECTORS } from '../../selectors.ts';

/** The WCAG A and AA rules every journey step is checked against; none is turned off (TEST-a11y-auto). */
const WCAG_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'];

/** The frames in a row without a running transition after which the page is at rest. */
const QUIET_FRAMES = 6;

/**
 * Waits until the page is at rest: a screen's entrance starts on the frame after it is drawn and
 * fades its blocks in (MO-entrance; one fade under reduced motion), and a sheet's starts only once
 * it has been measured. So the page is read after some frames in a row with no transition running
 * that has an end. A loop never ends and is not waited for.
 */
async function settle(page: Page): Promise<void> {
  await page.evaluate(async (quietFrames) => {
    const frame = (): Promise<void> =>
      new Promise((resolve) => {
        requestAnimationFrame(() => {
          resolve();
        });
      });
    for (let quiet = 0; quiet < quietFrames; quiet += 1) {
      await frame();
      const finite = document
        .getAnimations()
        .filter(
          (animation) =>
            animation.playState === 'running' &&
            animation.effect?.getComputedTiming().iterations !== Infinity,
        );
      if (finite.length > 0) {
        quiet = -1;
        await Promise.all(finite.map((animation) => animation.finished.catch(() => undefined)));
      }
    }
  }, QUIET_FRAMES);
}

/** Runs axe on the page at rest and fails, naming each rule and node, on any violation. */
export async function expectNoA11yViolations(page: Page): Promise<void> {
  await settle(page);
  const results = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze();
  expect(
    results.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`),
  ).toEqual([]);
}

/**
 * Brings the row of the office page's first declared runner whole into the window. A row that the
 * window's edge cuts through shows only some of its words, and read then it has a name that does
 * not match them. Called before a window opens over the page, which then keeps its place.
 */
export async function bringRunnersIntoView(page: Page): Promise<void> {
  const row = page.getByTestId(SELECTORS.office.declaredRunner.id('0'));
  await row.scrollIntoViewIfNeeded();
  await expect(row).toBeInViewport({ ratio: 1 });
}

/** Reads the office page with the row of its first declared runner whole in the window. */
export async function expectNoA11yViolationsAtRunners(page: Page): Promise<void> {
  await bringRunnersIntoView(page);
  await expectNoA11yViolations(page);
}
