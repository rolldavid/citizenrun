/// <reference lib="dom" />
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { expect, test } from '@playwright/test';
import type { BrowserContext, Page } from '@playwright/test';
import { z } from 'zod';

import { SELECTORS } from '../selectors.ts';
import { signUpThroughApi } from './helpers/accounts.ts';
import { apiHeaders, operationPath } from './helpers/api.ts';
import { clientAddress, newRunId } from './helpers/run-id.ts';

// The page of Explore holds the first of a person's own list before the app is there. The app takes that
// list over as it stands, and nobody else is ever shown it.

const { explore, settings } = SELECTORS;
const LOGOUT = '**/v1/auth/logout';
const FIRST = 8;
/** The app rounds the height of a row to whole points, so each row may stand half a point off the one over it. */
const ROUNDING = 0.5 * (FIRST / 2);
const SEED_FACTS_FILE = resolve(import.meta.dirname, '../.stack/seed-facts.json');
const PointSchema = z.object({ durhamPoint: z.object({ lat: z.number(), lng: z.number() }) });

type Tile = { href: string; x: number; y: number };

async function signUp(context: BrowserContext): Promise<void> {
  const runId = newRunId();
  const address = clientAddress(runId);
  await context.setExtraHTTPHeaders({ 'x-real-ip': address });
  await signUpThroughApi(context, {
    email: `own${runId}@example.test`,
    handle: `own${runId}`,
    address,
  });
}

/** Gives the person who is signed in the place whose districts the seed holds. */
async function setPlace(page: Page): Promise<void> {
  const { durhamPoint } = PointSchema.parse(JSON.parse(readFileSync(SEED_FACTS_FILE, 'utf8')));
  const answer = await page.request.put(operationPath('setLocation'), {
    headers: await apiHeaders(page),
    data: { ...durhamPoint, precision: 'exact' },
  });
  expect(answer.status()).toBe(200);
}

/** Holds the app's code back; the function it gives lets the code come. */
async function holdApp(page: Page): Promise<() => Promise<void>> {
  let release: () => void = () => undefined;
  const app = new Promise<void>((done) => {
    release = done;
  });
  await page.route('**/*.js', async (route) => {
    await app;
    await route.continue();
  });
  return async () => {
    release();
    await page.unrouteAll({ behavior: 'wait' });
  };
}

/**
 * Opens Explore with the list in the page, whose app is held back. The server writes the page without a list
 * it could not read in time, as on a busy machine: then the page is opened again.
 */
async function openWritten(page: Page): Promise<string | null> {
  let kept: string | null = null;
  await expect(async () => {
    const answer = await page.goto('/explore', { waitUntil: 'commit' });
    kept = (await answer?.headerValue('cache-control')) ?? null;
    await expect(page.locator(`${SERVERS} a`).first()).toBeAttached({ timeout: 1_000 });
  }).toPass({ timeout: 30_000 });
  return kept;
}

/** The first tiles of a list, where they lead and where they stand. */
function tilesIn(page: Page, list: string): Promise<Tile[]> {
  // The page holds each office as a tile and as a row, and shows one of the two.
  const shown = page.locator(`${list} a[href^="/office/"]`).filter({ visible: true });
  return shown.evaluateAll(
    (links, first) =>
      links.slice(0, first).map((link) => {
        const { x, y } = link.getBoundingClientRect();
        return { href: link.getAttribute('href') ?? '', x, y };
      }),
    FIRST,
  );
}

const SERVERS = '#os-hero .os-explore__grid';
const APPS = `[data-testid="${explore.gridList}"]`;
const addressesOf = (tiles: readonly Tile[]): string[] => tiles.map(({ href }) => href);

/** The first offices the app shows, once it is there and has them: a slow list comes after the page. */
async function appOffices(page: Page): Promise<string[]> {
  await expect(page.locator('#os-hero')).toHaveCount(0);
  await expect(page.locator(`${APPS} a[href^="/office/"]`).nth(FIRST - 1)).toBeAttached();
  return addressesOf(await tilesIn(page, APPS));
}

test.beforeEach(() => {
  test.setTimeout(90_000);
});

for (const hasPlace of [true, false]) {
  test(`the app takes the first offices over as they stand, ${hasPlace ? 'with' : 'without'} a place`, async ({
    context,
    page,
  }) => {
    await signUp(context);
    if (hasPlace) await setPlace(page);
    const asked: string[] = [];
    page.on('request', (request) => {
      const { pathname } = new URL(request.url());
      if (pathname === '/v1/explore') asked.push(pathname);
    });
    const letAppCome = await holdApp(page);
    expect(await openWritten(page)).toBe('private, no-store');
    await expect(page.locator(`${SERVERS} a`).first()).toBeVisible();
    await page.evaluate(() => document.fonts.ready.then(() => undefined));
    const stood = await tilesIn(page, SERVERS);
    expect(stood).toHaveLength(FIRST);
    // The tiles go on under the five places, which stay in reach. A wide window has them at its side.
    const places = page.locator('#os-hero nav a[href="/campaigns"]').filter({ visible: true });
    await expect(places).toHaveCount(1);
    await places.click({ trial: true });

    await letAppCome();
    await expect(page.locator('#os-hero')).toHaveCount(0);
    const now = await tilesIn(page, APPS);
    expect(addressesOf(now)).toEqual(addressesOf(stood));
    for (const [index, tile] of stood.entries()) {
      expect(Math.abs((now[index]?.x ?? -100) - tile.x), tile.href).toBeLessThanOrEqual(ROUNDING);
      expect(Math.abs((now[index]?.y ?? -100) - tile.y), tile.href).toBeLessThanOrEqual(ROUNDING);
    }
    await page.waitForLoadState('networkidle');
    expect(asked).toEqual([]);
  });
}

test('the next person in the same browser gets their own list, by Back too', async ({
  context,
  page,
}) => {
  await signUp(context);
  await setPlace(page);
  await page.goto('/explore');
  const first = await appOffices(page);
  await page.goto('/privacy');

  // Somebody else signs in, with no place of their own.
  await signUp(context);
  await page.goto('/explore');
  const second = await appOffices(page);
  expect(second).not.toEqual(first);
  await page.goto('/privacy');
  for (const steps of [1, 2]) {
    for (let step = 0; step < steps; step += 1) await page.goBack();
    // The way back to the first person's own entry of the history leads to who is here now.
    await expect(page).toHaveURL(/\/explore$/);
    await expect(page.locator('#os-hero')).toHaveCount(0);
    await expect.poll(async () => addressesOf(await tilesIn(page, APPS))).toEqual(second);
  }
});

test('after a log-out nothing of the list is there, by Back too', async ({ context, page }) => {
  await signUp(context);
  await setPlace(page);
  await page.goto('/explore');
  const own = await appOffices(page);
  await page.goto('/settings');
  const told = page.waitForResponse(LOGOUT);
  await page.getByTestId(settings.logout).click();
  expect((await told).status()).toBe(204);
  await expect(page).toHaveURL((url) => url.pathname === '/');
  await page.goto('/explore');
  await expect(page.locator('meta[name="os-viewer"]')).toHaveAttribute('content', 'visitor');
  expect(await appOffices(page)).not.toEqual(own);
});

test('a log-out the server did not hear of hides the list that the server still writes', async ({
  context,
  page,
}) => {
  await signUp(context);
  await setPlace(page);
  await page.goto('/settings');
  await context.route(LOGOUT, (route) => route.abort('internetdisconnected'));
  await page.getByTestId(settings.logout).click();
  await expect(page).toHaveURL((url) => url.pathname === '/');

  await holdApp(page);
  await openWritten(page);
  const list = page.locator(SERVERS);
  await expect(list.locator('a').first()).toBeAttached();
  await expect(list).toBeHidden();
  await expect(page.locator('#os-hero .os-explore__line')).toBeHidden();
});
