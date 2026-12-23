import { useLayoutEffect, useRef } from 'react';
import type { JSX, ReactNode } from 'react';
import { View } from 'react-native';
import type { LayoutChangeEvent, TextInstance, ViewStyle } from 'react-native';
import { SafeAreaInsetsContext, useSafeAreaInsets } from 'react-native-safe-area-context';

import { elevationStyle } from '@/ui/elevation';
import { useFocusOnMount } from '@/ui/focus';
import { AppBar } from '@/ui/shells/app-bar';
import type { AppBarProps } from '@/ui/shells/app-bar';
import { useBreakpoint } from '@/ui/shells/use-breakpoint';
import { useTheme } from '@/ui/theme';
import { color, radius, size, space, textScale } from '@/ui/tokens';

import { GradientSurface } from './gradient-surface';
import { Pill } from './pill';
import type { PillProps } from './pill';
import { useHeroTop } from './screen';
import { Skeleton } from './skeleton';
import { Text } from './text';

export type HeroProps = {
  /** The screen's bar, drawn on the hero in its hero form. */
  appBar?: AppBarProps | null;
  pill?: PillProps | null;
  /** Look only: what stands above the title in place of a pill: the lockup on welcome. */
  mark?: ReactNode;
  /** Null while it loads: bars stand in its place, and the hero has no heading yet. */
  title: string | null;
  /** Default 'display'. */
  titleRole?: 'display' | 'title';
  /** One or two lines under the title. */
  lines?: readonly string[];
  /** Look only: a drawing on the white plate at the right of the title (the office page). */
  drawing?: ReactNode;
  /**
   * Look only. Default 'bleed': as wide as the screen, with two round lower corners. 'block': a block
   * of the page with four, whose drawing stands before the title where the page has a right column.
   */
  form?: 'bleed' | 'block';
  /** The lines the title may take before it is cut; at large text it is never cut. Default: all. */
  titleLines?: number;
  /** What rides over the lower edge: a row of fact tiles. */
  overlap?: ReactNode;
  testID: string;
};

/** How far short of the right edge the title column ends: the strong part of the coral glow. */
const CLEAR_OF_GLOW = space.x12 + space.x2;
/** The bars that stand for a title and its lines while they load. */
const LOADING_LINES = 3;
/** The room under the hero's last line. */
const UNDER_LAST_LINE = space.x8 + space.x3;

const TITLE_ROW: ViewStyle = { flexDirection: 'row', alignItems: 'center', gap: space.x4 };
// The drawing before the title: the title still comes first for whoever has it read out.
const TITLE_ROW_LED: ViewStyle = {
  flexDirection: 'row-reverse',
  alignItems: 'center',
  gap: space.x6,
};
const TITLE_COLUMN: ViewStyle = { flex: 1, minWidth: 0, alignItems: 'flex-start' };
// At large text the plate stands above the title, which then has the whole measure.
const TITLE_STACK: ViewStyle = { alignItems: 'flex-start', gap: space.x4 };
const TITLE_BLOCK: ViewStyle = { alignSelf: 'stretch', alignItems: 'flex-start' };
const PILL_ROW: ViewStyle = { alignItems: 'flex-start', marginBottom: space.x3 };
const MARK_ROW: ViewStyle = {
  alignItems: 'flex-start',
  marginTop: space.x6,
  marginBottom: space.x8,
};
const LINES: ViewStyle = { marginTop: space.x2 };
const PLATE: ViewStyle = {
  borderRadius: radius.card,
  alignItems: 'center',
  justifyContent: 'center',
  overflow: 'hidden',
};
// What rides over the edge is drawn after the gradient, so it stands above it and takes presses.
const OVERLAP: ViewStyle = { marginTop: -size.heroOverlap };

/**
 * C-Hero: the top of welcome, of sign-up and of the office page: the one hero of a screen. The
 * hero gradient with its two glows and two round lower corners, behind the status bar; an optional
 * white pill or the lockup, the title and one or two lines, kept clear of the strong part of the
 * coral glow. A drawing stands on a white plate at the right of the title, or before it on a wide
 * block, at its light-theme colors in both themes. What is given as `overlap` rides up over the
 * lower edge. The title is the screen's heading; the hero grows with its text and never stands
 * inside a card.
 */
export function Hero({
  appBar = null,
  pill = null,
  mark,
  title,
  titleRole = 'display',
  lines = [],
  drawing,
  form = 'bleed',
  titleLines,
  overlap,
  testID,
}: HeroProps): JSX.Element {
  const theme = useTheme();
  const layout = useBreakpoint();
  const insets = useSafeAreaInsets();
  const screen = useHeroTop();
  const claim = screen?.claim;
  const measured = screen?.measured;
  // The screen leaves the top inset to its hero, and the status bar stands on it.
  useLayoutEffect(() => claim?.(), [claim]);
  // Where the screen keeps the inset clear above the hero, the hero and its bar add none.
  const top = screen !== null && !screen.reaches ? 0 : insets.top;
  const titleRef = useRef<TextInstance>(null);
  // The title is the screen's heading: a screen reader announces the screen by it.
  useFocusOnMount(titleRef);
  if (__DEV__ && lines.length > 2) {
    throw new Error('A hero has two lines under its title at most.');
  }
  const hasPlate = drawing !== undefined && drawing !== null;
  const block = form === 'block';
  const led = block && layout.showsRightColumn;
  const plateSide = led ? size.heroPlate.wide : size.heroPlate.base;
  const large = Math.max(layout.fontScale, theme.textScale) >= textScale.tightFrom;
  // At large text a plate stands above the title, which then has the whole measure.
  const stacked = hasPlate && large;
  const hasOverlap = overlap !== undefined && overlap !== null;
  return (
    <View testID={testID}>
      <GradientSurface
        gradient="hero"
        glows={['coral', 'sky']}
        radius={block ? 'heroBlock' : 'hero'}
      >
        {appBar === null ? (
          <View style={{ height: top }} />
        ) : (
          <SafeAreaInsetsContext.Provider value={{ ...insets, top }}>
            <AppBar {...appBar} />
          </SafeAreaInsetsContext.Provider>
        )}
        <View
          // The gradient ends where this ends: the screen is told how tall it is.
          onLayout={(event: LayoutChangeEvent) => {
            measured?.(event.nativeEvent.layout.y + event.nativeEvent.layout.height);
          }}
          style={{
            paddingTop: space.x2,
            paddingLeft: layout.gutter,
            // A plate stands where the glow is strong; text alone stops short of it.
            paddingRight: hasPlate ? layout.gutter : CLEAR_OF_GLOW,
            paddingBottom: UNDER_LAST_LINE + (hasOverlap ? size.heroOverlap : led ? space.x2 : 0),
          }}
        >
          {/* The pill stands over the whole width, so a plate beside the title never cuts it. */}
          {pill === null ? null : (
            <View style={PILL_ROW}>
              <Pill {...pill} />
            </View>
          )}
          {mark === undefined || mark === null ? null : <View style={MARK_ROW}>{mark}</View>}
          <View
            style={
              stacked
                ? [TITLE_STACK, { flexDirection: 'column-reverse' }]
                : led
                  ? TITLE_ROW_LED
                  : TITLE_ROW
            }
          >
            <View style={stacked ? TITLE_BLOCK : TITLE_COLUMN}>
              {title === null ? (
                <Skeleton shape="line" lines={LOADING_LINES} tone="hero" />
              ) : (
                <Text
                  ref={titleRef}
                  role={titleRole}
                  tone="onHero"
                  heading={1}
                  {...(titleLines === undefined || large ? {} : { numberOfLines: titleLines })}
                >
                  {title}
                </Text>
              )}
              {lines.length === 0 ? null : (
                <View style={LINES}>
                  {lines.map((line, index) => (
                    // The lines of a hero never reorder, so a line's place is its key.
                    <Text key={index} role="body" tone="onHeroSecondary">
                      {line}
                    </Text>
                  ))}
                </View>
              )}
            </View>
            {!hasPlate ? null : (
              <View
                style={[
                  PLATE,
                  { width: plateSide, height: plateSide },
                  elevationStyle(theme.name, 'featured'),
                  { backgroundColor: color.light.surface },
                ]}
                aria-hidden={true}
                accessibilityElementsHidden={true}
                importantForAccessibility="no-hide-descendants"
              >
                {drawing}
              </View>
            )}
          </View>
        </View>
      </GradientSurface>
      {!hasOverlap ? null : (
        <View style={[OVERLAP, { paddingHorizontal: layout.gutter }]}>{overlap}</View>
      )}
    </View>
  );
}
