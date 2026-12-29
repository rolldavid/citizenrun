import type { ExplorePhase } from '@citizenrun/shared';
import type { JSX, RefObject } from 'react';
import { View } from 'react-native';
import type { TextInstance, ViewStyle } from 'react-native';

import { Icon } from '@/ui/components/icon';
import { SegmentedControl } from '@/ui/components/segmented-control';
import { Text } from '@/ui/components/text';
import type { TextTone } from '@/ui/components/text';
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
  /** The part of the list being read, once its heading has gone up under this one. */
  reading?: ExplorePhase | null;
  /** On a phone: the switch between the grid and the map, unless this device cannot draw the map. */
  switches?: boolean;
};

/** The heading of the results: where the offices are, and how many. */
export function ExploreResultsHeading({
  data,
  headingRef,
  place = null,
  reading = null,
}: Omit<ExploreResultsBarProps, 'switches'>): JSX.Element {
  const { t, locale } = useExploreT();
  const { title, count } = presentResultsHead(data, t, locale, place, reading);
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

/**
 * A phone's switch between the grid and the map; nothing where this device cannot draw the map.
 * `short` draws the icons alone: their words are then the names a screen reader says.
 */
export function ExploreModeSwitch({
  data,
  short = false,
}: {
  data: ExploreReadyData;
  short?: boolean;
}): JSX.Element | null {
  const { t } = useExploreT();
  if (data.map.status === 'unsupported') return null;
  const pick = (mode: string): void => {
    if (mode === 'grid' || mode === 'map') data.onModeChange(mode);
  };
  const face = (icon: 'grid' | 'map') =>
    short
      ? { glyph: (tone: TextTone) => <Icon name={icon} size="medium" tone={tone} /> }
      : { icon };
  return (
    <SegmentedControl
      label={t('explore:mode.label')}
      value={data.mode}
      options={[
        { value: 'grid', label: t('explore:mode.grid'), ...face('grid') },
        { value: 'map', label: t('explore:mode.map'), ...face('map') },
      ]}
      onChange={pick}
      testID={EXPLORE_TEST_IDS.mode}
    />
  );
}

/** The line above the grid: the heading, and on a phone the switch between the grid and the map. */
export function ExploreResultsBar({
  data,
  headingRef,
  reading = null,
  switches = false,
}: ExploreResultsBarProps): JSX.Element {
  return (
    <View style={switches ? BAR_WITH_SWITCH : BAR}>
      <View style={SENTENCE}>
        <ExploreResultsHeading data={data} headingRef={headingRef} reading={reading} />
      </View>
      {switches ? <ExploreModeSwitch data={data} /> : null}
    </View>
  );
}
