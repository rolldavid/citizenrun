import {
  ThumbnailCanvas,
  buildOfficeThumb,
  canvasColorsFrom,
  runAgainstAltText,
} from '@citizenrun/cards';
import type { RunAgainstData } from '@citizenrun/cards';
import type { OfficeSummary, TFunction } from '@citizenrun/shared';
import { useEffect, useMemo, useState } from 'react';
import type { JSX } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';
import Animated from 'react-native-reanimated';

import { useNow } from '@/lib/now';
import { useFontsReady } from '@/ui/fonts';
import { useFade } from '@/ui/motion';
import { useBreakpoint } from '@/ui/shells/use-breakpoint';
import { useTheme } from '@/ui/theme';
import { color, issue, radius, space } from '@/ui/tokens';

import { heroTileWidth } from './auth-hero';

const ROW: ViewStyle = { flexDirection: 'row', gap: space.x3 };
const TILE: ViewStyle = { borderRadius: radius.card, overflow: 'hidden' };

function dataOf(office: OfficeSummary): RunAgainstData {
  // An office that comes from a list has no stage result with it.
  return { office, featuredPerson: office.featuredOfficeholder, lastResult: null };
}

/**
 * Real offices whose filing closes soon, as the grid draws them, in the foot of the sign-in
 * half. They are pictures and not links: a person who is signing up is not led away from it, and
 * the first Tab reaches the step. Nothing stands in for an office that did not come.
 */
export function HeroOffices({
  offices,
}: {
  offices: readonly OfficeSummary[];
}): JSX.Element | null {
  const { t, i18n } = useTranslation(['cards', 'common']);
  // The typed t accepts catalog keys only; the presenters pass each key as a plain string.
  const words = t as unknown as TFunction;
  const theme = useTheme();
  const now = useNow();
  const layout = useBreakpoint();
  // The words of a tile are measured with the app's own fonts.
  const ready = useFontsReady();
  // Drawn clear first, so the fade has somewhere to come from.
  const [arrived, setArrived] = useState(false);
  useEffect(() => {
    if (!ready) return undefined;
    const frame = requestAnimationFrame(() => {
      setArrived(true);
    });
    return () => {
      cancelAnimationFrame(frame);
    };
  }, [ready]);
  const fade = useFade(arrived);
  const colors = useMemo(
    () => canvasColorsFrom(theme.name, theme.color, issue, color.light),
    [theme],
  );
  const width = heroTileWidth(layout.width / 2);
  const locale = i18n.language;
  const tiles = useMemo(
    () =>
      ready
        ? offices.map((office) => {
            const ctx = { locale, now };
            return {
              id: office.id,
              model: buildOfficeThumb(dataOf(office), words, ctx),
              alt: runAgainstAltText(dataOf(office), words, ctx),
            };
          })
        : [],
    [ready, offices, words, locale, now],
  );
  if (tiles.length === 0) {
    return null;
  }
  return (
    <Animated.View style={[ROW, fade]}>
      {tiles.map((tile) => (
        <View key={tile.id} style={TILE} accessible={true} role="img" aria-label={tile.alt}>
          <View
            aria-hidden={true}
            accessibilityElementsHidden={true}
            importantForAccessibility="no-hide-descendants"
          >
            <ThumbnailCanvas model={tile.model} colors={colors} width={width} />
          </View>
        </View>
      ))}
    </Animated.View>
  );
}
