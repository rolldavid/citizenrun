import { canvasColorsFrom } from '@citizenrun/cards';
import type { CanvasColors, CardContext } from '@citizenrun/cards';
import type { OfficeSummary, TFunction } from '@citizenrun/shared';
import { useMemo } from 'react';
import type { JSX, ReactElement, ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { useOfficeNow } from '@/lib/filing-clock';
import type { Href } from '@/lib/view-models/common.types';
import { elevationStyle } from '@/ui/elevation';
import { Icon } from '@/ui/components/icon';
import { Pressable } from '@/ui/components/pressable';
import { Skeleton } from '@/ui/components/skeleton';
import { Text } from '@/ui/components/text';
import { useFontsReady } from '@/ui/fonts';
import { useTheme } from '@/ui/theme';
import { color, issue, radius, rule, size, space } from '@/ui/tokens';

const NAMESPACES = ['feed', 'cards', 'common', 'office', 'post', 'nudges', 'settings'] as const;

const NO_OFFICES: readonly OfficeSummary[] = [];

/**
 * The translator and the drawing context of the page's canvases and lines, whose time moves with the
 * filing of the offices they show.
 */
export function useLandingText(offices = NO_OFFICES): { t: TFunction; ctx: CardContext } {
  const { t: typed, i18n } = useTranslation(NAMESPACES);
  const locale = i18n.language;
  const now = useOfficeNow(offices);
  const ctx = useMemo(() => ({ locale, now }), [locale, now]);
  // The typed t accepts catalog keys only; the presenters pass each key as a plain string.
  return { t: typed as unknown as TFunction, ctx };
}

export function useCanvasColors(): CanvasColors {
  const theme = useTheme();
  return useMemo(() => canvasColorsFrom(theme.name, theme.color, issue, color.light), [theme]);
}

const MORE: ViewStyle = {
  flexDirection: 'row',
  alignItems: 'center',
  gap: space.x1,
  minHeight: size.target,
  paddingHorizontal: space.x1,
};
// The words end where the content ends, and the room of the press reaches past it.
const MORE_PLACE: ViewStyle = { marginHorizontal: -space.x1, maxWidth: '100%' };
const SHRINKS: ViewStyle = { flexShrink: 1 };

/** A link to a page that says more, with an arrow after its words. */
export function MoreLink({
  label,
  href,
  testID,
}: {
  label: string;
  href: Href;
  testID: string;
}): JSX.Element {
  return (
    <View style={MORE_PLACE}>
      <Pressable
        role="link"
        href={href}
        label={label}
        hover="fill"
        feedback="fill"
        radius={radius.small}
        testID={testID}
      >
        <View style={MORE}>
          <View style={SHRINKS}>
            <Text role="label" tone="brand">
              {label}
            </Text>
          </View>
          <Icon name="arrow" size="small" tone="brand" />
        </View>
      </Pressable>
    </View>
  );
}

const OVER: ViewStyle = { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 };
const EDGE: ViewStyle = { ...OVER, borderWidth: rule.tab, pointerEvents: 'none' };
/** 4:5, the shape of every canvas and of every picture. */
export const TILE_RATIO = 4 / 5;

/**
 * One 4:5 tile of the page: what is drawn, hidden from screen readers, under one link that says it
 * in words. Until the fonts are ready a tile that draws text holds its place.
 */
export function LandingTile({
  width,
  href,
  alt,
  needsFonts,
  testID,
  children,
}: {
  width: number;
  href: Href;
  alt: string;
  needsFonts: boolean;
  testID: string;
  children: ReactElement;
}): JSX.Element {
  const theme = useTheme();
  const fontsReady = useFontsReady();
  const box: ViewStyle = { width, height: width / TILE_RATIO, borderRadius: radius.row };
  return (
    <View
      style={[box, elevationStyle(theme.name, 'raised'), { backgroundColor: theme.color.surface }]}
    >
      <Pressable role="link" href={href} label={alt} radius={radius.row} testID={testID}>
        {({ hovered, focused }) => (
          <View style={[box, CLIPS]}>
            <Unread>
              {needsFonts && !fontsReady ? <Skeleton shape="cell" width={width} /> : children}
            </Unread>
            {hovered || focused ? (
              <View style={[EDGE, { borderRadius: radius.row, borderColor: theme.color.rule }]} />
            ) : null}
          </View>
        )}
      </Pressable>
    </View>
  );
}

const CLIPS: ViewStyle = { overflow: 'hidden' };

/** What a link over it already says: hidden from screen readers. */
export function Unread({ children }: { children: ReactNode }): JSX.Element {
  return (
    <View
      aria-hidden={true}
      accessibilityElementsHidden={true}
      importantForAccessibility="no-hide-descendants"
    >
      {children}
    </View>
  );
}
