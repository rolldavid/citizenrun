import {
  ThumbnailCanvas,
  buildOfficeThumb,
  canvasColorsFrom,
  useStatePaths,
} from '@citizenrun/cards';
import type { OfficeSummary, TFunction } from '@citizenrun/shared';
import { useLayoutEffect, useMemo } from 'react';
import type { JSX } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { useOfficeNow } from '@/lib/filing-clock';
import { elevationStyle } from '@/ui/elevation';
import { useFontsReady } from '@/ui/fonts';
import { useTheme } from '@/ui/theme';
import { color, issue, radius, space } from '@/ui/tokens';

import { COUNTRY } from './layout';
import { COUNTRY_SCALE, COUNTRY_SIZE, CountryMap, StillAt } from './map';
import type { Quiet } from './quiet';
import type { Box, View as Camera } from './story';

const COVER: ViewStyle = { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 };

export type HeroOfficeProps = {
  /** Null until one is there, and where there is none: the map stands alone. */
  office: OfficeSummary | null;
  box: Box | null;
  /** Told, before it is painted, whether the card is drawn. */
  onDrawn?: (isDrawn: boolean) => void;
};

/**
 * One real office of today's list as Explore draws it, on the map of the first screen. Another card
 * stands in its place until it comes, so it does not fade in.
 */
export function HeroOffice({ office, box, onDrawn }: HeroOfficeProps): JSX.Element | null {
  const theme = useTheme();
  const { t, i18n } = useTranslation('cards');
  const shown = useMemo(() => (office === null ? [] : [office]), [office]);
  const now = useOfficeNow(shown);
  // It comes whole: in the app's faces, and with the shape of its state where it shows one.
  const hasShapes = useStatePaths(office !== null) !== null;
  const isReady = useFontsReady() && hasShapes && office !== null && box !== null;
  useLayoutEffect(() => {
    onDrawn?.(isReady);
  }, [isReady, onDrawn]);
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
    <View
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
      ]}
    >
      <ThumbnailCanvas model={model} colors={colors} width={box.w} />
    </View>
  );
}

/**
 * The hero's picture where nothing moves: the country in white, and the office on it. Without a view
 * it is the office alone: the country comes with the scene.
 */
export function StillHero({
  view,
  quiet,
  ...office
}: { view: Camera | null; quiet: Quiet | null } & HeroOfficeProps): JSX.Element {
  return (
    <>
      {view === null ? null : (
        <StillAt x={view.x} y={view.y} scale={view.zoom / COUNTRY_SCALE} side={COUNTRY_SIZE}>
          <CountryMap onHero quiet={quiet} />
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
