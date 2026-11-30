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

import type { HoverTarget } from '../use-map-controller';

export type HoverTooltipProps = {
  target: HoverTarget;
  /** The pointer, from the map's top-left corner. */
  point: ScreenPoint;
  /** The map's width, so the bubble opens toward the middle of it. */
  mapWidth: number;
};

const BUBBLE: ViewStyle = {
  position: 'absolute',
  maxWidth: size.tooltipMax,
  borderRadius: radius.small,
  paddingVertical: space.x1,
  paddingHorizontal: space.x2,
  zIndex: z.popover,
};

export function HoverTooltip({ target, point, mapWidth }: HoverTooltipProps): JSX.Element | null {
  const theme = useTheme();
  const { t } = useTranslation(['explore']);

  const text = ((): string | null => {
    switch (target.kind) {
      case 'district':
        // A district with no name, or with no count, says nothing: no value is made up.
        return target.name === null || target.count === null
          ? null
          : t('explore:map.tooltipDistrict', { name: target.name, count: target.count });
      case 'place':
        return target.count === 1 && target.title !== null
          ? target.title
          : t('explore:map.tooltipOffices', { count: target.count });
      case 'bubble':
        return t('explore:map.tooltipOffices', { count: target.count });
    }
  })();
  if (text === null) return null;

  const side: ViewStyle =
    point.x > mapWidth / 2
      ? { right: mapWidth - point.x + space.x2 }
      : { left: point.x + space.x2 };

  return (
    <View
      testID="explore.map-tooltip"
      pointerEvents="none"
      aria-hidden={true}
      accessibilityElementsHidden={true}
      importantForAccessibility="no-hide-descendants"
      style={[BUBBLE, side, { top: point.y + space.x2, backgroundColor: theme.color.inverseBg }]}
    >
      <Text role="caption" tone="inverse">
        {text}
      </Text>
    </View>
  );
}
