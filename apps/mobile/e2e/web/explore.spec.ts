/// <reference lib="dom" />
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { OfficeListPageSchema, SearchResultSchema } from '@citizenrun/shared';
import type { OfficeSummary } from '@citizenrun/shared';
import { expect, test } from '@playwright/test';
import type { Locator, Page, Response } from '@playwright/test';
import { z } from 'zod';

import { dataLayerIds } from '../../src/features/explore/map/layer-order.ts';
import { SELECTORS } from '../selectors.ts';
import { expectNoA11yViolations } from './helpers/a11y.ts';
import { apiHeaders, operationPath, pathOf } from './helpers/api.ts';
import { cards } from './helpers/catalog.ts';
import { freezeClock } from './helpers/clock.ts';
import {
  afterMapIdle,
  expectMapChanged,
  expectMapSame,
  mapCentre,
  mapLocator,
  mapPixels,
  mapSheetAtRest,
  waitForFramesPast,
  waitForMapAtPlace,
  waitForMapReady,
} from './helpers/map.ts';
import { signedInState } from './helpers/session.ts';
import type { SeedUser } from './helpers/session.ts';
import { shot } from './helpers/shot.ts';

// TEST-e2e-explore: the grid of offices, posts and candidates, a post and a candidate opened from it,
// the filters, a question in plain language, a person found by name, the map with its shared layers,
// a district's offices by click, hover, keyboard, mouse and touch, and the `/` key, as seed user 01
// in all four projects. The map draws over the fixture base map.

const { explore, office, person, post } = SELECTORS;

const JOURNEY_TIMEOUT_MS = 180_000;
/** The seed user every step is signed in as, and the one client address it sends (TC-26). */
const SEED_USER: SeedUser = {
  handle: 'seed_user_01',
  email: 'seed_user_01@example.test',
  address: '198.51.100.101',
};
/** The one client address the visitor's journey sends. */
const VISITOR_ADDRESS = '198.51.100.104';
/** A ZIP code whose districts have shapes in the seed. */
const SEEDED_ZIP = '27503';
const MOBILE_DIR = resolve(import.meta.dirname, '../..');
/** The seeded stack's facts (TC-33), written at each start of the stack. */
const SEED_FACTS_FILE = resolve(MOBILE_DIR, 'e2e/.stack/seed-facts.json');

/** What a chosen place of the map is asked for with. */
const PLACE_PATH = /^\/v1\/map\/places\/[^/]+$/;

/** The question of the search fixtures' first row, and the office types that row expects. */
const ELECTRIC_RATES = 'Who sets my electric rates?';
const ELECTRIC_RATES_TYPES = ['utility-commission', 'public-power-board', 'coop-board'] as const;
/** The minimum pay chosen in the filters: $40,000 a year, sent in cents. */
const MIN_PAY_CENTS = 4_000_000;
/** How far the drag moves the pointer, and in how many moves. */
const DRAG_PX = 120;
const DRAG_STEPS = 6;
const WHEEL_DELTA_Y = -400;
/** The most presses a step makes to reach the map by Tab, or to clear the selection by Escape. */
const MAX_TABS = 40;
const MAX_ESCAPES = 5;
/**
 * How long the map's move by one of its own keys takes, and how many presses bring the view of the
 * seeded ZIP code to the zoom of the pins and over the border of its state.
 */
const MAP_KEY_MS = 400;
const PINS_KEYS = 4;
const BORDER_KEYS = 10;
/** One beat of the pins' rings (`motion.duration.mapPulse`), and how many moves are made between beats. */
const PULSE_MS = 1400;
const MOVES_WHILE_FADING = 4;
/** How long the map flies to a place it was asked for (`motion.duration.cameraFly`). */
const FLIGHT_MS = 1200;

/**
 * The seeded stack's facts this journey reads. `claimedPerson` is null only when the sample holds no
 * candidacy; a missing key still fails.
 */
const SeedFactsSchema = z.object({
  officeWithDeadline: z.string().min(1),
  claimedPerson: z.string().min(1).nullable(),
});
/** The Explore grid's page, read so that an item of any kind is seen, not dropped. */
const ExploreKindsSchema = z.object({
  items: z.array(
    z
      .object({
        kind: z.string(),
        candidacy: z
          .object({ id: z.string(), person: z.object({ slug: z.string() }).loose() })
          .loose()
          .optional(),
      })
      .loose(),
  ),
});
/** The one field of a person's page this journey reads: the name a search finds them by. */
const PersonNameSchema = z.object({ name: z.string().min(1) }).loose();

/** Why a step that needs a candidacy on the seeded stack is left out, for the owner-check list. */
const NO_CANDIDACY =
  'the sample holds no candidacy (OI-local-fetches): seed step 080-candidates wrote no claim';

/** The issue chips of the row: every chip but the row's measuring copies, "More" and its popover. */
const ISSUE_CHIPS = [
  `[data-testid^="${explore.issueChip.base}-"]`,
  `:not([data-testid^="${explore.issueChip.base}-measure-"])`,
  `:not([data-testid="${explore.issueChip.base}-more"])`,
  `:not([data-testid="${explore.issueChip.base}-popover"])`,
].join('');

function seedFacts(): z.infer<typeof SeedFactsSchema> {
  return SeedFactsSchema.parse(JSON.parse(readFileSync(SEED_FACTS_FILE, 'utf8')));
}

/** Records a step left out because the sample holds no candidacy; the rest of the journey runs. */
function noCandidacy(): void {
  test.info().annotations.push({ type: 'owner-check', description: NO_CANDIDACY });
}

/** Whether a response answers a GET of the API path given, with every query parameter named. */
function answersGet(path: string, params: Readonly<Record<string, string | null>> = {}) {
  return (response: Response): boolean => {
    if (response.request().method() !== 'GET') {
      return false;
    }
    const url = new URL(response.url());
    if (url.pathname !== path) {
      return false;
    }
    return Object.entries(params).every(([name, value]) =>
      value === null ? url.searchParams.has(name) : url.searchParams.get(name) === value,
    );
  };
}

test.use({
  extraHTTPHeaders: { 'x-real-ip': SEED_USER.address },
  storageState: async ({ browser, baseURL }, use) => {
    await use(await signedInState(browser, baseURL, SEED_USER));
  },
});

/** The `href` of every link inside the element with the testID given. */
function hrefsIn(page: Page, testId: string): Promise<string[]> {
  return page
    .getByTestId(testId)
    .locator('a[href]')
    .evaluateAll((links) => links.map((link) => link.getAttribute('href') ?? ''));
}

/** Whether the focused element is inside the element with the testID given. */
function focusIsIn(page: Page, testId: string): Promise<boolean> {
  return page.evaluate(
    (id) => document.activeElement?.closest(`[data-testid="${id}"]`) !== null,
    testId,
  );
}

/**
 * The Tab stop that holds focus: the map's own surface, a part of the base map's credit (its links,
 * or the button that opens a compact credit, both drawn inside the map's element), the level switch,
 * or anything else.
 */
function focusedStop(page: Page): Promise<'map' | 'credit' | 'level' | 'other'> {
  return page.evaluate(
    ({ map, level }) => {
      const active = document.activeElement;
      if (active === null) return 'other';
      if (active.closest(`[data-testid="${level}"]`) !== null) return 'level';
      if (active.closest(`[data-testid="${map}"]`) === null) return 'other';
      return active.closest('a[href], summary') === null ? 'map' : 'credit';
    },
    { map: explore.map, level: explore.level.base },
  );
}

/** Presses the key once, then again while focus is on the credit; returns the stops passed. */
async function tabPastCredits(page: Page, key: 'Tab' | 'Shift+Tab'): Promise<number> {
  await page.keyboard.press(key);
  let passed = 0;
  while (passed < MAX_TABS && (await focusedStop(page)) === 'credit') {
    passed += 1;
    await page.keyboard.press(key);
  }
  return passed;
}

/** How far one turn of the wheel moves the grid, how often it turns, and the most turns it takes. */
const GRID_TURN_PX = 900;
const GRID_TURN_EVERY_MS = 150;
const GRID_TURNS = 30;

/**
 * Turns the mouse wheel over the grid until the cell is in the page: the grid draws only the cells
 * near the screen, and a cell far down the first page is drawn once the grid comes near it. Fails
 * when the cell is still not drawn after the last turn.
 */
async function scrollGridUntilAttached(page: Page, cell: Locator): Promise<void> {
  await page.getByTestId(explore.gridList).hover();
  const state = { turned: 0 };
  await expect
    .poll(
      async () => {
        if ((await cell.count()) > 0) {
          return 'drawn';
        }
        if (state.turned >= GRID_TURNS) {
          return 'out of turns';
        }
        await page.mouse.wheel(0, GRID_TURN_PX);
        state.turned += 1;
        return 'turning';
      },
      {
        message: 'the grid draws the cell',
        intervals: [GRID_TURN_EVERY_MS],
        timeout: (GRID_TURNS + 1) * GRID_TURN_EVERY_MS * 4 + 10_000,
      },
    )
    .toBe('drawn');
}

/** Leaves no element focused, so a single-key shortcut reaches the page. */
async function blurFocus(page: Page): Promise<void> {
  await page.evaluate(() => {
    (document.activeElement as HTMLElement | null)?.blur();
  });
}

test('Explore finds offices by grid, filters, search and map', async ({ page }, testInfo) => {
  test.setTimeout(JOURNEY_TIMEOUT_MS);
  const desktop = testInfo.project.name.startsWith('desktop');
  const pageErrors: string[] = [];
  page.on('pageerror', (error) => {
    pageErrors.push(error.message);
  });
  await freezeClock(page);
  /** The rows read for the selected place's sheet, every level's, and that place's id. */
  const sheetRows: OfficeSummary[] = [];
  let selectedDistrict: string | null = null;

  await test.step('opens the grid of offices', async () => {
    const listExplore = operationPath('listExplore');
    // The grid's first page: the one asked for without a cursor.
    const firstPage = page.waitForResponse((response) => {
      const url = new URL(response.url());
      return (
        url.pathname === listExplore &&
        response.request().method() === 'GET' &&
        !url.searchParams.has('cursor')
      );
    });
    await page.goto('/explore');
    const answer = await firstPage;
    expect(answer.ok(), 'GET /v1/explore answers').toBe(true);
    const { items } = ExploreKindsSchema.parse(await answer.json());
    expect(items.length, 'the grid has items').toBeGreaterThan(0);
    // The grid mixes posts and candidates in among the offices (L-explore-mix).
    expect(
      items
        .filter(
          (item) => item.kind !== 'office' && item.kind !== 'post' && item.kind !== 'candidate',
        )
        .map((item) => item.kind),
      'the grid holds offices, posts and candidates only',
    ).toEqual([]);
    expect(
      items.some((item) => item.kind === 'office'),
      'the grid holds offices',
    ).toBe(true);
    await expect(page.getByTestId(explore.gridList).locator('a[href]').first()).toBeVisible();
    const hrefs = await hrefsIn(page, explore.gridList);
    expect(hrefs.length).toBeGreaterThan(0);
    expect(
      hrefs.filter(
        (href) =>
          !href.startsWith('/office/') && !href.startsWith('/p/') && !href.startsWith('/c/'),
      ),
      'every cell opens an office, a post or a candidate',
    ).toEqual([]);
    await expectNoA11yViolations(page);
    await shot(page, 'explore-grid');

    // A post cell opens the post: a page on a phone, a dialog over Explore on a wide window.
    const cell = page.getByTestId(explore.gridList).locator('a[href^="/p/"]').first();
    await expect(cell).toBeVisible();
    // The press scrolls the cell into view first; the grid is measured where it is pressed.
    await cell.scrollIntoViewIfNeeded();
    const before = await cell.boundingBox();
    await cell.click();
    await expect(page).toHaveURL(/\/p\/[^/]+$/);
    const opened = desktop ? page.getByTestId(post.dialog) : page;
    await expect(opened.getByTestId(post.actions)).toBeVisible();
    await expectNoA11yViolations(page);
    await page.goBack();
    await expect(page).toHaveURL(/\/explore$/);
    await expect(cell).toBeVisible();
    // The page lays the screen out again once it is shown; the grid then stands where it was.
    await expect
      .poll(() => cell.boundingBox(), { message: 'the grid is where it was' })
      .toEqual(before);
    await expectNoA11yViolations(page);

    // Candidates who filed stand among the offices; the count comes from the API.
    if (seedFacts().claimedPerson === null) {
      noCandidacy();
      return;
    }
    const candidates = items.filter((item) => item.kind === 'candidate');
    expect(
      candidates.length,
      "the seeded first Explore page holds no candidate item: the sample bundle has no filing with an upcoming election in this viewer's phases",
    ).toBeGreaterThan(0);
    const { candidacy } = candidates[0] ?? {};
    if (candidacy === undefined) {
      throw new Error('The candidate item carries no candidacy');
    }
    const candidateCell = page.getByTestId(explore.grid.id(`candidate-${candidacy.id}`));
    await scrollGridUntilAttached(page, candidateCell);
    await candidateCell.scrollIntoViewIfNeeded();
    await expect(candidateCell).toBeVisible();
    // The cell is named by the filing's alt text.
    await expect(candidateCell).toHaveAccessibleName(/ filed for /);
    await expectNoA11yViolations(page);
    await candidateCell.click();
    await expect(page).toHaveURL(new RegExp(`/c/${candidacy.person.slug}$`));
    await expect(page.getByTestId(person.screen)).toBeVisible();
    await expectNoA11yViolations(page);
    await page.goBack();
    await expect(page).toHaveURL(/\/explore$/);
    await expect(page.getByTestId(explore.gridList)).toBeVisible();
  });

  await test.step('filters by issue, ease and minimum pay', async () => {
    // The first chip is "My issues"; the second is the first of the person's issues.
    const byIssue = page.waitForResponse(answersGet(operationPath('listExplore'), { issue: null }));
    await page.locator(ISSUE_CHIPS).filter({ visible: true }).nth(1).click();
    expect((await byIssue).ok(), 'GET /v1/explore with an issue answers').toBe(true);

    const filtered = page.waitForResponse(
      answersGet(operationPath('listOffices'), { sort: 'ease', minPay: String(MIN_PAY_CENTS) }),
    );
    await page.getByTestId(explore.sortOpen).click();
    await page.getByTestId(explore.sort.id('ease')).click();
    await expect(page.getByTestId(explore.sort.id('ease'))).toBeHidden();
    await expect(page.getByTestId(explore.sortOpen)).toHaveAccessibleName('Sort: Easiest to win');
    await page.getByTestId(explore.filterOpen).click();
    await page.getByTestId(explore.filterMinPayOption.id('40000')).click();
    if (!desktop) {
      // The desktop popover applies each choice at once; a phone's sheet applies at its button.
      await page.getByTestId(explore.filter.id('apply')).click();
    }
    const answer = await filtered;
    expect(answer.ok(), 'GET /v1/offices with the filters answers').toBe(true);
    const { items } = OfficeListPageSchema.parse(await answer.json());
    for (const item of items) {
      expect(item.payAnnualCents, item.slug).not.toBeNull();
      expect(item.payAnnualCents ?? 0, item.slug).toBeGreaterThanOrEqual(MIN_PAY_CENTS);
    }
    const unknownPay = cards.deal.payUnknown.replace(/\.$/, '');
    await expect(
      page.getByTestId(explore.gridList).getByRole('link', { name: unknownPay }),
      'no card in the result says its pay is not known',
    ).toHaveCount(0);
    if (desktop) {
      // The popover is no higher than the screen: its sections scroll and its foot stays in view.
      await expect(page.getByTestId(explore.searchField)).toBeInViewport({ ratio: 1 });
      await expect(page.getByTestId(explore.filter.id('clear'))).toBeInViewport({ ratio: 1 });
      await expect(page.getByTestId(explore.filter.id('apply'))).toBeInViewport({ ratio: 1 });
    }
    await expectNoA11yViolations(page);
    await shot(page, 'explore-filters');

    if (!desktop) {
      await page.getByTestId(explore.filterOpen).click();
    }
    await page.getByTestId(explore.filter.id('clear')).click();
    // Escape closes the filters and gives the focus back to their button.
    await page.keyboard.press('Escape');
    await expect(page.getByTestId(explore.filter.id('clear'))).toBeHidden();
    await expect(page.getByTestId(explore.filterOpen)).toBeFocused();
    await page.getByTestId(explore.sortOpen).click();
    await page.getByTestId(explore.sort.id('opportunity')).click();
    await expectNoA11yViolations(page);
  });

  await test.step('answers a plain-language question', async () => {
    const searched = page.waitForResponse(
      answersGet(operationPath('search'), { q: ELECTRIC_RATES }),
    );
    await page.getByTestId(explore.searchField).fill(ELECTRIC_RATES);
    const answer = await searched;
    expect(answer.ok(), 'GET /v1/search answers').toBe(true);
    const first = SearchResultSchema.parse(await answer.json()).items[0];
    if (first === undefined) {
      throw new Error('The search found nothing');
    }
    if (first.kind !== 'office') {
      throw new Error('The first search item is not an office');
    }
    const officeTypes: readonly string[] = ELECTRIC_RATES_TYPES;
    expect(officeTypes, 'the first office is of a type the question expects').toContain(
      first.office.officeTypeId,
    );
    await expect(page.getByTestId(explore.searchResult).first()).toContainText(first.office.title);
    // The typed words never reach the app's address.
    const url = page.url().toLowerCase();
    const words = ELECTRIC_RATES.toLowerCase().match(/[a-z]+/g) ?? [];
    expect(
      words.filter((word) => url.includes(word)),
      'the URL holds no typed word',
    ).toEqual([]);
    await expectNoA11yViolations(page);
    await shot(page, 'explore-search');
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');
  });

  await test.step('finds a candidate by name among the people', async () => {
    const { claimedPerson } = seedFacts();
    if (claimedPerson === null) {
      noCandidacy();
      return;
    }
    // The name comes from the API, never from the sample: a rebuilt sample keeps the step whole.
    const { 'X-OS-Client': client } = await apiHeaders(page);
    const read = await page.request.get(pathOf('getPerson', claimedPerson), {
      headers: { 'X-OS-Client': client ?? '' },
    });
    expect(read.status(), 'GET the claimed person answers').toBe(200);
    const { name } = PersonNameSchema.parse(await read.json());

    const field = page.getByTestId(explore.searchField);
    await field.fill('');
    await field.fill(name);
    // Search runs a moment after the last keystroke.
    const row = page.getByTestId(explore.searchPerson).filter({ hasText: name }).first();
    await expect(row).toBeVisible({ timeout: 5000 });
    await expectNoA11yViolations(page);
    await shot(page, 'explore-search-people');

    await row.click();
    await expect(page).toHaveURL(new RegExp(`/c/${claimedPerson}$`));
    await expect(page.getByTestId(person.screen)).toBeVisible();
    await expectNoA11yViolations(page);
    await page.goBack();
    await expect(page).toHaveURL(/\/explore$/);
    // Escape clears the field, then closes search, as after the question.
    await page.getByTestId(explore.searchField).focus();
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');
  });

  await test.step('the web map loads the shared layers', async () => {
    if (!desktop) {
      await page.getByTestId(explore.mode.id('map')).click();
    }
    await waitForMapReady(page);
    expect(pageErrors, 'no page error before the map is ready').toEqual([]);
    const map = mapLocator(page);
    await expect(map).toHaveAttribute('data-map-style-errors', '0');
    await expect(map).toHaveAttribute('data-map-layers', dataLayerIds(true).join(','));
    await expectNoA11yViolations(page);
    await shot(page, 'explore-map');
  });

  await test.step('selecting a district opens its offices', async () => {
    // The map opens on All.
    await expect(page.getByTestId(explore.level.id('all'))).toHaveAttribute('aria-checked', 'true');
    await afterMapIdle(page, () => page.getByTestId(explore.level.id('county')).click());
    await waitForMapReady(page);
    // The sheet reads a page of the place's offices for each level that has any.
    const pages: Promise<void>[] = [];
    const isPage = answersGet(operationPath('listOffices'), { place: null });
    const readPage = (response: Response): void => {
      if (isPage(response) && response.ok()) {
        pages.push(
          response.json().then((body: unknown) => {
            sheetRows.push(...OfficeListPageSchema.parse(body).items);
          }),
        );
      }
    };
    page.on('response', readPage);
    const offices = page.waitForResponse(isPage);
    const centre = await mapCentre(page);
    await page.mouse.click(centre.x, centre.y);
    const answer = await offices;
    expect(answer.ok(), 'GET /v1/offices of the place answers').toBe(true);
    selectedDistrict = new URL(answer.url()).searchParams.get('place');
    const sheet = page.getByTestId(explore.mapSheet);
    await expect(sheet).toBeVisible();
    await expect(sheet.locator('a[href^="/office/"]').first()).toBeVisible();
    // The county level is chosen: the county lists its own offices and no other level's.
    await Promise.all(pages);
    expect(
      sheetRows.filter((row) => row.level !== 'county').map((row) => row.slug),
      'the sheet holds the chosen level alone',
    ).toEqual([]);
    // All keeps the county open and lists every office of it by level.
    await page.getByTestId(explore.level.id('all')).click();
    await expect(sheet).toBeVisible();
    await expect
      .poll(async () => {
        await Promise.all(pages);
        return new Set(sheetRows.map((row) => row.level)).size;
      })
      .toBeGreaterThan(1);
    await expect
      .poll(
        async () => {
          await Promise.all(pages);
          const read = new Set(sheetRows.map((row) => `/office/${row.slug}`));
          const shown = (await hrefsIn(page, explore.mapSheet)).filter((href) =>
            href.startsWith('/office/'),
          );
          return shown.length > 0 && shown.every((href) => read.has(href));
        },
        { message: 'every office of the sheet came from the place reads' },
      )
      .toBe(true);
    // Later steps leave places while their pages are on the way, and a page left has no body to read.
    page.off('response', readPage);
    if (!desktop) {
      await mapSheetAtRest(page);
    }
    await expectNoA11yViolations(page);
    await shot(page, 'explore-map-selected');
  });

  if (desktop) {
    await test.step('hovering a row highlights its district', async () => {
      const sheet = page.getByTestId(explore.mapSheet);
      // MAP-hover draws the hover casing under the selection's, so the highlight of a row of the
      // selected district draws nothing new. A row of another county shows it; with none in the
      // list, a row of the selection itself draws nothing new. Either may come first, so the row is
      // found by its district, never taken as the first.
      // Each level shows its first rows alone, so only the rows on the screen are looked at.
      const shown = await hrefsIn(page, explore.mapSheet);
      const drawn = sheetRows.filter((row) => shown.includes(`/office/${row.slug}`));
      const other = drawn.find(
        (row) => row.district.level === 'county' && row.district.id !== selectedDistrict,
      );
      const before = await mapPixels(page);
      if (other === undefined) {
        const own = drawn.find((row) => row.district.id === selectedDistrict);
        expect(own, 'a row is of the selected district').toBeDefined();
        await sheet
          .locator(`a[href="/office/${own?.slug ?? ''}"]`)
          .first()
          .hover();
        await expectMapSame(page, before);
      } else {
        await sheet.locator(`a[href="/office/${other.slug}"]`).first().hover();
        await expectMapChanged(page, before);
      }
      await page.getByTestId(explore.searchField).hover();
      await expectMapSame(page, before);
      // Back to the county level, with the same county still open.
      await afterMapIdle(page, () => page.getByTestId(explore.level.id('county')).click());
      await expect(sheet).toBeVisible();
      await expectNoA11yViolations(page);
    });

    await test.step('the map works by keyboard', async () => {
      const sheet = page.getByTestId(explore.mapSheet);
      for (let i = 0; i < MAX_ESCAPES && (await sheet.count()) > 0; i += 1) {
        await page.keyboard.press('Escape');
      }
      await expect(sheet).toHaveCount(0);
      for (let i = 0; i < MAX_TABS && !(await focusIsIn(page, explore.map)); i += 1) {
        await page.keyboard.press('Tab');
      }
      expect(await focusIsIn(page, explore.map), 'Tab reaches the map').toBe(true);
      expect(await focusedStop(page), 'the map itself takes focus').toBe('map');
      // The map is one stop: the next Tab leaves it, and the only stops on the way to the level
      // switch are the base map's credit, which the map library draws inside its element.
      const credits = await tabPastCredits(page, 'Tab');
      expect(await focusedStop(page), 'the stop after the map is the level switch').toBe('level');
      expect(await tabPastCredits(page, 'Shift+Tab'), 'the same credit stops going back').toBe(
        credits,
      );
      expect(await focusedStop(page), 'Shift+Tab comes back to the map').toBe('map');
      // Enter presses the centre of the map and the sheet lists that district's offices.
      await page.keyboard.press('Enter');
      await expect(sheet).toBeVisible();
      await expect(sheet.locator('a[href^="/office/"]').first()).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(sheet).toHaveCount(0);
      await expect(page.getByTestId(explore.gridList)).toBeVisible();
      for (const key of ['ArrowRight', '=', '-']) {
        const before = await mapPixels(page);
        await page.keyboard.press(key);
        await expectMapChanged(page, before);
      }
      await expectNoA11yViolations(page);
    });
  }

  await test.step('the map works by mouse and by touch', async () => {
    if (desktop) {
      const centre = await mapCentre(page);
      const beforeDrag = await mapPixels(page);
      await page.mouse.move(centre.x, centre.y);
      await page.mouse.down();
      await page.mouse.move(centre.x - DRAG_PX, centre.y, { steps: DRAG_STEPS });
      await page.mouse.up();
      await expectMapChanged(page, beforeDrag);
      const beforeWheel = await mapPixels(page);
      await page.mouse.move(centre.x, centre.y);
      await page.mouse.wheel(0, WHEEL_DELTA_Y);
      await expectMapChanged(page, beforeWheel);
    } else {
      await page.goto('/explore?view=map');
      await waitForMapReady(page);
      await afterMapIdle(page, () => page.getByTestId(explore.level.id('county')).click());
      await waitForMapReady(page);
      const centre = await mapCentre(page);
      await page.touchscreen.tap(centre.x, centre.y);
      await expect(page.getByTestId(explore.mapSheet)).toBeVisible();
      await mapSheetAtRest(page);
    }
    await expectNoA11yViolations(page);
  });

  if (desktop) {
    await test.step('the slash key finds search', async () => {
      const { officeWithDeadline } = seedFacts();
      await page.goto(`/office/${officeWithDeadline}`);
      await expect(page.getByTestId(office.dealLine)).toBeVisible();
      const searchFocused = (): Promise<boolean> => focusIsIn(page, explore.searchField);
      await blurFocus(page);
      await page.keyboard.press('/');
      await expect(page).toHaveURL(/\/explore$/);
      await expect.poll(searchFocused, { message: 'Explore focuses its search field' }).toBe(true);
      // Escape on the empty field closes search; the second `/` stays on Explore.
      await page.keyboard.press('Escape');
      await blurFocus(page);
      await page.keyboard.press('/');
      await expect(page).toHaveURL(/\/explore$/);
      await expect.poll(searchFocused, { message: 'the same field takes focus again' }).toBe(true);
      await expectNoA11yViolations(page);
    });
  }
});

type InFlight = { pressed: boolean; saidEmpty: string[] };

/**
 * Has the page press plus itself, `waitMs` after the flight to `zip` has begun: the button where
 * there is one, and the key on a phone, which has none. A press sent from here often comes only once
 * the map has arrived. It also notes each time that the map says on the way that a view is empty.
 */
async function pressPlusInFlight(page: Page, zip: string, waitMs: number): Promise<void> {
  const ids = {
    map: explore.map,
    sentence: explore.resultsSentence,
    empty: explore.mapEmpty,
    plus: explore.mapZoomIn,
  };
  await page.evaluate(
    ([testIds, place, wait]) => {
      const find = (testId: string): HTMLElement | null =>
        document.querySelector<HTMLElement>(`[data-testid="${testId}"]`);
      const asked = (): boolean => find(testIds.sentence)?.textContent.includes(place) === true;
      const seen = { pressed: false, saidEmpty: [] as string[] };
      Reflect.set(window, 'inFlight', seen);
      new MutationObserver(() => {
        const words = asked() ? find(testIds.empty)?.textContent : undefined;
        if (words !== undefined) seen.saidEmpty.push(words);
      }).observe(document.body, { childList: true, subtree: true });

      let from: number | null = null;
      const frame = (): void => {
        const canvas = find(testIds.map)?.querySelector('canvas') ?? null;
        const plus = find(testIds.plus);
        const isUp =
          find(testIds.map)?.dataset['mapState'] === 'ready' &&
          plus?.getAttribute('aria-disabled') !== 'true';
        if (from === null && isUp && asked()) from = performance.now();
        if (from === null || canvas === null || performance.now() - from < wait) {
          requestAnimationFrame(frame);
          return;
        }
        if (plus === null) {
          const key = { key: '=', code: 'Equal', keyCode: 187, bubbles: true };
          canvas.dispatchEvent(new KeyboardEvent('keydown', key));
        } else {
          plus.click();
        }
        seen.pressed = true;
      };
      requestAnimationFrame(frame);
    },
    [ids, zip, waitMs] as const,
  );
}

function inFlight(page: Page): Promise<InFlight> {
  return page.evaluate(() => Reflect.get(window, 'inFlight') as InFlight);
}

test.describe('with no account', () => {
  test.use({
    extraHTTPHeaders: { 'x-real-ip': VISITOR_ADDRESS },
    storageState: { cookies: [], origins: [] },
  });

  test('Explore works for a visitor: order, filters, issue, search and the whole map', async ({
    page,
  }, testInfo) => {
    test.setTimeout(JOURNEY_TIMEOUT_MS);
    const desktop = testInfo.project.name.startsWith('desktop');
    await freezeClock(page);
    await page.goto('/explore');
    const cells = page.getByTestId(explore.gridList).locator('a[href]');
    await expect(cells.first()).toBeVisible();
    await expect(page.getByTestId(explore.resultsSentence)).toHaveText(
      'Offices across the country',
    );

    await test.step('each order the menu offers, one page of offices each', async () => {
      const furtherPages: string[] = [];
      page.on('request', (request) => {
        const url = new URL(request.url());
        if (url.pathname === operationPath('listOffices') && url.searchParams.has('cursor')) {
          furtherPages.push(url.search);
        }
      });
      for (const sort of ['ease', 'pay', 'deadline'] as const) {
        const sorted = page.waitForResponse(answersGet(operationPath('listOffices'), { sort }));
        await page.getByTestId(explore.sortOpen).click();
        await expect(page.getByTestId(explore.sort.id('impact'))).toHaveCount(0);
        await page.getByTestId(explore.sort.id(sort)).click();
        expect((await sorted).ok(), `GET /v1/offices sorted by ${sort} answers`).toBe(true);
        await page.waitForLoadState('networkidle');
      }
      expect(furtherPages, 'no further page is read before the grid is scrolled').toEqual([]);
    });

    await test.step('a filter and an issue', async () => {
      const filtered = page.waitForResponse(
        answersGet(operationPath('listOffices'), { level: 'state' }),
      );
      if (desktop) {
        // The buttons are in view beside the list: Filters has no second control of the level.
        await waitForMapReady(page);
        await page.getByTestId(explore.level.id('state')).click();
        await page.getByTestId(explore.filterOpen).click();
        await expect(page.getByTestId(explore.filterLevel.id('state'))).toHaveCount(0);
        await expect(page.getByTestId(explore.filterLevelNote)).toContainText('State');
      } else {
        await page.getByTestId(explore.filterOpen).click();
        await page.getByTestId(explore.filterLevel.id('state')).click();
      }
      await expectNoA11yViolations(page);
      await page.getByTestId(explore.filter.id('apply')).click();
      expect((await filtered).ok(), 'GET /v1/offices of one level answers').toBe(true);
      await expect(page.getByTestId(explore.filter.id('apply'))).toBeHidden();

      const byIssue = page.waitForResponse(
        answersGet(operationPath('listOffices'), { level: 'state', issue: null }),
      );
      await page.locator(ISSUE_CHIPS).filter({ visible: true }).nth(1).click();
      expect((await byIssue).ok(), 'GET /v1/offices with an issue answers').toBe(true);
    });

    await test.step('search', async () => {
      await page.getByTestId(explore.searchField).fill(ELECTRIC_RATES);
      await expect(page.getByTestId(explore.searchResult).first()).toBeVisible();
      await expectNoA11yViolations(page);
      await page.keyboard.press('Escape');
      await page.keyboard.press('Escape');
    });

    await test.step('the whole map, and every office of a county pressed on it', async () => {
      await page.goto('/explore?view=map');
      await waitForMapReady(page);
      // The seed holds one state's shapes, so a ZIP code brings the map to them.
      await page.getByTestId(explore.searchField).fill(SEEDED_ZIP);
      await expect(page.getByTestId(explore.resultsSentence)).toContainText(SEEDED_ZIP);
      expect(page.url()).not.toContain(SEEDED_ZIP);
      await page.getByTestId(explore.level.id('county')).click();
      await waitForMapAtPlace(page, 'Choose a county to see its offices.');
      await mapPixels(page);
      const centre = await mapCentre(page);
      const place = page.waitForResponse(
        answersGet(operationPath('listOffices'), { place: null, level: 'county' }),
      );
      if (desktop) await page.mouse.click(centre.x, centre.y);
      else await page.touchscreen.tap(centre.x, centre.y);
      const answer = await place;
      expect(answer.ok(), 'GET /v1/offices of the place answers').toBe(true);
      // One press reads no more rows of a level than it shows, and one.
      expect(new URL(answer.url()).searchParams.get('limit')).toBe('4');
      const sheet = page.getByTestId(explore.mapSheet);
      await expect(sheet.locator('a[href^="/office/"]').first()).toBeVisible();
      await expectNoA11yViolations(page);
      await page.getByTestId(explore.mapSheetClose.id('close')).click();
      await expect(sheet).toHaveCount(0);
      await expect(mapLocator(page)).toBeVisible();
    });
  });

  test('a press on California on a phone opens it', async ({ page }, testInfo) => {
    test.setTimeout(JOURNEY_TIMEOUT_MS);
    await freezeClock(page);
    await page.goto('/explore?view=map');
    await waitForMapReady(page);
    const states = page.getByTestId(explore.mapStates);
    if (testInfo.project.name.startsWith('desktop')) {
      // There is room for the whole country with its numbers, so no state waits for a press.
      await waitForMapAtPlace(page, 'Choose a place to see its offices.');
      await expect(states).toHaveCount(0);
      return;
    }
    const sheet = page.getByTestId(explore.mapSheet);
    /** Presses a state once, and gives the answer about the place that the press asked for. */
    const press = async (code: string): Promise<Response> => {
      const box = await stateBox(code);
      const place = page.waitForResponse(
        (response) =>
          response.request().method() === 'GET' &&
          PLACE_PATH.test(new URL(response.url()).pathname),
      );
      await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
      return place;
    };
    const stateBox = async (code: string) => {
      const box = await page.getByTestId(explore.mapState.id(code)).boundingBox();
      if (box === null) throw new Error(`${code} has no box on the map`);
      return box;
    };
    await test.step('the map opens on all of the country, clear of its edges', async () => {
      await expect(states).toBeAttached();
      await expect(page.getByRole('button', { name: 'California, open' })).toBeAttached();
      const map = await mapLocator(page).boundingBox();
      if (map === null) throw new Error('the map has no box on the page');
      const [west, east, south] = [
        await stateBox('wa'),
        await stateBox('me'),
        await stateBox('fl'),
      ];
      expect(west.x).toBeGreaterThan(map.x);
      expect(east.x + east.width).toBeLessThan(map.x + map.width);
      expect(south.y + south.height).toBeLessThan(map.y + map.height);
      await expect(page.getByTestId(explore.mapPrompt)).toHaveText(
        'Choose a place to see its offices.',
      );
      await expectNoA11yViolations(page);
      await shot(page, 'explore-map-country');
    });

    await test.step('one press opens the state', async () => {
      await press('ca');
      await expect(sheet).toContainText('California');
      // The map has gone there: the country is no longer what it shows.
      await expect(states).toHaveCount(0);
      await mapSheetAtRest(page);
      await expectNoA11yViolations(page);
    });

    await test.step('the way back shows the whole country again', async () => {
      await page.getByTestId(explore.mapSheetClose.id('close')).click();
      await expect(sheet).toHaveCount(0);
      await expect(states).toBeAttached();
    });

    await test.step('the state the seed has offices in opens with them', async () => {
      expect((await press('nc')).ok(), 'GET /v1/map/places of the state answers').toBe(true);
      await expect(sheet).toContainText('North Carolina');
      await expect(sheet).toContainText('offices cover some or all of this place');
      await expect(states).toHaveCount(0);
      await page.getByTestId(explore.mapSheetClose.id('close')).click();
      await expect(states).toBeAttached();
    });

    await test.step('small states are shown closer, and none is chosen', async () => {
      const island = await stateBox('ri');
      await page.touchscreen.tap(island.x + island.width / 2, island.y + island.height / 2);
      await expect(states).toHaveCount(0);
      await expect(sheet).toHaveCount(0);
    });
  });

  // Every other journey asks for reduced motion, under which the map comes to rest. Here the rings
  // of the pins go on fading, so the library hardly ever says that the map is idle.
  test.describe('with motion', () => {
    test.use({ reducedMotion: 'no-preference' });

    test('the map says that a view has no office of the level, and takes it back', async ({
      page,
    }) => {
      test.setTimeout(JOURNEY_TIMEOUT_MS);
      await freezeClock(page);
      await page.goto('/explore?view=map');
      await waitForMapReady(page);
      /** Presses one of the map's own keys, each once the move of the one before has ended. */
      const press = async (
        key: '=' | '-' | 'ArrowUp' | 'ArrowDown',
        times: number,
      ): Promise<void> => {
        await mapLocator(page).locator('canvas').focus();
        for (let time = 0; time < times; time += 1) {
          await page.keyboard.press(key);
          await waitForFramesPast(page, MAP_KEY_MS);
        }
      };
      const empty = page.getByTestId(explore.mapEmpty);
      // The seed holds one state's shapes, so a ZIP code brings the map to them.
      await page.getByTestId(explore.searchField).fill(SEEDED_ZIP);
      await expect(page.getByTestId(explore.resultsSentence)).toContainText(SEEDED_ZIP);
      await page.getByTestId(explore.level.id('special')).click();
      await waitForMapAtPlace(page, 'Choose a district to see its offices.');
      await press('=', PINS_KEYS);
      await expect(empty, 'no special district is near').toBeVisible();
      // The first fade starts one beat after the pins are drawn. From then on each move ends while one
      // is under way: the line goes with the move, and each time it is said again.
      await waitForFramesPast(page, 2 * PULSE_MS);
      for (let move = 1; move <= MOVES_WHILE_FADING; move += 1) {
        await press('ArrowUp', 1);
        await expect(empty, `said again after move ${String(move)}`).toBeVisible();
      }

      // The county the view lies in has offices of its own: nothing is said, and nothing comes later.
      await page.getByTestId(explore.level.id('county')).click();
      await expect(empty).toHaveCount(0);
      await press('-', PINS_KEYS);
      await expect(empty).toHaveCount(0);

      // Over the border of the seeded state there is no county, until the way back shows one.
      await press('ArrowUp', BORDER_KEYS);
      await press('=', PINS_KEYS);
      await expect(empty, 'no county of the seed is in view').toBeVisible();
      await press('-', PINS_KEYS);
      await press('ArrowDown', BORDER_KEYS);
      await expect(empty, 'the counties are in view again').toHaveCount(0);
    });

    for (const [moment, waitMs] of [
      ['at the start', 0],
      // The map is quick at first: half of the way is behind it after a quarter of the time.
      ['in the middle', FLIGHT_MS / 4],
    ] as const) {
      test(`plus pressed ${moment} of the flight to a ZIP code still ends at the ZIP code`, async ({
        page,
      }) => {
        test.setTimeout(JOURNEY_TIMEOUT_MS);
        await freezeClock(page);
        await page.goto('/explore?view=map');
        await waitForMapReady(page);
        await page.getByTestId(explore.level.id('county')).click();
        await pressPlusInFlight(page, SEEDED_ZIP, waitMs);
        await page.getByTestId(explore.searchField).fill(SEEDED_ZIP);
        await expect(page.getByTestId(explore.resultsSentence)).toContainText(SEEDED_ZIP);
        await waitForMapAtPlace(page, 'Choose a county to see its offices.');
        const { pressed, saidEmpty } = await inFlight(page);
        expect(pressed, 'plus was pressed').toBe(true);
        expect(saidEmpty, 'no view on the way is said to be empty').toEqual([]);

        // The county of the ZIP code lies in the middle of the map. Its tiles may still be on their way.
        const centre = await mapCentre(page);
        const sheet = page.getByTestId(explore.mapSheet);
        await expect(async () => {
          await page.mouse.click(centre.x, centre.y);
          await expect(sheet).toBeVisible({ timeout: 1000 });
        }).toPass();
        await expect(sheet).toContainText('Durham County');
      });
    }
  });
});
