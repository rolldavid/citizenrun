/// <reference lib="dom" />
import { expect } from '@playwright/test';
import type { Page } from '@playwright/test';

/** What a shot masks beside the `-live` elements: the CSS selectors of other elements whose look
 *  changes with the date, such as a flag inside a row that is not itself live. */
export type ShotOptions = { mask?: readonly string[] };

/**
 * Compares the whole page with its baseline once the fonts have loaded. Text that depends on the
 * current time carries a testID ending in `-live` and is masked, with any selector `options.mask`
 * adds. The pointer leaves the page first, so the control a step last clicked is drawn at rest, not
 * in its hover state. The tolerance, the animation setting and the snapshot path come from the
 * configuration.
 */
export async function shot(page: Page, name: string, options: ShotOptions = {}): Promise<void> {
  await page.mouse.move(-1, -1);
  await page.evaluate(async () => {
    await document.fonts.ready;
  });
  await expect(page).toHaveScreenshot(`${name}.png`, {
    fullPage: true,
    mask: [
      page.locator('[data-testid$="-live"]'),
      ...(options.mask ?? []).map((selector) => page.locator(selector)),
    ],
  });
}

/**
 * Draws `from` as `to` in the page's text, so a capture does not depend on a value that changes
 * with every run (a run's id inside an email address changes where a sentence wraps). Only the
 * drawn text changes; nothing the app holds does.
 */
export async function steadyText(page: Page, from: string, to: string): Promise<void> {
  await page.evaluate(
    ({ from: needle, to: replacement }) => {
      const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
        if (node.nodeValue?.includes(needle) === true) {
          node.nodeValue = node.nodeValue.split(needle).join(replacement);
        }
      }
    },
    { from, to },
  );
}
