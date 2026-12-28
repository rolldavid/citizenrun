import type { OfficeSummary } from '@citizenrun/shared';
import { Suspense, lazy, useState } from 'react';
import type { ComponentType, JSX } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';
import Animated from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { GradientSurface } from '@/ui/components/gradient-surface';
import { Lockup } from '@/ui/components/lockup';
import { Text } from '@/ui/components/text';
import { useFade, useReducedMotion } from '@/ui/motion';
import { useBreakpoint } from '@/ui/shells/use-breakpoint';
import { useTheme } from '@/ui/theme';
import { radius, size, space } from '@/ui/tokens';

import {
  BAND_SIDE,
  HALF_EDGE,
  HERO_PICTURES,
  PANEL_FOOT,
  PANEL_SIDE,
  PICTURES_OVER,
  PICTURE_RATIO,
  WORDS_HEIGHT,
  bandTile,
  heroColumnWidth,
  heroPictureWidth,
  stepTop,
} from './auth-layout';
import type { BandTile, SignUpStep } from './auth-layout';
import { AUTH_NAMESPACES } from './auth-translation';
import type { AuthT } from './auth-translation';

// The pictures' drawing code is asked for only where a window has the room to show them, and
// sign-in goes on without them where it does not come.
type Pictures = {
  default: ComponentType<{ offices: readonly OfficeSummary[]; tile: BandTile }>;
};
const HeroOffices = lazy(() =>
  import('./hero-offices').then(
    (module): Pictures => ({ default: module.HeroOffices }),
    (): Pictures => ({ default: () => null }),
  ),
);

// The gradient rounds two corners by itself; the panel stands free, so it cuts all four.
const ROUND: ViewStyle = { borderRadius: radius.hero, overflow: 'hidden' };
const COLUMN: ViewStyle = { alignSelf: 'center' };
const WORDS: ViewStyle = { gap: space.x3 };
const LINE: ViewStyle = { maxWidth: size.feedColumn };
const PICTURES: ViewStyle = { marginTop: PICTURES_OVER };
const MARK: ViewStyle = { position: 'absolute', left: 0, top: 0 };
const BAND: ViewStyle = {
  paddingTop: space.x4,
  paddingBottom: space.x6,
  paddingHorizontal: BAND_SIDE,
  flexGrow: 1,
};
const GROW: ViewStyle = { flexGrow: 1 };
/** What the band has to spare. It keeps a gap when that is nothing. */
const SPARE: ViewStyle = { flexGrow: 1, flexBasis: space.x6 };
/** The tiles' place: from edge to edge of the band, and cut at its height while they leave. */
const IN_SPARE: ViewStyle = {
  position: 'absolute',
  top: 0,
  bottom: 0,
  left: -BAND_SIDE,
  right: -BAND_SIDE,
  overflow: 'hidden',
  alignItems: 'center',
  justifyContent: 'center',
};
const BAND_WORDS: ViewStyle = { gap: space.x2 };
const NO_OFFICES: readonly OfficeSummary[] = [];
/** A column narrower than this holds the headline in the smaller of its two sizes. */
const WIDE_COLUMN = size.landing.text;

/** The headline and its line for a step: what the step is for, in the place that stays. */
function wordsOf(step: SignUpStep, t: AuthT): { title: string; line: string } {
  switch (step) {
    case 1:
      return { title: t('feed:landing.title'), line: t('auth:welcome.body') };
    case 2:
      return { title: t('auth:hero.photo.title'), line: t('auth:hero.photo.line') };
    case 3:
      return { title: t('auth:hero.handle.title'), line: t('auth:hero.handle.line') };
    case 4:
      return { title: t('auth:hero.issues.title'), line: t('auth:hero.issues.line') };
    case 5:
      return { title: t('auth:hero.location.title'), line: t('auth:hero.location.line') };
  }
}

/**
 * The left half of sign-in and of every sign-up step on a wide window: one gradient panel with the
 * lockup at its top and, in one column, a headline, its line and three offices. The headline starts
 * on the line the step's own heading starts on. It is a picture's caption, not the page's heading:
 * each step has its own.
 */
export function AuthHeroHalf({
  step = 1,
  offices,
}: {
  step?: SignUpStep;
  /** Null while they are on their way: their place is kept. */
  offices: readonly OfficeSummary[] | null;
}): JSX.Element {
  const { t } = useTranslation(AUTH_NAMESPACES);
  const layout = useBreakpoint();
  const insets = useSafeAreaInsets();
  const scale = Math.max(layout.fontScale, useTheme().textScale);
  const height = Math.max(0, layout.freeHeight - insets.top - insets.bottom - 2 * HALF_EDGE);
  const half = layout.width / 2;
  const column = heroColumnWidth(half);
  const top = stepTop(layout.freeHeight) - insets.top - HALF_EDGE;
  const words = WORDS_HEIGHT * scale;
  const width = heroPictureWidth(half);
  const tile: BandTile = { kind: 'canvas', width, height: width * PICTURE_RATIO };
  const hasRoom = height >= top + words + PICTURES_OVER + tile.height + PANEL_FOOT;
  const { title, line } = wordsOf(step, t);
  return (
    <View style={ROUND} testID="auth.hero-half">
      <GradientSurface gradient="hero" glows={['coral', 'sky']} radius="hero">
        <View
          style={{ minHeight: height, paddingHorizontal: PANEL_SIDE, paddingBottom: PANEL_FOOT }}
        >
          <View style={[COLUMN, { width: column, paddingTop: top }]}>
            <View style={[MARK, { top: PANEL_FOOT }]}>
              <Lockup form="full" capHeight={size.wordmarkCap.rail} />
            </View>
            {/* As tall as two lines and two lines, so the offices stand still while the words change. */}
            <View style={[WORDS, { minHeight: words }]}>
              <Text role={column < WIDE_COLUMN ? 'displayHeroMedium' : 'displayHero'} tone="onHero">
                {title}
              </Text>
              <Text role="body" tone="onHeroSecondary">
                {line}
              </Text>
            </View>
            {hasRoom && offices !== null ? (
              <View style={PICTURES}>
                <Suspense fallback={null}>
                  <HeroOffices offices={offices.slice(0, HERO_PICTURES)} tile={tile} />
                </Suspense>
              </View>
            ) : null}
          </View>
        </View>
      </GradientSurface>
    </View>
  );
}

/**
 * The same words as a band at the top of the first step, where a window has one column. It takes the
 * height the form leaves, and where that is enough the three offices stand between the lockup and
 * the words. They are drawn over that room and take none, so nothing else moves when they come, and
 * when a keyboard or a refusal needs the room they fade where they stand.
 */
export function AuthHeroBand({
  offices,
  onRoom,
}: {
  /** Null while they are on their way: their place is kept. */
  offices: readonly OfficeSummary[] | null;
  /** The offices have room here: called before they are drawn, and again at every change of size. */
  onRoom: () => void;
}): JSX.Element {
  const { t } = useTranslation(AUTH_NAMESPACES);
  const { title, line } = wordsOf(1, t);
  const layout = useBreakpoint();
  const scale = Math.max(layout.fontScale, useTheme().textScale);
  const compact = layout.breakpoint === 'compact';
  // The last size that had room is kept, so the tiles leave as they were.
  const [tiles, setTiles] = useState<{ tile: BandTile; fit: boolean } | null>(null);
  const shown = tiles?.fit === true;
  const shownOffices = tiles?.tile.kind === 'drawing' ? NO_OFFICES : offices;
  const fade = useFade(shown, useReducedMotion() ? 0 : undefined);
  return (
    <View style={[ROUND, GROW]} testID="auth.hero-band">
      <GradientSurface gradient="hero" glows={['coral', 'sky']} radius="hero" grows={true}>
        <View style={BAND}>
          <Lockup form="full" capHeight={size.wordmarkCap.appBar} />
          <View
            style={SPARE}
            onLayout={(event) => {
              const { width, height } = event.nativeEvent.layout;
              const tile = bandTile(width, height, compact, scale);
              // Drawings need no office to be read.
              if (tile !== null && tile.kind !== 'drawing') onRoom();
              setTiles((last) => {
                // Offices that a keyboard sends away leave their place empty while a person types.
                const fits =
                  tile !== null &&
                  (tile.kind !== 'drawing' || last === null || last.tile.kind === 'drawing');
                return fits ? { tile, fit: true } : last === null ? null : { ...last, fit: false };
              });
            }}
            testID="auth.hero-spare"
          >
            {shownOffices === null || tiles === null ? null : (
              <Animated.View
                style={[IN_SPARE, fade]}
                aria-hidden={!shown}
                accessibilityElementsHidden={!shown}
                importantForAccessibility={shown ? 'auto' : 'no-hide-descendants'}
              >
                <Suspense fallback={null}>
                  <HeroOffices offices={shownOffices.slice(0, HERO_PICTURES)} tile={tiles.tile} />
                </Suspense>
              </Animated.View>
            )}
          </View>
          <View style={BAND_WORDS}>
            <Text role={compact ? 'display' : 'displayHeroMedium'} tone="onHero">
              {title}
            </Text>
            <View style={LINE}>
              <Text role="body" tone="onHeroSecondary">
                {line}
              </Text>
            </View>
          </View>
        </View>
      </GradientSurface>
    </View>
  );
}
