import type { JSX, ReactNode } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { elevationStyle } from '@/ui/elevation';
import { AppBar } from '@/ui/shells/app-bar';
import type { AppBarProps } from '@/ui/shells/app-bar';
import { useBreakpoint } from '@/ui/shells/use-breakpoint';
import { useTheme } from '@/ui/theme';
import { color, radius, size, space } from '@/ui/tokens';

import { GradientSurface } from './gradient-surface';
import { Pill } from './pill';
import type { PillProps } from './pill';
import { Text } from './text';

export type HeroProps = {
  /** The screen's bar, drawn on the hero in its hero form. */
  appBar?: AppBarProps | null;
  pill?: PillProps | null;
  title: string;
  /** Default 'display'. */
  titleRole?: 'display' | 'title';
  /** One or two lines under the title. */
  lines?: readonly string[];
  /** Look only: a drawing on the white plate at the right of the title (the office page). */
  drawing?: ReactNode;
  /** What rides over the lower edge: a row of fact tiles. */
  overlap?: ReactNode;
  testID: string;
};

/** How far short of the right edge the title column ends: the strong part of the coral glow. */
const CLEAR_OF_GLOW = space.x12 + space.x2;
/** The room under the hero's last line. */
const UNDER_LAST_LINE = space.x8 + space.x3;
/** The side of the white plate a drawing stands on. */
const PLATE_SIDE = 2 * size.input;

const TITLE_ROW: ViewStyle = { flexDirection: 'row', alignItems: 'center', gap: space.x4 };
const TITLE_COLUMN: ViewStyle = { flex: 1, minWidth: 0, alignItems: 'flex-start' };
const PILL_ROW: ViewStyle = { alignItems: 'flex-start', marginBottom: space.x3 };
const LINES: ViewStyle = { marginTop: space.x2 };
const PLATE: ViewStyle = {
  width: PLATE_SIDE,
  height: PLATE_SIDE,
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
 * white pill, the title and one or two lines, kept clear of the strong part of the coral glow. A
 * drawing stands on a white plate at the right of the title, at its light-theme colors in both
 * themes. What is given as `overlap` rides up over the lower edge. The title is the screen's
 * heading; the hero grows with its text and never stands inside a card.
 */
export function Hero({
  appBar = null,
  pill = null,
  title,
  titleRole = 'display',
  lines = [],
  drawing,
  overlap,
  testID,
}: HeroProps): JSX.Element {
  const theme = useTheme();
  const layout = useBreakpoint();
  const insets = useSafeAreaInsets();
  if (__DEV__ && lines.length > 2) {
    throw new Error('A hero has two lines under its title at most.');
  }
  const hasPlate = drawing !== undefined && drawing !== null;
  const hasOverlap = overlap !== undefined && overlap !== null;
  return (
    <View testID={testID}>
      <GradientSurface gradient="hero" glows={['coral', 'sky']} radius="hero">
        {appBar === null ? <View style={{ height: insets.top }} /> : <AppBar {...appBar} />}
        <View
          style={{
            paddingTop: space.x2,
            paddingLeft: layout.gutter,
            // A plate stands where the glow is strong; text alone stops short of it.
            paddingRight: hasPlate ? layout.gutter : CLEAR_OF_GLOW,
            paddingBottom: UNDER_LAST_LINE + (hasOverlap ? size.heroOverlap : 0),
          }}
        >
          {/* The pill stands over the whole width, so a plate beside the title never cuts it. */}
          {pill === null ? null : (
            <View style={PILL_ROW}>
              <Pill {...pill} />
            </View>
          )}
          <View style={TITLE_ROW}>
            <View style={TITLE_COLUMN}>
              <Text role={titleRole} tone="onHero" heading={1}>
                {title}
              </Text>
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
