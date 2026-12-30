import { COUNTED_DAYS } from '@citizenrun/shared/pages/filing-words';
import { useEffect, useState } from 'react';
import type { JSX, ReactNode } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';
import Animated from 'react-native-reanimated';

import { useDip, useOncePerItem } from '@/ui/motion';
import { space } from '@/ui/tokens';

import { DeadlineRing } from './deadline-ring';
import { Flag } from './flag';
import { GroupCard } from './group-card';
import { ProgressCardFrame } from './progress-card';
import { Text } from './text';

export type DeadlineBlockProps = {
  /** Where filing stands. `closes`: a closing day is known, and not whether filing is open. */
  state: 'unknown' | 'not_open' | 'closes' | 'open' | 'closed';
  /** Open: the days until the window closes, in the jurisdiction's zone. */
  daysLeft: number | null;
  /** "Filing closes in 12 days"; "Filing opens in 9 days"; "Closes Fri, Nov 27."; "Filing closed". */
  headline: string;
  /** "5 days to file": takes the headline's place when open with seven days left or fewer. */
  flagLabel: string | null;
  /** The closing date first, with a time only where a source states one. */
  lines: readonly string[];
  itemKey?: string;
  /** Whom to ask where the page has no day to give: a C-ElectionOfficeRow. */
  office?: ReactNode;
  testID: string;
};

/** The days left at which the headline becomes a flag. */
const FLAG_FROM_DAYS = 7;

const FLAG: ViewStyle = { alignSelf: 'flex-start', marginBottom: space.x2 };
const OFFICE: ViewStyle = { marginTop: space.x3 };

/**
 * C-DeadlineBlock: the filing deadline of an office on one card. An open window shows the ring; with
 * seven days left or fewer its headline is a flag, followed by the closing date, and one that closes
 * in more days than are counted has no ring. A window with no day to give says so in its lines, with
 * the office to ask under them. Nothing here ticks or converts a time, and only the ring's arc and the
 * flag's one dip move (MO-deadline-ring).
 */
export function DeadlineBlock({
  state,
  daysLeft,
  headline,
  flagLabel,
  lines,
  itemKey,
  office = null,
  testID,
}: DeadlineBlockProps): JSX.Element {
  const open = state === 'open';
  const flagged = open && daysLeft !== null && daysLeft <= FLAG_FROM_DAYS && flagLabel !== null;
  const { shouldPlay, markPlayed } = useOncePerItem('ring', flagged ? itemKey : undefined);
  // Whether the flag dips is settled when the block is first drawn, as the ring's arc is.
  const [dips] = useState(shouldPlay);
  const [dipPlay, setDipPlay] = useState(false);
  const dip = useDip(dipPlay);

  useEffect(() => {
    if (dips) markPlayed();
  }, [dips, markPlayed]);
  useEffect(() => {
    if (!dips) return undefined;
    // The dip starts from a flag already drawn whole.
    const frame = requestAnimationFrame(() => {
      setDipPlay(true);
    });
    return () => {
      cancelAnimationFrame(frame);
    };
  }, [dips]);

  if (__DEV__ && open && daysLeft === null) {
    throw new Error('An open filing window needs its days left.');
  }

  // The last day has nothing left to count: its flag says it, and no ring stands beside a zero.
  const counted = open && daysLeft !== null && daysLeft > 0 && daysLeft <= COUNTED_DAYS;
  const words = (
    <>
      {flagged ? (
        <Animated.View style={[FLAG, dip]}>
          <Flag label={flagLabel} />
        </Animated.View>
      ) : (
        <Text role="heading">{headline}</Text>
      )}
      {lines.map((line, index) => (
        // The lines of a block never reorder, so a line's place is its key.
        <Text key={index} role="body">
          {line}
        </Text>
      ))}
    </>
  );

  const foot = office === null ? null : <View style={OFFICE}>{office}</View>;

  return (
    <View testID={testID}>
      {counted ? (
        <ProgressCardFrame
          ring={
            <DeadlineRing daysLeft={daysLeft} {...(itemKey === undefined ? {} : { itemKey })} />
          }
          foot={foot}
        >
          {words}
        </ProgressCardFrame>
      ) : (
        <GroupCard>
          {words}
          {foot}
        </GroupCard>
      )}
    </View>
  );
}
