import { newFilingAltText } from '@citizenrun/cards';
import type { CardContext } from '@citizenrun/cards';
import type { TFunction } from '@citizenrun/shared';

import type { MediaGridProps } from '@/ui/components/media-grid';
import { presentCandidateRowCard } from '@/ui/present/present-row-card-candidate';

import type { ExploreCell } from '../view-models/explore.types';

import { EXPLORE_TEST_IDS } from './explore-test-ids';

type CanvasCell = Extract<MediaGridProps['cells'][number], { kind: 'canvas' }>;

/**
 * One candidate as a cell of the grid, in everything but its thumbnail (SCR-explore, D-572): the id
 * the grid derives the cell's test id from, the filing's alt text, which names the link, the
 * person's page, and the row card the grid draws where a cell is too narrow for a canvas (D-521).
 * The thumbnail is the statement kind of CARD-thumbnail, which the cards package does not hand the
 * app (D-1052); until it does, the grid draws no cell from this.
 */
export function candidateCellParts(
  cell: Extract<ExploreCell, { kind: 'candidate' }>,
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
