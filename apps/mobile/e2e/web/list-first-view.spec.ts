import { CAMPAIGNS_CONTROLS, CHATS_CONTROLS } from '@citizenrun/shared';
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';

import { signUpThroughApi } from './helpers/accounts.ts';
import { expectNoA11yViolations } from './helpers/a11y.ts';
import { clientAddress, newRunId } from './helpers/run-id.ts';

// Campaigns and Chats stand in the server's answer, before any of the app's code: what is pressed there
// is carried out, and nothing moves when the app takes over.

/** What the two lists are drawn from: held back, the page keeps its loading blocks. */
const LISTS =
  /\/v1\/(me\/)?(campaigns|chats|conversations|discussions|follows|invitations|rooms)(\/|\?|$)/u;
/** A box may be off by the rounding of a line. */
const PIXEL = 1;

type Box = { x: number; y: number; width: number; height: number };
type Control = { id: string; box: Box };

/** Opens a page and holds the app's code back; the function it gives lets the code come. */
async function openWithoutApp(page: Page, path: string): Promise<() => void> {
  let release: () => void = () => undefined;
  const app = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route('**/*.js', async (route) => {
    await app;
    await route.continue();
  });
  await page.goto(path, { waitUntil: 'commit' });
  await expect(page.locator('#os-hero')).toBeVisible();
  return release;
}

const inFrame = (page: Page, id: string) => page.locator(`#os-hero [data-os-control="${id}"]`);
const inApp = (page: Page, id: string) =>
  page.locator('#root').getByTestId(id).filter({ visible: true });

test.beforeEach(async ({ context }) => {
  test.setTimeout(60_000);
  const runId = newRunId();
  const address = clientAddress(runId);
  await context.setExtraHTTPHeaders({ 'x-real-ip': address });
  await signUpThroughApi(context, {
    email: `list_${runId}@example.test`,
    handle: `list${runId}`,
    address,
  });
});

for (const [path, controls] of [
  ['/campaigns', CAMPAIGNS_CONTROLS],
  ['/chats', CHATS_CONTROLS],
] as const) {
  test(`${path} does not move when the app takes over`, async ({ page }) => {
    await page.route(LISTS, () => undefined);
    const release = await openWithoutApp(page, path);
    await page.evaluate(() => document.fonts.ready.then(() => undefined));
    const stood: Control[] = [];
    for (const id of Object.values(controls)) {
      const box = await inFrame(page, id).boundingBox();
      if (box !== null) {
        stood.push({ id, box });
      }
    }
    expect(stood.length).toBeGreaterThan(4);
    await expectNoA11yViolations(page);

    release();
    await expect(page.locator('#os-hero')).toHaveCount(0);
    for (const { id, box } of stood) {
      const now = await inApp(page, id).boundingBox();
      for (const side of ['x', 'y', 'width', 'height'] as const) {
        expect(Math.abs((now?.[side] ?? -100) - box[side]), `${id}, ${side}`).toBeLessThanOrEqual(
          PIXEL,
        );
      }
    }
  });
}

test('what is typed and chosen on Campaigns before the app is there stays', async ({ page }) => {
  const release = await openWithoutApp(page, '/campaigns');
  await inFrame(page, CAMPAIGNS_CONTROLS.search).fill('mayor');
  await inFrame(page, CAMPAIGNS_CONTROLS.people).click();
  release();
  await expect(page.locator('#os-hero')).toHaveCount(0);
  await expect(inApp(page, CAMPAIGNS_CONTROLS.search)).toHaveValue('mayor');
  await expect(inApp(page, CAMPAIGNS_CONTROLS.people)).toHaveAttribute('aria-checked', 'true');
});

test('a new chat asked for before the app is there is begun', async ({ page }) => {
  const release = await openWithoutApp(page, '/chats');
  await inFrame(page, CHATS_CONTROLS.group).click();
  await inFrame(page, CHATS_CONTROLS.start).click();
  release();
  await expect(page.locator('#os-hero')).toHaveCount(0);
  await expect(page.getByRole('dialog')).toBeVisible();
  await expect(page.getByTestId(CHATS_CONTROLS.group)).toHaveAttribute('aria-selected', 'true');
});

test('the page does not wait for the app to draw its announcement bar', async ({ page }) => {
  let come: () => void = () => undefined;
  const bar = new Promise<void>((resolve) => {
    come = resolve;
  });
  await page.route('**/_expo/static/js/web/*.js', async (route) => {
    const response = await route.fetch();
    if ((await response.text()).includes('appbar.reserved')) {
      await bar;
    }
    await route.fulfill({ response });
  });
  await page.goto('/campaigns', { waitUntil: 'commit' });
  // The page answers under the bar of the view, which stands as it stood.
  await inApp(page, CAMPAIGNS_CONTROLS.people).click();
  await expect(inApp(page, CAMPAIGNS_CONTROLS.people)).toHaveAttribute('aria-checked', 'true');
  const shown = page.locator('#os-hero [data-os-bar]');
  await expect(shown).toBeVisible();
  await expect(page.getByTestId('appbar.close')).toHaveCount(0);
  const stood = await shown.boundingBox();
  come();
  await expect(page.locator('#os-hero')).toHaveCount(0);
  expect((await page.getByTestId('appbar.bar').boundingBox())?.height).toBe(stood?.height);
});
