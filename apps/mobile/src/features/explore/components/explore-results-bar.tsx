import type { JSX, RefObject } from 'react';
import { View } from 'react-native';
import type { TextInstance, ViewStyle } from 'react-native';

import { SegmentedControl } from '@/ui/components/segmented-control';
import { Text } from '@/ui/components/text';
import { size, space } from '@/ui/tokens';

import type { ExploreReadyData } from '../view-models/explore.types';

import { EXPLORE_TEST_IDS } from './explore-test-ids';
import { presentResultsHead } from './present-explore';
import { useExploreT } from './use-explore-t';

// At least a target high; the sentence wraps at large text and the bar grows with it.
const BAR: ViewStyle = {
  flexDirection: 'row',
  alignItems: 'center',
  gap: space.x3,
  minHeight: size.target,
};
// Under a phone's chips the switch keeps clear of them and of the grid.
const BAR_WITH_SWITCH: ViewStyle = { ...BAR, paddingTop: space.x3, paddingBottom: space.x2 };
const SENTENCE: ViewStyle = { flex: 1, minWidth: 0 };

export type ExploreResultsBarProps = {
  data: ExploreReadyData;
  /** The heading is the screen's level 1 heading; the screen moves focus to it. */
  headingRef: RefObject<TextInstance | null>;
  /** The place chosen on the map, which the heading then names. */
  place?: string | null;
  /** On a phone: the switch between the grid and the map, unless this device cannot draw the map. */
  switches?: boolean;
};

/** The heading of the results: where the offices are, and how many. */
export function ExploreResultsHeading({
  data,
  headingRef,
  place = null,
}: Omit<ExploreResultsBarProps, 'switches'>): JSX.Element {
  const { t, locale } = useExploreT();
  const { title, count } = presentResultsHead(data, t, locale, place);
  return (
    <Text role="label" heading={1} ref={headingRef} testID={EXPLORE_TEST_IDS.resultsSentence}>
      {title}
      {count === null ? null : (
        <Text role="label" tone="secondary">
          {count}
        </Text>
      )}
    </Text>
  );
}

/** The line above the grid: the heading, and on a phone the switch between the grid and the map. */
export function ExploreResultsBar({
  data,
  headingRef,
  switches = false,
}: ExploreResultsBarProps): JSX.Element {
  const { t } = useExploreT();
  const pick = (mode: string): void => {
    if (mode === 'grid' || mode === 'map') data.onModeChange(mode);
  };
  return (
    <View style={switches ? BAR_WITH_SWITCH : BAR}>
      <View style={SENTENCE}>
        <ExploreResultsHeading data={data} headingRef={headingRef} />
      </View>
      {!switches || data.map.status === 'unsupported' ? null : (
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
