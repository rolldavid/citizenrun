/// <reference lib="dom" />
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { test, expect } from '@playwright/test';
import type { Page } from '@playwright/test';
import { z } from 'zod';

import { SELECTORS } from '../selectors.ts';
import { waitForMapReady } from './helpers/map.ts';
import { readCode } from './helpers/mailbox.ts';
import { signedInState } from './helpers/session.ts';

const { office, person, explore, auth } = SELECTORS;
const user = {
  handle: 'seed_user_01',
  email: 'seed_user_01@example.test',
  address: '198.51.100.101',
};
const facts = z.object({ officeWithDeadline: z.string().min(1) });
function slug(): string {
  const file = resolve(import.meta.dirname, '../.stack/seed-facts.json');
  return facts.parse(JSON.parse(readFileSync(file, 'utf8'))).officeWithDeadline;
}
async function selected(page: Page, expected: string): Promise<void> {
  await expect.poll(() => new URL(page.url()).searchParams.get('office')).toBe(expected);
  await waitForMapReady(page);
  await expect(page.getByTestId(explore.mapSheet)).toBeVisible();
  await expect(page.getByTestId(explore.mapSheetClose.id('close'))).toHaveAccessibleName(
    'Whole map',
  );
}
async function cleared(page: Page): Promise<void> {
  await expect(page.getByTestId(explore.mapSheet)).toHaveCount(0);
  await expect(page.getByTestId(explore.mapCleared)).toHaveText('Showing the whole map.');
  await expect.poll(() => new URL(page.url()).searchParams.has('office')).toBe(false);
}
test.use({ extraHTTPHeaders: { 'x-real-ip': user.address } });
test.describe('District maps', () => {
  test.use({
    storageState: async ({ browser, baseURL }, use) => {
      await use(await signedInState(browser, baseURL, user));
    },
  });
  test('open the district, return, reload and clear by keyboard', async ({ page }) => {
    test.setTimeout(120_000);
    const officeSlug = slug();
    const path = `/office/${officeSlug}`;
    await page.goto(path);
    const card = page.getByTestId(office.miniMap);
    await expect(card).toHaveAccessibleName(/^Map with /);
    await expect(page.getByTestId(office.miniMapPart.id('map'))).toHaveAttribute(
      'data-map-state',
      'ready',
      { timeout: 20_000 },
    );
    await expect(page.getByTestId(office.miniMapPart.id('credit')).getByRole('link')).toHaveCount(
      3,
    );
    const label = await card.getAttribute('aria-label');
    const place = /^Map with (.+?) highlighted/.exec(label ?? '')?.[1];
    if (!place) throw new Error('The preview must identify its district');
    await card.focus();
    await page.keyboard.press('Enter');
    await selected(page, officeSlug);
    await expect(page.getByTestId(explore.mapSheet)).toContainText(place);
    await page.getByTestId(explore.mapSheetClose.id('close')).click();
    await cleared(page);
    await page.goBack();
    await expect(card).toBeVisible();
    await page.goto(`/explore?view=map&office=${officeSlug}`);
    await selected(page, officeSlug);
    await page.reload();
    await selected(page, officeSlug);
    await page.getByTestId(explore.map).locator('canvas').focus();
    await page.keyboard.press('Escape');
    await cleared(page);
  });
  test('the officeholder card opens their current seat', async ({ page }) => {
    await page.goto(`/office/${slug()}`);
    await page.locator('a[href^="/c/"]').first().click();
    const card = page.getByTestId(person.miniMap);
    await expect(card).toHaveAccessibleName(/^Map with /);
    const href = await page.locator('a[href^="/office/"]').first().getAttribute('href');
    if (!href) throw new Error('Missing current seat');
    await card.click();
    await selected(page, href.slice('/office/'.length));
  });
  test('a missing office leaves the whole map', async ({ page }) => {
    await page.goto('/explore?view=map&office=zz-no-such-office');
    await waitForMapReady(page);
    await expect
      .poll(() => new URL(page.url()).searchParams.has('office'), { timeout: 20_000 })
      .toBe(false);
    await expect(page.getByTestId(explore.mapSheet)).toHaveCount(0);
  });
});
test('sign in returns a visitor to the district', async ({ page }) => {
  test.setTimeout(90_000);
  const officeSlug = slug();
  await page.goto(`/office/${officeSlug}`);
  await page.getByTestId(office.miniMap).click();
  await expect
    .poll(() => new URL(page.url()).searchParams.get('next'))
    .toBe(`/explore?view=map&office=${officeSlug}`);
  await page.getByTestId(auth.emailOption).click();
  await page.getByTestId(auth.emailField).fill(user.email);
  await page.getByTestId(auth.emailContinue).click();
  await expect(page.getByTestId(auth.codeField)).toBeVisible();
  await page.getByTestId(auth.codeField).fill(await readCode(page.request, user.email));
  await selected(page, officeSlug);
});
