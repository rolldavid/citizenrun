import { useMemo } from 'react';
import type { JSX } from 'react';

import { ChipRow } from '@/ui/components/chip-row';

import type { ExploreReadyData } from '../view-models/explore.types';

import { EXPLORE_TEST_IDS } from './explore-test-ids';
import { MINE_CHIP_ID, presentChips } from './present-explore';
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
