/// <reference lib="dom" />
import { expect, test } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';

import { expectNoA11yViolations } from './helpers/a11y.ts';

// C-MediaGrid measures its own width and draws a cell 179 points wide or more as its 4:5 thumbnail,
// and a narrower one as its row card across the grid. A test in jsdom lays nothing out, so this
// reads the boxes the browser lays out, in all four projects. It takes no screenshot.

/** The grids measured, by their state's kebab name: the columns and the gap between cells. */
const GRIDS: readonly { state: string; columns: number; gap: number }[] = [
  { state: 'explore', columns: 2, gap: 2 },
  { state: 'results', columns: 2, gap: 8 },
  { state: 'three-columns', columns: 3, gap: 2 },
];
/** The ids of the six cells of each grid: three fixture offices, twice. */
const CELL_IDS: readonly string[] = ['a', 'b'].flatMap((pass) =>
  [1, 2, 3].map((office) => `fixture-office-${String(office)}-${pass}`),
);
/** The smallest cell that holds a canvas. */
const CANVAS_MIN_CELL = 179;
/** The box every thumbnail is drawn in. */
const THUMBNAIL = 'svg[viewBox="0 0 1080 1350"]';
/** How far a measured box may be from the rule, in CSS pixels. */
const TOLERANCE = 1;
/** The alt text of the first cell of the fixtures: the County Treasurer's card. */
const FIRST_ALT =
  'County Treasurer, Fixture Wren County, ZZ. Pays $52,900 a year. 2,100 votes to win. Filing closes in 12 days, on Friday, November 27, 2026.';

type Box = { x: number; y: number; width: number; height: number };

async function boxOf(locator: Locator, name: string): Promise<Box> {
  const box = await locator.boundingBox();
  if (box === null) {
    throw new Error(`${name} is not drawn`);
  }
  return box;
}

/** The grid of one state, and its cells in the order of the fixtures. */
function gridOf(page: Page, state: string): { grid: Locator; cells: Locator[] } {
  const id = `gallery.media-grid-${state}`;
  return {
    grid: page.getByTestId(id),
    cells: CELL_IDS.map((cell) => page.getByTestId(`${id}-${cell}`)),
  };
}

test('media grid cells', async ({ page }, testInfo) => {
  const desktop = testInfo.project.name.startsWith('desktop');
  await page.goto('/dev/gallery?only=media-grid');
  await page.waitForLoadState('networkidle');
  // A thumbnail is drawn only in the app's faces.
  await page.evaluate(async () => {
    await document.fonts.ready;
  });
  for (const { state } of GRIDS) {
    const { cells } = gridOf(page, state);
    for (const cell of cells) {
      await expect(cell).toBeAttached();
    }
  }
  await expectNoA11yViolations(page);

  const widths = new Map<string, number>();
  for (const { state, columns, gap } of GRIDS) {
    const { grid, cells } = gridOf(page, state);
    const width = (await boxOf(grid, state)).width;
    const cellWidth = (width - gap * (columns - 1)) / columns;
    widths.set(state, cellWidth);
    if (cellWidth >= CANVAS_MIN_CELL) {
      // One thumbnail a cell. Each lies under its cell's link, never inside it.
      const thumbnails = grid.locator(THUMBNAIL);
      await expect(thumbnails, state).toHaveCount(cells.length);
      const under: Box[] = [];
      for (const [index, thumbnail] of (await thumbnails.all()).entries()) {
        under.push(await boxOf(thumbnail, `${state} thumbnail ${String(index)}`));
      }
      for (const [index, cell] of cells.entries()) {
        const name = `${state} cell ${String(index)}`;
        // A 4:5 cell of the rule's width, with no thumbnail and no text of its own.
        await expect(cell.locator(THUMBNAIL), name).toHaveCount(0);
        await expect(cell, name).toHaveText('');
        const box = await boxOf(cell, name);
        expect(Math.abs(box.width - cellWidth), `${name}: width`).toBeLessThanOrEqual(TOLERANCE);
        expect(Math.abs(box.height - box.width * 1.25), `${name}: 4:5`).toBeLessThanOrEqual(
          TOLERANCE,
        );
        // The thumbnail, whole, exactly under the link.
        const covered = under.some(
          (thumbnail) =>
            Math.abs(thumbnail.x - box.x) <= TOLERANCE &&
            Math.abs(thumbnail.y - box.y) <= TOLERANCE &&
            Math.abs(thumbnail.width - box.width) <= TOLERANCE &&
            Math.abs(thumbnail.height - box.height) <= TOLERANCE,
        );
        expect(covered, `${name}: its thumbnail under it`).toBe(true);
      }
    } else {
      // Too narrow for a canvas: no thumbnail, and each cell is its row card across the grid.
      await expect(grid.locator(THUMBNAIL), state).toHaveCount(0);
      for (const [index, cell] of cells.entries()) {
        const name = `${state} row card ${String(index)}`;
        const box = await boxOf(cell, name);
        expect(Math.abs(box.width - width), `${name}: width`).toBeLessThanOrEqual(TOLERANCE);
      }
    }
  }

  if (desktop) {
    // In the results column, 8 apart: (488 - 8) / 2.
    const results = gridOf(page, 'results');
    for (const [index, cell] of results.cells.entries()) {
      const box = await boxOf(cell, `results cell ${String(index)}`);
      expect(Math.abs(box.width - 240), `results cell ${String(index)}`).toBeLessThanOrEqual(
        TOLERANCE,
      );
    }
    expect(widths.get('results')).toBeCloseTo(240, 0);
    // Three columns in that column are narrow on every screen: row cards only.
    await expect(gridOf(page, 'three-columns').grid.locator(THUMBNAIL)).toHaveCount(0);
    // Each canvas cell is a link named by its card's alt text, with no text of its own. At a
    // phone's width every grid is narrow and draws row cards, so this is read on a desktop.
    await expect(page.getByRole('link', { name: FIRST_ALT, exact: true }).first()).toBeVisible();
    const explore = gridOf(page, 'explore');
    const first = explore.cells[0] as Locator;
    await expect(first).toHaveAttribute('aria-label', FIRST_ALT);
    await expect(first).toHaveAccessibleName(FIRST_ALT);
    await expect(first).toHaveText('');
  }
});
