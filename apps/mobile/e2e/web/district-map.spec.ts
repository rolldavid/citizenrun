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

const { office, person, explore, auth, shell } = SELECTORS;
const user = {
  handle: 'seed_user_01',
  email: 'seed_user_01@example.test',
  address: '198.51.100.101',
};
const facts = z.object({
  officeWithDeadline: z.string().min(1),
  districtHolder: z.object({ person: z.string().min(1), office: z.string().min(1) }),
});
function seedFacts(): z.infer<typeof facts> {
  const file = resolve(import.meta.dirname, '../.stack/seed-facts.json');
  return facts.parse(JSON.parse(readFileSync(file, 'utf8')));
}
async function selected(page: Page, expected: string): Promise<void> {
  await expect.poll(() => new URL(page.url()).searchParams.get('office')).toBe(expected);
  await waitForMapReady(page);
  await expect(page.getByTestId(explore.mapSheet)).toBeVisible();
  await expect(page.getByTestId(explore.mapSheetClose.id('close'))).toHaveAccessibleName(
    'Whole map',
  );
}
/** The map of an office stands beside the page in a wide window, and one press away elsewhere. */
async function showMiniMap(page: Page): Promise<void> {
  if ((page.viewportSize()?.width ?? 0) < 1024) {
    await page.getByTestId(office.detail.id('where')).click();
  }
}
async function cleared(page: Page): Promise<void> {
  await expect(page.getByTestId(explore.mapSheet)).toHaveCount(0);
  await expect(page.getByTestId(explore.mapCleared)).toHaveText('Showing the whole map.');
  await expect.poll(() => new URL(page.url()).searchParams.has('office')).toBe(false);
}
test.describe('District maps', () => {
  test.use({
    extraHTTPHeaders: { 'x-real-ip': user.address },
    storageState: async ({ browser, baseURL }, use) => {
      await use(await signedInState(browser, baseURL, user));
    },
  });
  test('open the district, return, reload and clear by keyboard', async ({ page }) => {
    test.setTimeout(120_000);
    const officeSlug = seedFacts().officeWithDeadline;
    const path = `/office/${officeSlug}`;
    await page.goto(path);
    const card = page.getByTestId(office.miniMap);
    await showMiniMap(page);
    await expect(card).toHaveAccessibleName(/ on the map$/);
    // The live map waits until the card comes near the view.
    await card.scrollIntoViewIfNeeded();
    await expect(page.getByTestId(office.miniMapPart.id('map'))).toHaveAttribute(
      'data-map-state',
      'ready',
      { timeout: 20_000 },
    );
    // The streets are credited on the map once they are drawn; after five seconds in view a button is left.
    const credit = page.getByTestId(office.miniMapPart.id('credit'));
    await expect(credit.getByRole('link')).toHaveCount(2, { timeout: 20_000 });
    // While a pointer rests on the names they stay, and the page has moved under this one.
    await page.mouse.move(0, 0);
    await expect(credit.getByRole('button')).toBeVisible({ timeout: 20_000 });
    await expect(credit.getByRole('link')).toHaveCount(0);
    const label = await card.getAttribute('aria-label');
    const place = /Show (.+) on the map$/.exec(label ?? '')?.[1];
    if (!place) throw new Error('The card must name its district');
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
  test('the map of an officeholder’s place opens their current seat', async ({ page }) => {
    const { districtHolder } = seedFacts();
    await page.goto(`/c/${districtHolder.person}`);
    const card = page.getByTestId(person.miniMap);
    // Beside the page in a wide window, and behind a row of its own elsewhere.
    await expect(page.getByTestId(person.screen)).toBeVisible();
    if ((page.viewportSize()?.width ?? 0) < 1024) {
      await page.getByTestId(person.part.id('where')).click();
    }
    await expect(card).toHaveAccessibleName(/ on the map$/);
    await card.click();
    await selected(page, districtHolder.office);
    // The map stands over the page it was opened from, with a way back to it.
    // The page under it has a back button of its own, out of reach of a reader and of Tab.
    await expect(page.getByRole('button', { name: 'Back', exact: true })).toHaveCount(1);
    await page.getByTestId(explore.screen).getByTestId(shell.appBarBack).click();
    await expect(card).toBeVisible();
    expect(new URL(page.url()).pathname).toBe(`/c/${districtHolder.person}`);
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
test('sign in returns a visitor to the district', async ({ page, context }, testInfo) => {
  test.setTimeout(90_000);
  // Each project exercises its own visitor's email flow, independently of cached sessions.
  const number =
    11 + testInfo.config.projects.findIndex((project) => project.name === testInfo.project.name);
  const email = `seed_user_${String(number)}@example.test`;
  await context.setExtraHTTPHeaders({ 'x-real-ip': `198.51.100.${String(100 + number)}` });
  const officeSlug = seedFacts().officeWithDeadline;
  await page.goto(`/office/${officeSlug}`);
  await showMiniMap(page);
  await page.getByTestId(office.miniMap).click();
  // D-1088: a visitor sees the district; no account is asked for.
  await selected(page, officeSlug);
  const district = `/explore?view=map&office=${officeSlug}`;
  expect(new URL(page.url()).pathname + new URL(page.url()).search).toBe(district);
  // The link Explore gives a visitor there, which names the district to come back to.
  await page.goto(`/sign-in?next=${encodeURIComponent(district)}`);
  await page.getByTestId(auth.emailOpen).click();
  await page.getByTestId(auth.emailField).fill(email);
  await page.getByTestId(auth.emailContinue).click();
  await expect(page.getByTestId(auth.codeField)).toBeVisible();
  await page.getByTestId(auth.codeField).fill(await readCode(page.request, email));
  await selected(page, officeSlug);
  expect((await page.request.get('/v1/me', { headers: { 'X-OS-Client': 'web' } })).status()).toBe(
    200,
  );
});
