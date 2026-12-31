import { OfficeGlyphSvg } from '@citizenrun/cards';
import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import type { IconName } from '@/ui/icons';
import { useTheme } from '@/ui/theme';
import { OFFICE_FAMILY_TINT, OFFICE_ILLUSTRATION_FAMILY, color, radius, size } from '@/ui/tokens';

import { Icon } from './icon';
import type { IconSize } from './icon';
import { useOnGradientSurface } from './pressable';

export type OfficeTileProps = {
  /** The office type's illustration id; null where the caller has no office type. */
  illustration: string | null;
  /** Replaces the glyph with an interface icon: the two prompt cards only. */
  icon?: IconName;
  /** sm: tagged rows. md: headers and rows. lg: share cards and the map sheet. */
  size: 'sm' | 'md' | 'lg';
  /** It stands on a row that is tinted itself: the tile takes the plain ground. */
  onTint?: boolean;
  /** Default true without a label: hidden from screen readers. */
  decorative?: boolean;
  /** The accessible name of a tile that stands for its office by itself. */
  label?: string;
};

/** The interface icon nearest 60% of each tile. */
const ICON_SIZE: Readonly<Record<OfficeTileProps['size'], IconSize>> = {
  sm: 'small',
  md: 'medium',
  lg: 'standard',
};

const CENTERED: ViewStyle = { alignItems: 'center', justifyContent: 'center' };

/** The word color of each tint: what a glyph on it is drawn in. */
const ON_TINT = {
  tintBlue: 'onTintBlue',
  tintCoral: 'onTintCoral',
  tintViolet: 'onTintViolet',
} as const;

/**
 * C-OfficeTile: an office, always a rounded square. A tile in the tint of the office's family with
 * the office's one-color glyph in that tint's word color at 60% of its side; with neither a glyph
 * nor an icon it is the plain tile. The tint is decoration and is never coral, because red says
 * Run (D-909). It is never round, never takes an issue color and never holds the large drawing.
 */
export function OfficeTile({
  illustration,
  icon,
  size: sizeName,
  onTint = false,
  decorative,
  label,
}: OfficeTileProps): JSX.Element {
  const theme = useTheme();
  // On a gradient surface a tile stands on a white plate or pill, at its light pair in both themes.
  const palette = useOnGradientSurface() ? color.light : theme.color;
  const side = size.officeTile[sizeName];
  const family = illustration === null ? undefined : OFFICE_ILLUSTRATION_FAMILY[illustration];
  // An office with no drawing, or one this build has no family for, takes the blue tint.
  const tint = family === undefined ? 'tintBlue' : OFFICE_FAMILY_TINT[family];
  const ink = ON_TINT[tint];
  const tile: ViewStyle = {
    ...CENTERED,
    width: side,
    height: side,
    borderRadius: sizeName === 'lg' ? radius.tile : radius.small,
    backgroundColor: onTint ? palette.surface : palette[tint],
  };
  const mark =
    icon !== undefined ? (
      <Icon name={icon} size={ICON_SIZE[sizeName]} tone={ink} />
    ) : illustration === null ? null : (
      <OfficeGlyphSvg id={illustration} size={size.officeGlyph[sizeName]} fill={palette[ink]} />
    );

  // A tile with no name has nothing to say, whatever the caller asks.
  if (label === undefined || (decorative ?? false)) {
    return (
      <View
        style={tile}
        aria-hidden={true}
        accessibilityElementsHidden={true}
        importantForAccessibility="no-hide-descendants"
      >
        {mark}
      </View>
    );
  }
  // `accessible` makes the tile one element for the phone's screen reader.
  return (
    <View style={tile} accessible={true} role="img" aria-label={label}>
      {mark}
    </View>
  );
}
