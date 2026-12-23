import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';
import { Path, Svg } from 'react-native-svg';

import { useTheme } from '@/ui/theme';
import { level, radius, size } from '@/ui/tokens';
import type { LevelId } from '@/ui/tokens';

export type LevelMarkProps = {
  level: LevelId;
  /** 'row' (default): beside an office or in the level control. 'heading': at the head of a group. */
  size?: 'row' | 'heading';
  /** The level's word, where it is not printed beside the mark. Without it the mark is hidden from screen readers. */
  label?: string;
};

/** A number of the path data, to a thousandth of a grid unit. */
function n(value: number): string {
  return String(Math.round(value * 1000) / 1000);
}

/** A rounded rectangle as path data, on the 24-unit grid. */
function box(x: number, y: number, w: number, h: number, r: number): string {
  const across = n(w - 2 * r);
  const down = n(h - 2 * r);
  const c = n(r);
  return (
    `M${n(x + r)} ${n(y)}h${across}a${c} ${c} 0 0 1 ${c} ${c}v${down}a${c} ${c} 0 0 1-${c} ${c}` +
    `h-${across}a${c} ${c} 0 0 1-${c}-${c}v-${down}a${c} ${c} 0 0 1 ${c}-${c}z`
  );
}

/**
 * The five level glyphs, one color, on the issue icons' 24-unit grid. Five silhouettes: a dome
 * (round), a pediment (pointed), four squares, three buildings (stepped) and a hexagon.
 */
export const LEVEL_GLYPHS: Readonly<Record<LevelId, { d: string; rule: 'nonzero' | 'evenodd' }>> = {
  federal: {
    d:
      box(3, 18.4, 18, 2.8, 1.4) +
      box(6, 14.4, 12, 2.8, 0.8) +
      'M6.5 13.2a5.5 5.5 0 0 1 11 0z' +
      box(11.1, 3, 1.8, 4.6, 0.9),
    rule: 'nonzero',
  },
  state: {
    d:
      'M12 2.8 21.2 8.6a.5.5 0 0 1-.27.92H3.07a.5.5 0 0 1-.27-.92z' +
      box(5, 10.8, 2.6, 6.4, 0.6) +
      box(10.7, 10.8, 2.6, 6.4, 0.6) +
      box(16.4, 10.8, 2.6, 6.4, 0.6) +
      box(3, 18.4, 18, 2.8, 1.4),
    rule: 'nonzero',
  },
  county: {
    d:
      box(3.2, 3.2, 8, 8, 2.2) +
      box(12.8, 3.2, 8, 8, 2.2) +
      box(3.2, 12.8, 8, 8, 2.2) +
      box(12.8, 12.8, 8, 8, 2.2),
    rule: 'nonzero',
  },
  local: {
    d:
      box(2.8, 11, 5.6, 10.2, 1.2) + box(9.2, 3.6, 5.6, 17.6, 1.2) + box(15.6, 7.6, 5.6, 13.6, 1.2),
    rule: 'nonzero',
  },
  special: {
    d:
      'M12 2.3 20.4 7.15v9.7L12 21.7 3.6 16.85v-9.7z' +
      'M12 8.8a3.2 3.2 0 1 0 0 6.4 3.2 3.2 0 0 0 0-6.4z',
    rule: 'evenodd',
  },
};

/** The glyph alone, in the color given: the level control and the key draw it on their own tiles. */
export function LevelGlyph({
  level: id,
  px,
  color,
}: {
  level: LevelId;
  px: number;
  color: string;
}): JSX.Element {
  const glyph = LEVEL_GLYPHS[id];
  return (
    <Svg width={px} height={px} viewBox="0 0 24 24">
      <Path d={glyph.d} fill={color} fillRule={glyph.rule} />
    </Svg>
  );
}

/**
 * The mark of a level of government: the level's tint with its glyph in the level's color. The
 * level's word stands beside it, or is its accessible name: a level is never shown by color alone.
 */
export function LevelMark({
  level: id,
  size: sizeName = 'row',
  label,
}: LevelMarkProps): JSX.Element {
  const theme = useTheme();
  const light = theme.name === 'light';
  const side = size.levelMark[sizeName];
  const tile: ViewStyle = {
    width: side,
    height: side,
    borderRadius: radius.small,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: light ? level[id].tintLight : level[id].tintDark,
  };
  const glyph = (
    <LevelGlyph
      level={id}
      px={size.levelGlyph[sizeName]}
      color={light ? level[id].light : level[id].dark}
    />
  );
  if (label === undefined) {
    return (
      <View
        style={tile}
        aria-hidden={true}
        accessibilityElementsHidden={true}
        importantForAccessibility="no-hide-descendants"
      >
        {glyph}
      </View>
    );
  }
  return (
    <View style={tile} accessible={true} role="img" aria-label={label}>
      {glyph}
    </View>
  );
}
