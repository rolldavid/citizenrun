// MAP-hover: what is under the pointer, in C-Tooltip's look beside it (PC7B-45). Web only: phones
// never report a hover.
import type { JSX } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import type { ScreenPoint } from '@/platform/map';
import { Text } from '@/ui/components/text';
import { useTheme } from '@/ui/theme';
import { radius, size, space, z } from '@/ui/tokens';

import { useLevelWord } from '../level-words';
import type { HoverTarget } from '../use-map-controller';

export type HoverTooltipProps = {
  target: HoverTarget;
  /** The pointer, or the middle of the number under it, from the map's top-left corner. */
  point: ScreenPoint;
  /** How far the tooltip keeps from the point: the radius of the number it is about. */
  clear: number;
  /** The map's width, so the bubble opens toward the middle of it. */
  mapWidth: number;
  /** The map's height, so the bubble stands over a pointer near the map's foot. */
  mapHeight: number;
};

const BUBBLE: ViewStyle = {
  position: 'absolute',
  maxWidth: size.tooltipMax,
  borderRadius: radius.small,
  paddingVertical: space.x1,
  paddingHorizontal: space.x2,
  zIndex: z.popover,
};

export function HoverTooltip({
  target,
  point,
  clear,
  mapWidth,
  mapHeight,
}: HoverTooltipProps): JSX.Element | null {
  const theme = useTheme();
  const { t } = useTranslation(['explore']);

  const wordOf = useLevelWord();

  // The level's word comes first: the level is never told by the color of what is under the pointer alone.
  const text = ((): string | null => {
    switch (target.kind) {
      case 'district': {
        // A district with no name says nothing: no value is made up. A name alone has no count.
        if (target.name === null) return null;
        const words =
          target.count === null
            ? null
            : target.own
              ? t('explore:map.tooltipOwn', { name: target.name, count: target.count })
              : t('explore:map.tooltipDistrict', { name: target.name, count: target.count });
        if (target.level === null) return words;
        const level = wordOf(target.level);
        return words === null
          ? t('explore:map.tooltipName', { level, name: target.name })
          : t('explore:map.tooltipLevel', { level, text: words });
      }
      case 'place': {
        const words =
          target.count === 1 && target.title !== null
            ? target.title
            : t('explore:map.tooltipOffices', { count: target.count });
        return target.level === null
          ? words
          : t('explore:map.tooltipLevel', { level: wordOf(target.level), text: words });
      }
      case 'bubble':
        return t('explore:map.tooltipOffices', { count: target.count });
    }
  })();
  if (text === null) return null;

  const away = clear + space.x2;
  const side: ViewStyle =
    point.x > mapWidth / 2 ? { right: mapWidth - point.x + away } : { left: point.x + away };
  const rise: ViewStyle =
    point.y > mapHeight / 2 ? { bottom: mapHeight - point.y + away } : { top: point.y + away };

  return (
    <View
      testID="explore.map-tooltip"
      pointerEvents="none"
      aria-hidden={true}
      accessibilityElementsHidden={true}
      importantForAccessibility="no-hide-descendants"
      style={[BUBBLE, side, rise, { backgroundColor: theme.color.inverseBg }]}
    >
      <Text role="caption" tone="inverse">
        {text}
      </Text>
    </View>
  );
}
