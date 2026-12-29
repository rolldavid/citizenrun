import { ThumbnailCanvas, canvasColorsFrom, runAgainstAltText } from '@citizenrun/cards';
import { createI18n } from '@citizenrun/shared';
import type { TFunction } from '@citizenrun/shared';
import { describe, expect, it, vi } from 'vitest';

import type { OfficeEntry } from '@/lib/view-models/common.types';
import { color, issue } from '@/ui/tokens';

import { ownProfileBookmarksGrid } from '../view-models/own-profile.fixtures';

import { bookmarkCell, bookmarkCellPresenter } from './bookmark-cell';

// react-native-svg 15.16.0 names its CommonJS build as `main`. The test resolver picks that build,
// and it loads the phone files; the module build is the one that draws real svg elements on the web.
vi.mock('react-native-svg', () => vi.importActual('react-native-svg/lib/module/index.js'));
// The module build looks an asset up through a module that only the app's bundler provides on the web:
// https://github.com/software-mansion/react-native-svg/blob/v15.16.0/src/lib/resolveAssetUri.web.ts
// A drawing of the app loads no asset, so a call fails the test.
vi.mock('react-native-svg/lib/module/lib/resolveAssetUri', () => ({
  resolveAssetUri: (): never => {
    throw new Error('a drawing of the app loads no asset');
  },
}));

// The typed t accepts catalog keys only; the presenters pass each key as a plain string.
const t = createI18n().getFixedT('en') as unknown as TFunction;
/** The fixtures' dates are counted from the day they load. */
const ctx = { locale: 'en', now: new Date() };
const colors = canvasColorsFrom('light', color.light, issue);
const MONTH_DAY = /\b(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) \d{1,2}\b/;

function entryOf(index: number): OfficeEntry {
  const entry = ownProfileBookmarksGrid.data.bookmarks.items[index];
  if (entry === undefined) throw new Error(`no fixture bookmark ${String(index)}`);
  return entry;
}

describe('bookmarkCell', () => {
  it('a cell has both forms', () => {
    const entry = entryOf(0);
    const cell = bookmarkCell(entry, t, ctx, colors);
    const data = {
      office: entry.office,
      featuredPerson: entry.office.featuredOfficeholder,
      lastResult: null,
    };
    expect(cell.kind).toBe('canvas');
    expect(cell.id).toBe(entry.office.id);
    expect(cell.href).toBe(`/office/${entry.office.slug}`);
    // The link over the thumbnail is named by the office card's own alt text.
    expect(cell.altText).toBe(runAgainstAltText(data, t, ctx));
    expect(cell.altText).toContain('Fixture Library Trustee');
    // The thumbnail, whose width is the grid's to give.
    expect(cell.canvas.type).toBe(ThumbnailCanvas);
    expect(cell.canvas.props.width).toBe(0);
    // The row card the grid draws where a cell is too narrow for a canvas.
    expect(cell.row.testID).toBe('profile.bookmark-row');
    expect(cell.row.kind).toBe('office');
    expect(cell.row.title).toBe('Fixture Library Trustee');
    expect(cell.row.href).toBe(cell.href);
    expect(cell.row.lines).toHaveLength(2);
    // The closing line is a date, never a day count alone.
    expect(cell.row.lines[1]).toMatch(/^Closes /);
    expect(cell.row.lines[1]).toMatch(MONTH_DAY);
    expect(cell.row.lines.join(' ')).not.toMatch(/\bdays?\b/);
  });

  it('an office with no date says so in words', () => {
    // Fixture Township Clerk: no election and no deadline.
    const cell = bookmarkCell(entryOf(2), t, ctx, colors);
    expect(cell.row.title).toBe('Fixture Township Clerk');
    expect(cell.row.lines[1]).toBe('Filing closes: date unavailable');
  });

  it('keeps the cell of an office it has seen', () => {
    const present = bookmarkCellPresenter(t, ctx, colors);
    const entry = entryOf(1);
    const first = present(entry);
    expect(first).toEqual(bookmarkCell(entry, t, ctx, colors));
    expect(present(entry)).toBe(first);
    // The same office in a new entry: nothing is laid out again.
    expect(present({ ...entry })).toBe(first);
    // A changed office is presented again.
    const changed = { ...entry, office: { ...entry.office, title: 'Fixture Other Office' } };
    expect(present(changed)).not.toBe(first);
    expect(present(changed).row.title).toBe('Fixture Other Office');
  });
});
