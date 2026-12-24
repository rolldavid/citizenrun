/// <reference lib="dom" />
import { expect, test } from '@playwright/test';

import { SCREENS } from '../screens/routes.ts';
import { SELECTORS } from '../selectors.ts';
import { expectNoA11yViolations } from './helpers/a11y.ts';
import { picture } from './helpers/picture.ts';

// Every state of the post studio, drawn from its fixture in a real browser: nothing is wider than
// the window, axe finds nothing, and a picture of each is kept with the results. It signs nobody in
// and sends nothing.

const { post } = SELECTORS;
const STATES = SCREENS.filter((entry) => entry.path.startsWith('/dev/screens/create/'));

test('the list holds the states of the studio', () => {
  expect(STATES.length).toBeGreaterThan(40);
});

for (const state of STATES) {
  test(`${state.id} fits its window and can be used by everyone`, async ({ page }) => {
    await page.goto(state.path);
    await expect(page.getByTestId(post.studio)).toBeVisible();
    await state.prepare?.(page);
    await page.evaluate(async () => {
      await document.fonts.ready;
    });
    try {
      const wider = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );
      expect(wider, 'the page scrolls sideways').toBeLessThanOrEqual(0);
      await expectNoA11yViolations(page);
    } finally {
      await picture(page, state.id);
    }
  });
}
