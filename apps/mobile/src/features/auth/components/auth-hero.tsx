import type { JSX, ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { GradientSurface } from '@/ui/components/gradient-surface';
import { Lockup } from '@/ui/components/lockup';
import { Text } from '@/ui/components/text';
import { useBreakpoint } from '@/ui/shells/use-breakpoint';
import { useTheme } from '@/ui/theme';
import { radius, size, space } from '@/ui/tokens';

import { AUTH_NAMESPACES } from './auth-translation';

/** The room between the half's panel and the window's edges. */
export const HALF_EDGE = space.x4;
const PANEL_SIDE = space.x8 + space.x2;
/** Three tiles stand in the panel's foot, a step apart, no wider than a feed column together. */
const TILES = 3;
const TILE_GAP = space.x3;
const TILE_RATIO = 5 / 4;
/** What the panel holds besides its tiles, at the default text size: a shorter one leaves them out. */
const WORDS_ROOM = 7 * space.x12;

// The gradient rounds two corners by itself; the panel stands free, so it cuts all four.
const ROUND: ViewStyle = { borderRadius: radius.hero, overflow: 'hidden' };
const WORDS: ViewStyle = { maxWidth: size.dialogMax, gap: space.x3 };
const PANEL: ViewStyle = {
  paddingHorizontal: PANEL_SIDE,
  paddingVertical: space.x8,
  justifyContent: 'space-between',
  gap: space.x6,
};
const BAND: ViewStyle = {
  paddingTop: space.x4,
  paddingBottom: space.x8,
  paddingHorizontal: space.x6,
  gap: space.x8,
};
// The headline has the whole band; only the line under it keeps to a reading width.
const BAND_WORDS: ViewStyle = { gap: space.x2 };
const BAND_LINE: ViewStyle = { maxWidth: size.dialogMax };

/** How wide each of the three tiles in the foot of a half is, for the half's own width. */
export function heroTileWidth(halfWidth: number): number {
  const room = Math.min(size.feedColumn, halfWidth - HALF_EDGE - 2 * PANEL_SIDE);
  return Math.max(0, Math.floor((room - (TILES - 1) * TILE_GAP) / TILES));
}

/**
 * The left half of sign-in and of every sign-up step on a wide window: one gradient panel with the
 * lockup, the headline and its line, and the tiles it is given in its foot. The headline is a
 * picture's caption, not the page's heading: each step has its own.
 */
export function AuthHeroHalf({ tiles = null }: { tiles?: ReactNode }): JSX.Element {
  const { t } = useTranslation(AUTH_NAMESPACES);
  const layout = useBreakpoint();
  const insets = useSafeAreaInsets();
  const scale = Math.max(layout.fontScale, useTheme().textScale);
  const height = Math.max(0, layout.freeHeight - insets.top - insets.bottom - 2 * HALF_EDGE);
  const tileHeight = heroTileWidth(layout.width / 2) * TILE_RATIO;
  const hasRoom = height >= WORDS_ROOM * scale + tileHeight;
  return (
    <View style={ROUND} testID="auth.hero-half">
      <GradientSurface gradient="hero" glows={['coral', 'sky']} radius="hero">
        <View style={[PANEL, { minHeight: height }]}>
          <Lockup form="full" capHeight={size.wordmarkCap.rail} />
          <View style={WORDS}>
            <Text role="displayHero" tone="onHero">
              {t('feed:landing.title')}
            </Text>
            <Text role="body" tone="onHeroSecondary">
              {t('auth:welcome.body')}
            </Text>
          </View>
          {/* The foot keeps its height with or without tiles, so the words never move when they come. */}
          <View style={hasRoom ? { height: tileHeight } : null}>{hasRoom ? tiles : null}</View>
        </View>
      </GradientSurface>
    </View>
  );
}

/** The same words as a band at the top of the first step, where a window has one column. */
export function AuthHeroBand(): JSX.Element {
  const { t } = useTranslation(AUTH_NAMESPACES);
  return (
    <View style={ROUND} testID="auth.hero-band">
      <GradientSurface gradient="hero" glows={['coral', 'sky']} radius="hero">
        <View style={BAND}>
          <Lockup form="full" capHeight={size.wordmarkCap.rail} />
          <View style={BAND_WORDS}>
            <Text role="display" tone="onHero">
              {t('feed:landing.title')}
            </Text>
            <View style={BAND_LINE}>
              <Text role="body" tone="onHeroSecondary">
                {t('auth:welcome.body')}
              </Text>
            </View>
          </View>
        </View>
      </GradientSurface>
    </View>
  );
}
