import { formatNumber } from '@citizenrun/shared';
import type { JSX } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';

import { size } from '@/ui/tokens';

import { RingArc, ringShareOf } from './progress-ring';
import { Text } from './text';

export type DeadlineRingProps = {
  /** The days left to file: the arc is their share of thirty. */
  daysLeft: number;
  /** The side of the ring's box; default and smallest `size.deadlineRingMin`. */
  size?: number;
  /** Lets the arc draw once, the first time this item is seen. */
  itemKey?: string;
};

/** The days a whole ring stands for. */
const DAYS_AROUND = 30;

/**
 * C-DeadlineRing: the days left to file as a ring, their share of thirty drawn clockwise from
 * twelve o'clock in the ring gradient on a whole circle of the track color, with the count in its
 * center. The arc draws once per item (MO-deadline-ring); the count never moves and the ring never
 * changes color. It is decoration to a screen reader: the words beside it say the days.
 */
export function DeadlineRing({
  daysLeft,
  size: side = size.deadlineRingMin,
  itemKey,
}: DeadlineRingProps): JSX.Element {
  const { i18n } = useTranslation('common');
  if (__DEV__ && side < size.deadlineRingMin) {
    throw new Error('A deadline ring is never smaller than its smallest size.');
  }
  return (
    <View
      style={{ width: side, height: side }}
      aria-hidden={true}
      accessibilityElementsHidden={true}
      importantForAccessibility="no-hide-descendants"
    >
      <RingArc share={ringShareOf(daysLeft, DAYS_AROUND)} side={side} itemKey={itemKey}>
        <Text role="numeralTitle">{formatNumber(Math.max(daysLeft, 0), i18n.language)}</Text>
      </RingArc>
    </View>
  );
}
