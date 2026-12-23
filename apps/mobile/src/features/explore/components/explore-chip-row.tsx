import { useMemo } from 'react';
import type { JSX } from 'react';

import { ChipRow } from '@/ui/components/chip-row';
import { useBreakpoint } from '@/ui/shells/use-breakpoint';

import type { ExploreReadyData } from '../view-models/explore.types';

import { EXPLORE_TEST_IDS } from './explore-test-ids';
import { MINE_CHIP_ID, presentChips } from './present-explore';
import { useExploreT } from './use-explore-t';

/**
 * The issues: "My issues" and the person's own first, or "All issues" for a person with none, then
 * the rest. Choosing one changes what the grid and the map show.
 */
export function ExploreChipRow({ data }: { data: ExploreReadyData }): JSX.Element {
  const { t } = useExploreT();
  const expanded = useBreakpoint().breakpoint === 'expanded';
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
      overflow={expanded ? 'scroll' : 'more'}
      testID={EXPLORE_TEST_IDS.chips}
    />
  );
}
