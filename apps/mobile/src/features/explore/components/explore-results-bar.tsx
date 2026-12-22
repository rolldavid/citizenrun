import type { JSX, RefObject } from 'react';
import { View } from 'react-native';
import type { TextInstance, ViewStyle } from 'react-native';

import { SegmentedControl } from '@/ui/components/segmented-control';
import { Text } from '@/ui/components/text';
import { size, space } from '@/ui/tokens';

import type { ExploreReadyData } from '../view-models/explore.types';

import { ExploreSortChips } from './explore-chip-row';
import { EXPLORE_TEST_IDS } from './explore-test-ids';
import { presentScopeSentence, presentSortLine } from './present-explore';
import { useExploreT } from './use-explore-t';

// At least a target high; the sentence wraps at large text and the bar grows with it.
const BAR: ViewStyle = {
  flexDirection: 'row',
  alignItems: 'center',
  gap: space.x3,
  minHeight: size.target,
  paddingBottom: space.x2,
};
const SENTENCE: ViewStyle = { flex: 1, minWidth: 0 };
const HEAD: ViewStyle = {
  flexDirection: 'row',
  alignItems: 'baseline',
  justifyContent: 'space-between',
  gap: space.x3,
  paddingBottom: space.x3,
};
// The sort chips under the head, at the left of the column.
const HEAD_SORTS: ViewStyle = { paddingBottom: space.x3 };

type BarProps = {
  data: ExploreReadyData;
  /** The sentence is the screen's level 1 heading; the screen moves focus to it. */
  headingRef: RefObject<TextInstance | null>;
};

type HeadProps = BarProps & {
  /** The grid is what the column shows: the sort chips stand under the head. */
  sortable: boolean;
};

/**
 * Row 3 on a phone and a tablet: the scope sentence, and the switch between the grid and the map
 * unless this device cannot draw the map.
 */
export function ExploreResultsBar({ data, headingRef }: BarProps): JSX.Element {
  const { t } = useExploreT();
  const pick = (mode: string): void => {
    if (mode === 'grid' || mode === 'map') data.onModeChange(mode);
  };
  return (
    <View style={BAR}>
      <View style={SENTENCE}>
        <Text role="label" heading={1} ref={headingRef} testID={EXPLORE_TEST_IDS.resultsSentence}>
          {presentScopeSentence(data, t)}
        </Text>
      </View>
      {data.map.status === 'unsupported' ? null : (
        <SegmentedControl
          label={t('explore:mode.label')}
          value={data.mode}
          options={[
            { value: 'grid', label: t('explore:mode.grid'), icon: 'grid' },
            { value: 'map', label: t('explore:mode.map'), icon: 'map' },
          ]}
          onChange={pick}
          testID={EXPLORE_TEST_IDS.mode}
        />
      )}
    </View>
  );
}

/**
 * The head of the results column on a desktop: the scope sentence and how the offices are sorted on
 * one line, and under it the three sort chips while the column shows the grid.
 */
export function ExploreResultsHead({ data, headingRef, sortable }: HeadProps): JSX.Element {
  const { t } = useExploreT();
  return (
    <>
      <View style={HEAD}>
        <View style={SENTENCE}>
          <Text
            role="heading"
            heading={1}
            ref={headingRef}
            testID={EXPLORE_TEST_IDS.resultsSentence}
          >
            {presentScopeSentence(data, t)}
          </Text>
        </View>
        <Text role="meta" tone="secondary">
          {presentSortLine(data.filters.sort, t)}
        </Text>
      </View>
      {sortable ? (
        <View style={HEAD_SORTS}>
          <ExploreSortChips data={data} />
        </View>
      ) : null}
    </>
  );
}
