import { ThumbnailCanvas, buildOfficeThumb, canvasColorsFrom } from '@citizenrun/cards';
import type { OfficeSummary, TFunction } from '@citizenrun/shared';
import { useMemo } from 'react';
import type { JSX } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';
import Animated from 'react-native-reanimated';

import { useOfficeNow } from '@/lib/filing-clock';
import { elevationStyle } from '@/ui/elevation';
import { useFontsReady } from '@/ui/fonts';
import { useFade } from '@/ui/motion';
import { useTheme } from '@/ui/theme';
import { color, issue, radius, space } from '@/ui/tokens';

import { COUNTRY } from './layout';
import { COUNTRY_SCALE, COUNTRY_SIZE, CountryMap, StillAt } from './map';
import type { Box, View as Camera } from './story';

const COVER: ViewStyle = { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 };

export type HeroOfficeProps = {
  /** Null until one is there, and where there is none: the map stands alone. */
  office: OfficeSummary | null;
  box: Box | null;
};

/** One real office of today's list as Explore draws it, on the map of the first screen. */
export function HeroOffice({ office, box }: HeroOfficeProps): JSX.Element | null {
  const theme = useTheme();
  const { t, i18n } = useTranslation('cards');
  const shown = useMemo(() => (office === null ? [] : [office]), [office]);
  const now = useOfficeNow(shown);
  const isReady = useFontsReady() && office !== null && box !== null;
  const fade = useFade(isReady);
  const colors = useMemo(
    () => canvasColorsFrom(theme.name, theme.color, issue, color.light),
    [theme],
  );
  const model = useMemo(
    () =>
      office === null
        ? null
        : buildOfficeThumb(
            { office, featuredPerson: office.featuredOfficeholder, lastResult: null },
            t as unknown as TFunction,
            { locale: i18n.language, now },
          ),
    [office, now, t, i18n.language],
  );
  if (!isReady || model === null) return null;
  return (
    <Animated.View
      style={[
        elevationStyle(theme.name, 'overlay'),
        {
          position: 'absolute',
          left: box.x,
          top: box.y,
          width: box.w,
          height: box.h,
          borderRadius: radius.card,
          overflow: 'hidden',
        },
        fade,
      ]}
    >
      <ThumbnailCanvas model={model} colors={colors} width={box.w} />
    </Animated.View>
  );
}

/**
 * The hero's picture where nothing moves: the country in white, and the office on it. Without a view
 * it is the office alone: the country comes with the scene.
 */
export function StillHero({
  view,
  ...office
}: { view: Camera | null } & HeroOfficeProps): JSX.Element {
  return (
    <>
      {view === null ? null : (
        <StillAt x={view.x} y={view.y} scale={view.zoom / COUNTRY_SCALE} side={COUNTRY_SIZE}>
          <CountryMap onHero />
        </StillAt>
      )}
      <HeroOffice {...office} />
    </>
  );
}

/** The country at the foot of the last words, as large as a window of this size takes it whole. */
export function EndPicture({ width, height }: { width: number; height: number }): JSX.Element {
  const zoom = Math.min((1.16 * width) / COUNTRY.width, (0.4 * height) / COUNTRY.height);
  return (
    <View
      style={COVER}
      pointerEvents="none"
      aria-hidden={true}
      accessibilityElementsHidden={true}
      importantForAccessibility="no-hide-descendants"
    >
      <StillAt
        x={width / 2 + (COUNTRY.homeX + 40) * zoom}
        y={height - (COUNTRY.homeY - COUNTRY.foot) * zoom - space.x4}
        scale={zoom / COUNTRY_SCALE}
        side={COUNTRY_SIZE}
      >
        <CountryMap onHero />
      </StillAt>
    </View>
  );
}
