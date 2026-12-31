import { createContext, useContext } from 'react';
import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { useTheme } from '@/ui/theme';
import { radius, size, space } from '@/ui/tokens';
import type { ColorToken } from '@/ui/tokens';

import { Avatar } from './avatar';

export type AvatarStackProps = {
  /** The first two are drawn. */
  people: readonly {
    image: { key: string; url: string } | null;
    name: string | null;
    handle: string | null;
  }[];
};

/**
 * The ground a stack stands on, where that is not the page's: a row card tells the stack inside
 * it, so the gap round the front avatar is the card's own color. Internal to the design system.
 */
export const AvatarStackGroundContext = createContext<ColorToken | null>(null);

const SIDE = size.avatar.xs;
const STEP = SIDE - size.avatarStackOverlap;
const STACK: ViewStyle = { width: SIDE + STEP, height: SIDE };
const BACK: ViewStyle = { position: 'absolute', top: 0, left: STEP };
// The disc of the ground's color the front avatar stands in: it reaches the gap past the avatar
// on every side, and so cuts the gap out of the avatar behind.
const FRONT: ViewStyle = {
  position: 'absolute',
  top: -space.pip,
  left: -space.pip,
  padding: space.pip,
  borderRadius: radius.full,
};
const UNSEEN = {
  'aria-hidden': true,
  accessibilityElementsHidden: true,
  importantForAccessibility: 'no-hide-descendants',
} as const;

/**
 * C-AvatarStack: two people at once, for a notification that groups several. Two small round
 * avatars, the second behind the first and overlapped by it, with a gap of the ground's color
 * round the front one: a paper gap, never a ring. One person is that person's avatar alone, and
 * nobody is nothing. It never draws a third disc or a count. The names are printed beside it, so
 * it is hidden from screen readers.
 */
export function AvatarStack({ people }: AvatarStackProps): JSX.Element | null {
  const theme = useTheme();
  const ground = useContext(AvatarStackGroundContext) ?? 'bg';
  // On a tinted row a disc of letters takes the plain ground, so it stays a disc.
  const disc = ground === 'tintBlue' ? 'surface' : 'tint';
  const [front, back] = people;
  if (front === undefined) {
    return null;
  }
  if (back === undefined) {
    return (
      <View {...UNSEEN}>
        <Avatar
          size="xs"
          image={front.image}
          name={front.name}
          handle={front.handle}
          decorative={true}
          ground={disc}
        />
      </View>
    );
  }
  return (
    <View style={STACK} {...UNSEEN}>
      <View style={BACK}>
        <Avatar
          size="xs"
          image={back.image}
          name={back.name}
          handle={back.handle}
          decorative={true}
          ground={disc}
        />
      </View>
      <View style={[FRONT, { backgroundColor: theme.color[ground] }]}>
        <Avatar
          size="xs"
          image={front.image}
          name={front.name}
          handle={front.handle}
          decorative={true}
          ground={disc}
        />
      </View>
    </View>
  );
}
