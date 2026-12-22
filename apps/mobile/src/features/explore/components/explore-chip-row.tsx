import { useMemo } from 'react';
import type { JSX } from 'react';

import { ChipRow } from '@/ui/components/chip-row';

import type { ExploreReadyData } from '../view-models/explore.types';

import { EXPLORE_TEST_IDS } from './explore-test-ids';
import {
  EXPLORE_SORT_CHIPS,
  MINE_CHIP_ID,
  presentChips,
  presentSortChips,
} from './present-explore';
import { useExploreT } from './use-explore-t';

/** Row 2: "My issues", the viewer's issues, then the rest. Choosing one changes what the grid and the map show. */
export function ExploreChipRow({ data }: { data: ExploreReadyData }): JSX.Element {
  const { t } = useExploreT();
  const { issues, viewerIssueIds, selectedIssueId, onSelectIssue } = data;
  const chips = useMemo(() => presentChips(issues, viewerIssueIds, t), [issues, viewerIssueIds, t]);
  return (
    <ChipRow
      chips={chips}
      selectedId={selectedIssueId ?? MINE_CHIP_ID}
      onSelect={(id) => {
        onSelectIssue(id === MINE_CHIP_ID ? null : id);
      }}
      label={t('explore:chips.label')}
      moreLabel={t('explore:chips.more')}
      testID={EXPLORE_TEST_IDS.chips}
    />
  );
}

/**
 * The three sorts, one chip each: easiest, most impact on the viewer's issues, most pay. A chip
 * changes the order of the offices and never which offices are shown; the chosen chip, pressed
 * again, gives the default order back. The filter sheet's sort is the same one.
 */
export function ExploreSortChips({ data }: { data: ExploreReadyData }): JSX.Element {
  const { t } = useExploreT();
  const { sortChip, viewerIssueIds } = data;
  const hasIssues = viewerIssueIds.length > 0;
  const chips = useMemo(() => presentSortChips(hasIssues, t), [hasIssues, t]);
  return (
    <ChipRow
      chips={chips}
      selectedId={sortChip.selected}
      onSelect={(id) => {
        const sort = EXPLORE_SORT_CHIPS.find((each) => each === id);
        if (sort !== undefined) sortChip.onSelect(sort);
      }}
      label={t('explore:filters.sort')}
      moreLabel={t('explore:chips.more')}
      testID={EXPLORE_TEST_IDS.sortChips}
    />
  );
}
