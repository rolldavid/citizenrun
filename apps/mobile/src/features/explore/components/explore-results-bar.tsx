import type { JSX, RefObject } from 'react';
import { View } from 'react-native';
import type { TextInstance, ViewStyle } from 'react-native';

import { Icon } from '@/ui/components/icon';
import { SegmentedControl } from '@/ui/components/segmented-control';
import { Text } from '@/ui/components/text';
import type { TextTone } from '@/ui/components/text';
import { useTight } from '@/ui/shells/use-tight';
import { rule, size } from '@/ui/tokens';

import type { ExploreReadyData } from '../view-models/explore.types';

import { EXPLORE_TEST_IDS } from './explore-test-ids';
import { presentResultsHead } from './present-explore';
import { useExploreT } from './use-explore-t';

// At least a target high; the sentence wraps at large text and the line grows with it.
const LINE: ViewStyle = { minHeight: size.target, justifyContent: 'center' };
/** What a screen reader reads and the eye does not: one point, cut. */
export const UNSEEN: ViewStyle = {
  position: 'absolute',
  width: rule.hairline,
  height: rule.hairline,
  overflow: 'hidden',
};

/** The screen's level 1 heading, for a screen reader: where the offices are, and how many. */
export function ExploreHeading({
  data,
  headingRef,
  place = null,
}: {
  data: ExploreReadyData;
  /** The screen moves focus to it. */
  headingRef: RefObject<TextInstance | null>;
  /** The place chosen on the map, which the heading then names. */
  place?: string | null;
}): JSX.Element {
  const { t, locale } = useExploreT();
  const { title, count } = presentResultsHead(data, t, locale, place);
  return (
    <View style={UNSEEN} pointerEvents="none">
      <Text role="label" heading={1} ref={headingRef} testID={EXPLORE_TEST_IDS.resultsSentence}>
        {title}
        {count}
      </Text>
    </View>
  );
}

/**
 * A phone's switch between the grid and the map; nothing where this device cannot draw the map.
 * `short`, and a narrow window at a large text size, draw the icons alone: their words are then the
 * names a screen reader says.
 */
export function ExploreModeSwitch({
  data,
  short = false,
}: {
  data: ExploreReadyData;
  short?: boolean;
}): JSX.Element | null {
  const { t } = useExploreT();
  const tight = useTight();
  if (data.map.status === 'unsupported') return null;
  const pick = (mode: string): void => {
    if (mode === 'grid' || mode === 'map') data.onModeChange(mode);
  };
  const face = (icon: 'grid' | 'map') =>
    short || tight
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

/**
 * The line the list begins with: where its offices are, and how many. It scrolls with them, as the
 * heading of each later part does, and the screen's own heading says it to a screen reader. Null where
 * there is nothing to say.
 */
export function ExploreResultsLine({ data }: { data: ExploreReadyData }): JSX.Element | null {
  const { t, locale } = useExploreT();
  const { title, count, isSeen } = presentResultsHead(data, t, locale);
  if (!isSeen) return null;
  return (
    <View style={LINE} testID={EXPLORE_TEST_IDS.resultsLine}>
      <Text role="label" hidden={true}>
        {title}
        {count === null ? null : (
          <Text role="label" tone="secondary">
            {count}
          </Text>
        )}
      </Text>
    </View>
  );
}
