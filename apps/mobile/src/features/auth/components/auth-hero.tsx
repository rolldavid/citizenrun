import type { OfficeSummary } from '@citizenrun/shared';
import { Suspense, lazy } from 'react';
import type { ComponentType, JSX } from 'react';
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

import {
  HALF_EDGE,
  HERO_PICTURES,
  PANEL_FOOT,
  PANEL_SIDE,
  PICTURES_OVER,
  PICTURE_RATIO,
  WORDS_HEIGHT,
  heroColumnWidth,
  heroPictureWidth,
  stepTop,
} from './auth-layout';
import type { SignUpStep } from './auth-layout';
import { AUTH_NAMESPACES } from './auth-translation';
import type { AuthT } from './auth-translation';

// The pictures' drawing code is asked for only where a window is wide enough to show them, and
// sign-in goes on without them where it does not come.
type Pictures = { default: ComponentType<{ offices: readonly OfficeSummary[] }> };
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
  paddingHorizontal: space.x6,
  gap: space.x6,
};
const BAND_WORDS: ViewStyle = { gap: space.x2 };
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
  const hasRoom =
    height >= top + words + PICTURES_OVER + heroPictureWidth(half) * PICTURE_RATIO + PANEL_FOOT;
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
                  <HeroOffices offices={offices.slice(0, HERO_PICTURES)} />
                </Suspense>
              </View>
            ) : null}
          </View>
        </View>
      </GradientSurface>
    </View>
  );
}

/** The same words as a band at the top of the first step, where a window has one column. */
export function AuthHeroBand(): JSX.Element {
  const { t } = useTranslation(AUTH_NAMESPACES);
  const { title, line } = wordsOf(1, t);
  return (
    <View style={ROUND} testID="auth.hero-band">
      <GradientSurface gradient="hero" glows={['coral', 'sky']} radius="hero">
        <View style={BAND}>
          <Lockup form="full" capHeight={size.wordmarkCap.appBar} />
          <View style={BAND_WORDS}>
            <Text role="display" tone="onHero">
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
