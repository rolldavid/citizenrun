/// <reference lib="dom" />
import {
  DeclarationViewPageSchema,
  NUDGE_IDS,
  OfficeDetailSchema,
  RecordAppEventsBodySchema,
} from '@citizenrun/shared';
import type { NudgeId } from '@citizenrun/shared';
import { expect } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';

import { SELECTORS } from '../../selectors.ts';
import { apiHeaders, operationPath, pathOf } from './api.ts';
import { common } from './catalog.ts';

// What the journeys that expect a prompt to get the app share: the state each one starts from, made
// through the API, the prompts on the page, and what the app sends when one is seen or used.

const { office, run, shell } = SELECTORS;

/** The most declarations E-RUN-02 lists in a page. */
const DECLARATIONS_PAGE = '50';

/**
 * The headers a cookie-authenticated web write needs: the page's Origin, and the X-OS-Client value
 * the web build sends, read from the app's configuration as the build reads it.
 */
export function webWriteHeaders(page: Page): Promise<Record<string, string>> {
  return apiHeaders(page);
}

/** Leaves the page's account not following the office, whether or not it was (E-OFF-01, E-OFF-05). */
export async function unfollowOffice(page: Page, slug: string): Promise<void> {
  const headers = await webWriteHeaders(page);
  const read = await page.request.get(pathOf('getOffice', slug), { headers });
  expect(read.status(), 'E-OFF-01 answers the office').toBe(200);
  const { id } = OfficeDetailSchema.parse(await read.json());
  const answer = await page.request.delete(pathOf('unfollowOffice', id), { headers });
  expect([200, 404], 'E-OFF-05 leaves the office not followed').toContain(answer.status());
}

/** Withdraws the page's account's open declaration for the office, when it has one (E-RUN-02, E-RUN-05). */
export async function withdrawRun(page: Page, slug: string): Promise<void> {
  const headers = await webWriteHeaders(page);
  const read = await page.request.get(operationPath('listMyDeclarations'), {
    headers,
    params: { status: 'open', limit: DECLARATIONS_PAGE },
  });
  expect(read.status(), 'E-RUN-02 lists the open declarations').toBe(200);
  const { items } = DeclarationViewPageSchema.parse(await read.json());
  for (const declaration of items.filter((item) => item.office.slug === slug)) {
    const answer = await page.request.delete(pathOf('withdrawDeclaration', declaration.id), {
      headers,
    });
    expect(answer.ok(), 'E-RUN-05 withdraws the declaration').toBe(true);
  }
}

/**
 * Withdraws the declaration through the API while the office page is on screen, then has the page
 * read its office again, as it does when a person comes back to the tab, until it offers Run. The
 * page is not loaded again, so the visit goes on.
 */
export async function withdrawInPlace(page: Page, slug: string): Promise<void> {
  await withdrawRun(page, slug);
  await page.evaluate(() => {
    window.dispatchEvent(new Event('visibilitychange'));
  });
  await expect(page.getByTestId(office.runButton)).toHaveAccessibleName(common.ui.actions.runLong);
}

const RUN_PATH = new RegExp(`^${operationPath('runForOffice').replace(/\{[^}]+\}/, '[^/]+')}$`);

/**
 * Presses the yes of the question, or of the choice of a run to drop. In the first moments it stands
 * it takes no press, so a double click on Run counts once: the press is made again until it counts.
 */
export async function sayYes(page: Page): Promise<void> {
  const waiting = page
    .getByTestId(run.questionPart.id('yes'))
    .and(page.locator(':not([aria-disabled="true"])'));
  await expect(page.getByTestId(run.questionPart.id('yes'))).toBeVisible();
  await expect(async () => {
    if ((await waiting.count()) > 0) {
      await waiting.click({ timeout: 1_000 });
    }
    await expect(waiting).toHaveCount(0, { timeout: 500 });
  }).toPass();
}

/**
 * Presses Run on the office page and says yes to the question it asks. A person already running is
 * asked nothing: the press opens the plan.
 */
export async function pressRunAndSayYes(page: Page, running = false): Promise<void> {
  await page.getByTestId(office.runButton).click();
  if (!running) {
    await sayYes(page);
  }
}

/**
 * Presses Run on the office page and says yes, checks that E-RUN-01 answered, and waits for the plan,
 * which opens as the celebration goes.
 */
export async function pressRun(page: Page): Promise<void> {
  await expect(page.getByTestId(office.runButton)).toBeEnabled();
  const [answer] = await Promise.all([
    page.waitForResponse(
      (response) =>
        response.request().method() === 'POST' && RUN_PATH.test(new URL(response.url()).pathname),
    ),
    pressRunAndSayYes(page),
  ]);
  expect([200, 201], 'E-RUN-01 answers the plan').toContain(answer.status());
  await expect(page.getByTestId(run.celebration)).toBeVisible();
  await expect(page.getByTestId(run.sheet)).toBeVisible();
  await expect(page.getByTestId(run.celebration)).toHaveCount(0);
  // The plan is drawn, not only its frame: the row under the nudge's place stands.
  await expect(page.getByTestId(run.alertsEmail)).toBeVisible();
}

/** Leaves the plan for the office page by the plan's own control: close on a phone, else back. */
export async function leavePlan(page: Page): Promise<void> {
  const plan = page.getByTestId(run.sheet);
  const close = plan.getByTestId(run.close);
  await ((await close.count()) > 0 ? close : plan.getByTestId(shell.appBarBack)).click();
  await expect(plan).toHaveCount(0);
  await expect(page.getByTestId(office.runButton)).toBeVisible();
}

/** The C-Nudge, or the get-app card, with this id. */
export function nudge(page: Page, id: NudgeId): Locator {
  return page.getByTestId(`nudge.${id}`);
}

const ANY_NUDGE = NUDGE_IDS.map((id) => `[data-testid="nudge.${id}"]`).join(',');

/** Every nudge element on the page. Its buttons and its popover carry longer ids and are no nudge. */
export function anyNudge(page: Page): Locator {
  return page.locator(ANY_NUDGE);
}

export type Box = { x: number; y: number; width: number; height: number };

/** The element's box; fails when it has none. */
export async function boxOf(locator: Locator): Promise<Box> {
  const box = await locator.boundingBox();
  if (box === null) {
    throw new Error('The element has no box');
  }
  return box;
}

/** Whether two boxes share any area; boxes that only touch do not. */
export function boxesIntersect(a: Box, b: Box): boolean {
  return a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
}

/** Whether `first` stands before `second` in the document. */
export async function precedes(first: Locator, second: Locator): Promise<boolean> {
  const other = await second.elementHandle();
  return first.evaluate(
    (a, b) => (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0,
    other,
  );
}

/** Whether the element, or something inside it, is what stands at its own centre point. */
export async function isUncovered(locator: Locator): Promise<boolean> {
  await locator.scrollIntoViewIfNeeded();
  return locator.evaluate((element) => {
    const box = element.getBoundingClientRect();
    const top = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
    return top !== null && element.contains(top);
  });
}

/** One nudge event the app posted, as its body held it. */
export type SentEvent = Record<string, unknown>;
/** What the page sent to E-ME-17: the events in order, and the status of each answer. */
export type AppEventLog = { events: SentEvent[]; statuses: number[] };

/** Records, from here on, every call of the page to E-ME-17. */
export function watchAppEvents(page: Page): AppEventLog {
  const log: AppEventLog = { events: [], statuses: [] };
  const path = operationPath('recordAppEvents');
  const isEvents = (url: string): boolean => new URL(url).pathname === path;
  page.on('request', (request) => {
    if (request.method() !== 'POST' || !isEvents(request.url())) {
      return;
    }
    const body: unknown = request.postDataJSON();
    RecordAppEventsBodySchema.parse(body);
    // The raw objects, so a key the schema would drop is still seen.
    log.events.push(...(body as { events: SentEvent[] }).events);
  });
  page.on('response', (response) => {
    if (response.request().method() === 'POST' && isEvents(response.url())) {
      log.statuses.push(response.status());
    }
  });
  return log;
}

/** One click a page of a visitor with no session reported through E-WEB-34. */
export type Beacon = { path: string; body: string };
/** The beacons of a page, and the status of each answer. */
export type BeaconLog = { beacons: Beacon[]; statuses: number[] };

/**
 * Records every beacon of the page. The browser hides a beacon's body from the network events, so
 * the body is read where the page hands it over; the beacon itself is sent as it was. Call it
 * before the page's first navigation.
 */
export async function watchBeacons(page: Page): Promise<BeaconLog> {
  const log: BeaconLog = { beacons: [], statuses: [] };
  await page.exposeFunction('__e2eBeacon', (path: string, body: string) => {
    log.beacons.push({ path, body });
  });
  await page.addInitScript(() => {
    const send = navigator.sendBeacon.bind(navigator);
    navigator.sendBeacon = (url, data) => {
      const report: unknown = Reflect.get(window, '__e2eBeacon');
      if (typeof report === 'function' && data instanceof Blob) {
        void data.text().then((body) => {
          Reflect.apply(report, window, [new URL(String(url), location.href).pathname, body]);
        });
      }
      return send(url, data);
    };
  });
  page.on('response', (response) => {
    if (new URL(response.url()).pathname.startsWith('/r/')) {
      log.statuses.push(response.status());
    }
  });
  return log;
}
