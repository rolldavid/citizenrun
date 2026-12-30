import { CandidateThumbnailCanvas, canvasColorsFrom } from '@citizenrun/cards';
import type { CandidateThumbnailCanvasProps } from '@citizenrun/cards';
import { createI18n } from '@citizenrun/shared';
import type { CandidacyStatus, TFunction } from '@citizenrun/shared';
import type { ReactElement } from 'react';
import { describe, expect, it, vi } from 'vitest';

import { Avatar } from '@/ui/components/avatar';
import { color, issue } from '@/ui/tokens';

import { FIXTURE_EXPLORE_NOW } from '../view-models/__fixtures__/explore-offices';
import { exploreGrid, exploreGridCandidateUnknown } from '../view-models/explore.fixtures';
import type { ExploreCell } from '../view-models/explore.types';

import { candidateCellParts, candidateCellPresenter, presentCandidateCell } from './candidate-cell';

// react-native-safe-area-context 5.11.1 names its CommonJS build as `main`. The test resolver picks
// that build, and it loads the phone's React Native; the module build is the one that runs on the web:
// https://github.com/AppAndFlow/react-native-safe-area-context/blob/v5.11.1/package.json
vi.mock('react-native-safe-area-context', () =>
  vi.importActual('react-native-safe-area-context/lib/module/index.js'),
);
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

type CandidateCell = Extract<ExploreCell, { kind: 'candidate' }>;

// The typed t accepts catalog keys only; the presenters pass each key as a plain string.
const t = createI18n().getFixedT('en') as unknown as TFunction;
const ctx = { locale: 'en', now: FIXTURE_EXPLORE_NOW };

/** The candidate cells of a fixture's grid, in its order. */
function candidatesOf(vm: typeof exploreGrid): CandidateCell[] {
  return vm.data.grid.items.flatMap((cell) => (cell.kind === 'candidate' ? [cell] : []));
}

function first(vm: typeof exploreGrid): CandidateCell {
  const [cell] = candidatesOf(vm);
  if (cell === undefined) throw new Error('the fixture has a candidate');
  return cell;
}

describe('the line under a candidate', () => {
  it('leaves the place out where the title of the office names it', () => {
    const cell = first(exploreGrid);
    const lineOf = (title: string, name: string): unknown => {
      const office = { ...cell.office, title, jurisdiction: { ...cell.office.jurisdiction, name } };
      const drawn = presentCandidateCell(
        { ...cell, office },
        t,
        ctx,
        canvasColorsFrom('light', color.light, issue),
      );
      return (drawn.canvas.props as Partial<CandidateThumbnailCanvasProps>).model?.line;
    };
    expect(lineOf('Fixture City Mayor', 'Fixture City')).toBe('Fixture City Mayor');
    expect(lineOf('Mayor', 'Fixture City')).toBe('Mayor · Fixture City');
  });
});

describe('candidateCellParts', () => {
  it('gives the cell a stable id', () => {
    const cells = candidatesOf(exploreGrid);
    expect(cells).toHaveLength(2);
    for (const cell of cells) {
      const parts = candidateCellParts(cell, t, ctx);
      expect(parts.kind).toBe('canvas');
      expect(parts.id).toBe(`candidate-${cell.candidacy.id}`);
      // The same candidacy gives the same id, whatever else of it changes.
      const again = candidateCellParts(
        { ...cell, candidacy: { ...cell.candidacy, status: 'on_ballot' } },
        t,
        ctx,
      );
      expect(again.id).toBe(parts.id);
    }
    expect(new Set(cells.map((cell) => candidateCellParts(cell, t, ctx).id)).size).toBe(2);
  });

  it('labels the cell with the new-filing alt text', () => {
    const cell = first(exploreGrid);
    const { altText } = candidateCellParts(cell, t, ctx);
    expect(altText.startsWith(`Fixture Candidate Lee filed for ${cell.office.title}`)).toBe(true);
    expect(altText).toContain('March 2, 2027');
    expect(altText).not.toContain('{{');
    // With no filing day the sentence has no date, and none is made up.
    const unknown = candidateCellParts(first(exploreGridCandidateUnknown), t, ctx).altText;
    expect(unknown.startsWith(`Fixture Candidate Lee filed for ${cell.office.title}`)).toBe(true);
    expect(unknown).not.toContain('March 2');
    expect(unknown).not.toContain('{{');
  });

  it('says a filing of a filing alone, in the spoken label and on the row', () => {
    const cell = first(exploreGrid);
    const wordsOf = (status: CandidacyStatus): string => {
      const { altText, row } = candidateCellParts(
        {
          ...cell,
          candidacy: {
            ...cell.candidacy,
            status,
            statusHistory: [{ status, on: '2027-03-02', dayKnown: true, sourceUrl: null }],
            filedOn: '2027-03-02',
          },
        },
        t,
        ctx,
      );
      // The sentence of the person ends where the one of the office's own closing day begins.
      return [altText.slice(0, altText.indexOf('. ')), row.lines[1] ?? ''].join(' | ');
    };
    const isFiling: Record<CandidacyStatus, boolean> = {
      committee_registered: false,
      filed: true,
      qualified: true,
      on_ballot: true,
      advanced: true,
      withdrawn: false,
      disqualified: false,
      won: true,
      lost: true,
    };
    for (const [status, filing] of Object.entries(isFiling) as [CandidacyStatus, boolean][]) {
      expect(/\bfiled\b/iu.test(wordsOf(status)), `${status}: ${wordsOf(status)}`).toBe(filing);
    }
    expect(wordsOf('committee_registered')).toContain('registered a campaign committee for');
  });

  it('carries the row card', () => {
    const cell = first(exploreGrid);
    const { row, href } = candidateCellParts(cell, t, ctx);
    expect(href).toBe('/c/fixture-candidate-lee');
    expect(row.kind).toBe('person');
    expect(row.href).toBe(cell.href);
    expect(row.title).toBe('Fixture Candidate Lee');
    expect(row.lines).toEqual([cell.office.title, 'Filed Mar 2']);
    expect(row.leading.type).toBe(Avatar);
    // The grid puts the cell's own id in the place of this one.
    expect(row.testID).toBe('explore.grid');
  });
});

describe('presentCandidateCell', () => {
  const colors = canvasColorsFrom('light', color.light, issue);

  it('draws the person over the office they run for', () => {
    const cell = first(exploreGrid);
    const drawn = presentCandidateCell(cell, t, ctx, colors);
    expect(drawn).toMatchObject(candidateCellParts(cell, t, ctx));
    expect(drawn.canvas.type).toBe(CandidateThumbnailCanvas);
    // The cell's canvas is the candidate thumbnail's element, checked above.
    const { model } = (drawn.canvas as ReactElement<CandidateThumbnailCanvasProps>).props;
    expect(model).toMatchObject({ kind: 'candidate', name: 'Fixture Candidate Lee', tag: 'Filed' });
    expect(model.line.startsWith(cell.office.title)).toBe(true);
  });

  it('keeps a cell that is handed in again', () => {
    const present = candidateCellPresenter(t, ctx, colors);
    const cell = first(exploreGrid);
    const drawn = present(cell);
    expect(present({ ...cell })).toBe(drawn);
    expect(present({ ...cell, href: '/c/elsewhere' })).not.toBe(drawn);
  });
});
