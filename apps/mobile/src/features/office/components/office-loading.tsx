import { typeRoles } from '@citizenrun/shared';
import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { HeroFrame } from '@/ui/components/hero-frame';
import { Screen } from '@/ui/components/screen';
import { Skeleton } from '@/ui/components/skeleton';
import { elevationStyle } from '@/ui/elevation';
import { useBreakpoint } from '@/ui/shells/use-breakpoint';
import { useTheme } from '@/ui/theme';
import { radius, size, space } from '@/ui/tokens';
import { HeroTarget } from '@/ui/transition';

import { OFFICE_TEST_IDS } from './office-test-ids';
import { useOfficeFrame } from './use-office-frame';

/** The page's text lines while it loads. */
const LOADING_LINES = 6;

/** The room of the hero's pill while it loads. */
const PILL = size.actionCard / 2;

const FILL: ViewStyle = { flex: 1, overflow: 'hidden' };
// Who holds it, then the date, as close as they stand on the page.
const FIRST: ViewStyle = { gap: space.x2 + space.pip, marginTop: -size.heroOverlap };
const LINES: ViewStyle = { paddingTop: space.x6 };
const BAR: ViewStyle = { paddingVertical: space.x2 };
/** What stands in the tile of the date, line by line. */
const TILE_LINES =
  typeRoles.eyebrow.lineHeight + typeRoles.heading.lineHeight + typeRoles.caption.lineHeight;
const ROW: ViewStyle = {
  minHeight: size.listRowMin,
  justifyContent: 'center',
  paddingHorizontal: space.rowPadding,
  borderRadius: radius.row,
};
const TILE: ViewStyle = {
  minHeight: TILE_LINES + 2 * (space.x3 + space.pip),
  justifyContent: 'center',
  padding: space.x3 + space.pip,
  borderRadius: radius.row,
};
// Beside the page: the action card and the map under it.
const RAIL: ViewStyle = { gap: space.x4 };
// The action card's: its stacked actions.
const CARD: ViewStyle = { gap: space.x3, padding: space.cardPadding, borderRadius: radius.card };

/** Out of a screen reader's way: every block after the first, which says nothing new. */
const QUIET = {
  'aria-hidden': true,
  accessibilityElementsHidden: true,
  importantForAccessibility: 'no-hide-descendants',
} as const;

export type OfficeLoadingProps = {
  /** The key the page shares with the cards that open it; null on no route of an office. */
  heroKey: string | null;
  onBack: () => void;
};

/**
 * The office page while it loads, in the page's own frame: the hero with bars for its words, the
 * holder's row and the tile of the date over its edge, lines of text, and the actions as a bar under the page or as the card beside
 * it, with the map's block under that. The hero is where a card's transition lands and waits for the office (MO-card-to-page).
 */
export function OfficeLoading({ heroKey, onBack }: OfficeLoadingProps): JSX.Element {
  const theme = useTheme();
  const layout = useBreakpoint();
  const frame = useOfficeFrame();
  const { heroRef } = frame;
  const surface = [elevationStyle(theme.name, 'raised'), { backgroundColor: theme.color.surface }];
  return (
    <Screen
      width={frame.wide ? 'full' : 'page'}
      scroll={false}
      // The bar stands on the hero, as it does once the office is here.
      appBar={null}
      {...(frame.wide
        ? {}
        : {
            footer: (
              <View {...QUIET} style={[BAR, { paddingHorizontal: layout.gutter }]}>
                <Skeleton shape="block" height={size.actionRow} />
              </View>
            ),
          })}
      testID={OFFICE_TEST_IDS.loading}
    >
      <View style={[FILL, frame.area, frame.inside]}>
        <View ref={heroRef} style={frame.hero} onLayout={frame.onHeroLayout}>
          <HeroTarget
            kind="cardToPage"
            heroKey={heroKey}
            ready={false}
            testID={OFFICE_TEST_IDS.hero}
          >
            <HeroFrame
              appBar={{ variant: 'screen', title: null, onBack }}
              form={layout.breakpoint === 'compact' ? 'bleed' : 'block'}
              // As high as the pill, so nothing moves when the office's own comes.
              pill={
                <View {...QUIET}>
                  <Skeleton shape="block" width={PILL} height={space.x8} tone="hero" />
                </View>
              }
              title={null}
              drawing={<View />}
              testID={OFFICE_TEST_IDS.heroLoading}
            />
          </HeroTarget>
        </View>
        {frame.wide ? (
          <View {...QUIET} style={frame.rail}>
            <View style={[...frame.card, RAIL]}>
              <View style={[CARD, ...surface]}>
                <Skeleton shape="block" height={size.actionRow} />
                <Skeleton shape="block" height={size.target} />
              </View>
              <Skeleton shape="block" height={size.mapCardWide + size.target} />
            </View>
          </View>
        ) : null}
        <View {...QUIET} style={frame.columns}>
          <View style={FIRST}>
            <View style={[ROW, ...surface]}>
              <Skeleton shape="line" lines={2} />
            </View>
            <View style={[TILE, ...surface]}>
              <Skeleton shape="line" lines={3} />
            </View>
          </View>
          <View style={LINES}>
            <Skeleton shape="line" lines={LOADING_LINES} />
          </View>
        </View>
      </View>
    </Screen>
  );
}
