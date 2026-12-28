import {
  buildCandidateThumb,
  CandidateThumbnailCanvas,
  foldForCanvas,
  newFilingAltText,
} from '@citizenrun/cards';
import type { CanvasColors, CardContext } from '@citizenrun/cards';
import type { TFunction } from '@citizenrun/shared';
import { createElement } from 'react';

import type { MediaGridProps } from '@/ui/components/media-grid';
import { presentCandidateRowCard } from '@/ui/present/present-row-card-candidate';

import type { ExploreCell } from '../view-models/explore.types';

import { EXPLORE_TEST_IDS } from './explore-test-ids';

type CanvasCell = Extract<MediaGridProps['cells'][number], { kind: 'canvas' }>;

type CandidateCell = Extract<ExploreCell, { kind: 'candidate' }>;

/**
 * One candidate as a cell of the grid, in everything but its thumbnail (SCR-explore, D-572): the id
 * the grid derives the cell's test id from, the filing's alt text, which names the link, the
 * person's page, and the row card the grid draws where a cell is too narrow for a canvas (D-521).
 */
export function candidateCellParts(
  cell: CandidateCell,
  t: TFunction,
  ctx: CardContext,
): Omit<CanvasCell, 'canvas'> {
  const { candidacy, office } = cell;
  return {
    kind: 'canvas',
    id: `candidate-${candidacy.id}`,
    // The alt text reads no count of filings.
    altText: newFilingAltText({ office, candidacy, filedCount: null }, t, ctx),
    href: cell.href,
    row: {
      ...presentCandidateRowCard({ candidacy, office }, t, ctx),
      href: cell.href,
      testID: EXPLORE_TEST_IDS.grid,
    },
  };
}

/**
 * The line under the name: the office with its place, or the title alone where it names the place
 * itself, because the tile has room for one line.
 */
function officeLine(office: CandidateCell['office'], line: string): string {
  const { name } = office.jurisdiction;
  const title = foldForCanvas(office.title, 'title');
  return name !== '' && title !== '' && office.title.includes(name) ? title : line;
}

/**
 * One candidate as a whole cell of the grid: its parts and the candidate kind of CARD-thumbnail, the
 * person over the office they run for. The grid gives the thumbnail its cell's width.
 */
export function presentCandidateCell(
  cell: CandidateCell,
  t: TFunction,
  ctx: CardContext,
  colors: CanvasColors,
): CanvasCell {
  const { candidacy, office } = cell;
  const model = buildCandidateThumb({ office, candidacy }, t);
  return {
    ...candidateCellParts(cell, t, ctx),
    canvas: createElement(CandidateThumbnailCanvas, {
      model: { ...model, line: officeLine(office, model.line) },
      colors,
      width: 0,
    }),
  };
}

/**
 * `presentCandidateCell` for one language, day and theme, keeping each candidate's cell: a
 * candidate that is handed in again lays no text out again (D-178).
 */
export function candidateCellPresenter(
  t: TFunction,
  ctx: CardContext,
  colors: CanvasColors,
): (cell: CandidateCell) => CanvasCell {
  const kept = new Map<string, { cell: CandidateCell; drawn: CanvasCell }>();
  return (cell) => {
    const before = kept.get(cell.candidacy.id);
    if (
      before !== undefined &&
      before.cell.candidacy === cell.candidacy &&
      before.cell.office === cell.office &&
      before.cell.href === cell.href
    ) {
      return before.drawn;
    }
    const drawn = presentCandidateCell(cell, t, ctx, colors);
    kept.set(cell.candidacy.id, { cell, drawn });
    return drawn;
  };
}
