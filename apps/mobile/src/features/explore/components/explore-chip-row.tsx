import { useMemo } from 'react';
import type { JSX } from 'react';

import { ChipRow } from '@/ui/components/chip-row';

import type { ExploreReadyData } from '../view-models/explore.types';

import { EXPLORE_TEST_IDS } from './explore-test-ids';
import { MINE_CHIP_ID, presentChips } from './present-explore';
import { useExploreT } from './use-explore-t';

/**
 * The issues: "My issues" and the person's own first, or "All issues" for a person with none, then
 * the rest. Choosing one changes what the grid and the map show. On a phone the row scrolls; on a wider
 * screen it holds the chips that fit whole and ends in More, which opens every other one at once.
 */
export function ExploreChipRow({
  data,
  coveredEnd = 0,
}: {
  data: ExploreReadyData;
  /** The points at the row's end that the map's switch stands over. */
  coveredEnd?: number;
}): JSX.Element {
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
      coveredEnd={coveredEnd}
      testID={EXPLORE_TEST_IDS.chips}
    />
  );
}
