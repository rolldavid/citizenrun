import { typeRoles } from '@citizenrun/shared';
import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { HeroFrame } from '@/ui/components/hero-frame';
import { Screen } from '@/ui/components/screen';
import { Skeleton } from '@/ui/components/skeleton';
import { elevationStyle } from '@/ui/elevation';
import { useBreakpoint } from '@/ui/shells/use-breakpoint';
import { useHeroPage } from '@/ui/shells/use-hero-page';
import { useTheme } from '@/ui/theme';
import { radius, size, space } from '@/ui/tokens';

import { QUIET_BLOCK } from './quiet-block';
import { PERSON_TEST_IDS } from './person-test-ids';

/** The rows of the page's parts while it loads. */
const LOADING_LINES = 6;

const FILL: ViewStyle = { flex: 1, overflow: 'hidden' };
// The office, then the date, as close as they stand on the page.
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
const RAIL: ViewStyle = { gap: space.x4 };
const CARD: ViewStyle = { padding: space.cardPadding, borderRadius: radius.card };

/**
 * A person's page while it loads, in the page's own frame: the hero with bars for its words, the row
 * of the office and the tile of the date over its edge, lines for the parts, and the actions as a bar
 * under the page or as the card beside it, with the map's block under that.
 */
export function PersonLoading({ onBack }: { onBack: () => void }): JSX.Element {
  const theme = useTheme();
  const layout = useBreakpoint();
  const frame = useHeroPage();
  const { heroRef } = frame;
  const surface = [elevationStyle(theme.name, 'raised'), { backgroundColor: theme.color.surface }];
  return (
    <Screen
      width={frame.wide ? 'full' : 'page'}
      scroll={false}
      // The bar stands on the hero, as it does once the person is here.
      appBar={null}
      {...(frame.wide
        ? {}
        : {
            footer: (
              <View
                {...QUIET_BLOCK}
                style={[BAR, { paddingHorizontal: layout.gutter }]}
                testID={PERSON_TEST_IDS.loadingActions}
              >
                <Skeleton shape="block" height={size.actionRow} />
              </View>
            ),
          })}
      testID={PERSON_TEST_IDS.loading}
    >
      <View style={[FILL, frame.area, frame.inside]}>
        <View ref={heroRef} style={frame.hero} onLayout={frame.onHeroLayout}>
          <HeroFrame
            appBar={{ variant: 'screen', title: null, onBack }}
            form={layout.breakpoint === 'compact' ? 'bleed' : 'block'}
            title={null}
            drawing={<View />}
            testID={PERSON_TEST_IDS.heroLoading}
          />
        </View>
        {frame.wide ? (
          <View {...QUIET_BLOCK} style={frame.rail}>
            <View style={[...frame.card, RAIL]}>
              <View style={[CARD, ...surface]} testID={PERSON_TEST_IDS.loadingActions}>
                <Skeleton shape="block" height={size.actionRow} />
              </View>
              <Skeleton shape="block" height={size.mapCardWide + size.target} />
            </View>
          </View>
        ) : null}
        <View {...QUIET_BLOCK} style={frame.columns}>
          <View style={FIRST}>
            <View style={[ROW, ...surface]}>
              <Skeleton shape="line" lines={2} />
            </View>
            <View style={[TILE, ...surface]}>
              <Skeleton shape="line" lines={3} />
            </View>
          </View>
          <View style={LINES} testID={PERSON_TEST_IDS.sectionLoading}>
            <Skeleton shape="line" lines={LOADING_LINES} />
          </View>
        </View>
      </View>
    </Screen>
  );
}
