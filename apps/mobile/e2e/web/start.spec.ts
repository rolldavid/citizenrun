/// <reference lib="dom" />
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { z } from 'zod';

import { SELECTORS } from '../selectors.ts';
import { signUpThroughApi } from './helpers/accounts.ts';
import { expectNoA11yViolations } from './helpers/a11y.ts';
import { apiHeaders, operationPath, pathOf } from './helpers/api.ts';
import { clientAddress, newRunId } from './helpers/run-id.ts';

// Where a person with an account starts, the five places of the menu, and the way back to Campaigns.

const { campaigns, explore, office, shell } = SELECTORS;
const JOURNEY_TIMEOUT_MS = 90_000;
const PLACES = ['explore', 'campaigns', 'chats', 'activity', 'profile'] as const;
/** The Explore list, read for its offices alone. */
const ExploreOfficesSchema = z.object({
  items: z.array(
    z
      .object({
        kind: z.string(),
        office: z.object({ id: z.uuid(), title: z.string() }).optional(),
      })
      .loose(),
  ),
});
type FollowedOffice = { id: string; title: string };
/** From here on the menu is a rail. */
const RAIL_FROM = 600;

function menuOf(page: Page): typeof shell.tab {
  return (page.viewportSize()?.width ?? 0) >= RAIL_FROM ? shell.rail : shell.tab;
}

function pathOfPage(page: Page): string {
  return new URL(page.url()).pathname;
}

/** Follows the first offices of the list as the page's account. */
async function followOffices(page: Page, count: number): Promise<FollowedOffice[]> {
  const answer = await page.request.get(operationPath('listExplore'), {
    headers: await apiHeaders(page),
  });
  const { items } = ExploreOfficesSchema.parse(await answer.json());
  const offices = items.flatMap((item) =>
    item.kind === 'office' && item.office !== undefined ? [item.office] : [],
  );
  const followed = offices.slice(0, count);
  expect(followed).toHaveLength(count);
  for (const { id } of followed) {
    const sent = await page.request.post(pathOf('followOffice', id), {
      headers: await apiHeaders(page),
    });
    expect(sent.ok(), `follow answers ${String(sent.status())}`).toBe(true);
  }
  return followed;
}

test.beforeEach(async ({ context }) => {
  test.setTimeout(JOURNEY_TIMEOUT_MS);
  const runId = newRunId();
  const address = clientAddress(runId);
  await context.setExtraHTTPHeaders({ 'x-real-ip': address });
  await signUpThroughApi(context, {
    email: `start_${runId}@example.test`,
    handle: `start${runId}`,
    address,
  });
});

test('an account starts in Explore and asks for no feed', async ({ page }) => {
  const asked: string[] = [];
  page.on('request', (request) => {
    asked.push(new URL(request.url()).pathname);
  });
  await page.goto('/');
  await expect(page).toHaveURL('/explore');
  await expect(page.getByTestId(explore.gridList)).toBeVisible();
  await page.waitForLoadState('networkidle');
  await expect(page.locator('#os-hero')).toHaveCount(0);
  expect(asked.filter((path) => path.startsWith('/v1/feed'))).toEqual([]);
  // One step of the history: Back does not lead through the start again.
  expect(await page.evaluate(() => history.length)).toBeLessThanOrEqual(2);
});

test('the menu names five places in one order, and each opens its page', async ({ page }) => {
  await page.goto('/explore');
  const menu = menuOf(page);
  const links = PLACES.map((place) => page.getByTestId(menu.id(place)).filter({ visible: true }));
  for (const link of links) await expect(link).toBeVisible();
  const boxes = await Promise.all(links.map((link) => link.boundingBox()));
  const at = boxes.map((box) => (box === null ? -1 : box.x + box.y));
  expect(at).toEqual([...at].sort((a, b) => a - b));
  for (const place of PLACES) {
    const link = page.getByTestId(menu.id(place)).filter({ visible: true });
    await link.click();
    await expect.poll(() => pathOfPage(page)).toBe(`/${place}`);
    await expect(link).toHaveAttribute('aria-current', 'page');
  }
  await expectNoA11yViolations(page);
});

test('Back from an office leads to the same search in Campaigns', async ({ page }) => {
  const [first] = await followOffices(page, 3);
  if (first === undefined) throw new Error('nothing was followed');
  await page.goto('/campaigns');
  const rows = page.getByTestId(campaigns.row);
  await expect(rows).toHaveCount(3);
  await expectNoA11yViolations(page);
  await page.getByTestId(campaigns.search).fill(first.title);
  const found = rows.filter({ hasText: first.title }).first();
  await expect(found).toBeVisible();
  // What a person looks for among their own stays out of the address.
  expect(new URL(page.url()).search).toBe('');
  const view = found.getByTestId(campaigns.view);
  await view.click();
  await expect(page.getByTestId(office.screen)).toBeVisible();
  expect(pathOfPage(page)).toMatch(/^\/office\//);
  await page.goBack();
  await expect(page).toHaveURL('/campaigns');
  await expect(page.getByTestId(campaigns.search)).toHaveValue(first.title);
  await expect(view).toBeFocused();
});

test('the "/" key leads to the search from a page without one', async ({ page }) => {
  await page.goto('/activity');
  await expect(page.getByTestId(SELECTORS.activity.screen)).toBeVisible();
  await page.keyboard.press('/');
  await expect(page.getByTestId(explore.searchField)).toBeFocused();
  expect(pathOfPage(page)).toBe('/explore');
});
