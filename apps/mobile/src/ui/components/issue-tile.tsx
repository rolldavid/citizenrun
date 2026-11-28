import { IssueIconSvg } from '@citizenrun/cards';
import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { useTheme } from '@/ui/theme';
import { color, isIssueId, issue, radius, rule, size, space } from '@/ui/tokens';

import { useHoverGround } from './hover-ground';
import { Icon } from './icon';
import type { IconSize } from './icon';
import { useOnGradientSurface } from './pressable';

export type IssueTileProps = {
  issueId: string;
  /** 'tile' (default): for tight places. 'chip' and 'chipSmall': only inside C-IssueChip and C-Pill. */
  size?: 'tile' | 'chip' | 'chipSmall';
  /** A control rule round the tile; required on a hovered or pressed ground. */
  keyline?: boolean;
  /** The issue's name, where it is not printed beside the tile. Without it the tile is hidden from screen readers. */
  label?: string;
};

/** The side of the tile, its corner and the size of the icon in it. */
const SIZES: Readonly<
  Record<NonNullable<IssueTileProps['size']>, { side: number; corner: number; icon: IconSize }>
> = {
  tile: { side: size.issueTile, corner: radius.small, icon: 'small' },
  chip: { side: size.chipSmall, corner: radius.small, icon: 'medium' },
  // The round tile of a small chip and of a pill stands one step inside a small chip's height.
  chipSmall: { side: size.chipSmall - 2 * space.x1, corner: radius.full, icon: 'small' },
};

/**
 * C-IssueTile: an issue's tint with its icon in the issue's color, the only place an issue color
 * fills a shape. A rounded square, round only in a small chip or a pill, never without its icon.
 * On a gradient surface it takes its light-theme pair in both themes. An id this build does not
 * know draws a neutral tile with a keyline and the tag icon (PC6A-25).
 */
export function IssueTile({
  issueId,
  size: sizeName = 'tile',
  keyline = false,
  label,
}: IssueTileProps): JSX.Element {
  const theme = useTheme();
  const onHoverGround = useHoverGround();
  const onGradient = useOnGradientSurface();
  if (__DEV__ && onHoverGround && !keyline) {
    throw new Error('An issue tile on a hovered ground needs its keyline');
  }
  const { side, corner, icon } = SIZES[sizeName];
  const known = isIssueId(issueId) ? issueId : null;
  const light = onGradient || theme.name === 'light';
  const palette = onGradient ? color.light : theme.color;
  const outlined = keyline || known === null;
  const square: ViewStyle = {
    width: side,
    height: side,
    borderRadius: corner,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor:
      known === null ? palette.well : light ? issue[known].tintLight : issue[known].tintDark,
    ...(outlined ? { borderWidth: rule.control, borderColor: palette.rule } : {}),
  };
  const glyph =
    known !== null ? (
      <IssueIconSvg
        id={known}
        size={size.icon[icon]}
        fill={light ? issue[known].light : issue[known].dark}
      />
    ) : (
      <Icon name="tag" size={icon} tone={onGradient ? 'heroInk' : 'primary'} />
    );

  if (label === undefined) {
    return (
      <View
        style={square}
        aria-hidden={true}
        accessibilityElementsHidden={true}
        importantForAccessibility="no-hide-descendants"
      >
        {glyph}
      </View>
    );
  }
  // `accessible` makes the labelled tile one element for the phone's screen reader.
  return (
    <View style={square} accessible={true} role="img" aria-label={label}>
      {glyph}
    </View>
  );
}
