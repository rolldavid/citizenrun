import { typeRoles } from '@citizenrun/shared';
import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { FactTiles } from '@/ui/components/fact-tiles';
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

/** The first facts while they load: the two that lead. */
const TILES = ['first', 'second'] as const;

/** The room of the hero's pill while it loads. */
const PILL = size.actionCard / 2;

const FILL: ViewStyle = { flex: 1, overflow: 'hidden' };
const FIRST: ViewStyle = { marginTop: -size.heroOverlap };
const LINES: ViewStyle = { paddingTop: space.x6 };
const BAR: ViewStyle = { paddingVertical: space.x2 };
/** What stands in a lead tile, line by line. */
const TILE_LINES =
  typeRoles.eyebrow.lineHeight + typeRoles.numeralTitle.lineHeight + typeRoles.caption.lineHeight;

// A tile's words, its figure and its caption, on the tile's own surface.
const TILE: ViewStyle = {
  flexGrow: 1,
  flexBasis: 0,
  minWidth: 0,
  minHeight: TILE_LINES + 2 * (space.x3 + space.pip),
  justifyContent: 'center',
  padding: space.x3 + space.pip,
  borderRadius: radius.row,
};
// Beside the page: the action card and the map under it.
const RAIL: ViewStyle = { gap: space.x4 };
// The action card's: its stacked actions and its date.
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
 * The office page while it loads, in the page's own frame: the hero with bars for its words, two
 * tiles over its edge, lines of text, and the actions as a bar under the page or as the card beside
 * it, with the map's block under that. The hero is where a card's transition lands and waits for the office (MO-card-to-page).
 */
export function OfficeLoading({ heroKey, onBack }: OfficeLoadingProps): JSX.Element {
  const theme = useTheme();
  const layout = useBreakpoint();
  const frame = useOfficeFrame();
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
        <View style={frame.hero} onLayout={frame.onHeroLayout}>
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
            <FactTiles>
              {TILES.map((tile) => (
                <View key={tile} style={[TILE, ...surface]}>
                  <Skeleton shape="line" lines={3} />
                </View>
              ))}
            </FactTiles>
          </View>
          <View style={LINES}>
            <Skeleton shape="line" lines={LOADING_LINES} />
          </View>
        </View>
      </View>
    </Screen>
  );
}
