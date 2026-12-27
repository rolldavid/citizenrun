import type { JSX } from 'react';
import { View } from 'react-native';
import type { DimensionValue, ViewStyle } from 'react-native';

import { Screen } from '@/ui/components/screen';
import { Skeleton } from '@/ui/components/skeleton';
import { useBreakpoint } from '@/ui/shells/use-breakpoint';
import { size, space } from '@/ui/tokens';

import { THREAD_COLUMN } from './thread-column';
import { useMessagePanes } from './use-message-panes';

/** A bubble that is still loading: how much of the thread's width it takes, and whose side it is on. */
type Block = { share: DimensionValue; yours: boolean };

/** The four bubbles a loading thread stands in for, theirs first. */
const THREAD_BLOCKS: readonly Block[] = [
  { share: '60%', yours: false },
  { share: '45%', yours: true },
  { share: '70%', yours: false },
  { share: '40%', yours: true },
];
/** The two bubbles an older page stands in for while it loads. */
const OLDER_BLOCKS: readonly Block[] = [
  { share: '60%', yours: false },
  { share: '45%', yours: true },
];

const BLOCKS: ViewStyle = { gap: space.x2 };
const THREAD: ViewStyle = { ...THREAD_COLUMN, paddingTop: space.x4 };
const OLDER: ViewStyle = { ...THREAD_COLUMN, paddingVertical: space.x2 };
const PERSON: ViewStyle = { flexDirection: 'row', alignItems: 'center', gap: space.x3 };
// The name's bar is as wide as a short name: a share of the bar's middle.
const NAME: ViewStyle = { width: '40%' };

/** Out of a screen reader's way: every loading block after the first, which says nothing new. */
const QUIET = {
  'aria-hidden': true,
  accessibilityElementsHidden: true,
  importantForAccessibility: 'no-hide-descendants',
} as const;

/** Bubble-shaped blocks, each at its side. They pulse as one group. */
function Blocks({ blocks }: { blocks: readonly Block[] }): JSX.Element {
  return (
    <View style={BLOCKS}>
      {blocks.map((block, at) => (
        <View
          // The blocks of one list never change places.
          key={at}
          style={{ width: block.share, alignSelf: block.yours ? 'flex-end' : 'flex-start' }}
          {...(at === 0 ? {} : QUIET)}
        >
          <Skeleton shape="block" width="full" height={size.target} />
        </View>
      ))}
    </View>
  );
}

/**
 * A thread that is loading: the bar with a round block and a line where the other member's avatar
 * and name will stand, and four bubble-shaped blocks at alternating sides. No spinner.
 */
export function ThreadSkeleton({ onBack }: { onBack: (() => void) | null }): JSX.Element {
  const panes = useMessagePanes();
  return (
    <Screen
      width={panes === null ? 'column' : 'full'}
      appBar={{
        variant: 'screen',
        title: null,
        onBack,
        besidePane: panes !== null,
        center: (
          <View style={PERSON} {...QUIET}>
            <Skeleton shape="circle" />
            <View style={NAME}>
              <Skeleton shape="line" />
            </View>
          </View>
        ),
      }}
      testID="messages.thread-screen"
    >
      <View style={THREAD} testID="messages.thread-loading">
        <Blocks blocks={THREAD_BLOCKS} />
      </View>
    </Screen>
  );
}

/** Two bubble-shaped blocks above the oldest message, while an older page loads. */
export function OlderMessagesSkeleton(): JSX.Element {
  const layout = useBreakpoint();
  return (
    <View style={[OLDER, { paddingHorizontal: layout.gutter }]} testID="messages.older-loading">
      <Blocks blocks={OLDER_BLOCKS} />
    </View>
  );
}
