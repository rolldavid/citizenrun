import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { MediaGrid } from '@/ui/components/media-grid';
import { Rule } from '@/ui/components/rule';
import { Screen } from '@/ui/components/screen';
import { Skeleton } from '@/ui/components/skeleton';
import { useBreakpoint } from '@/ui/shells/use-breakpoint';
import { radius, size, space } from '@/ui/tokens';

import { MapLoading } from '../map/controls/map-loading';

import { EXPLORE_TEST_IDS } from './explore-test-ids';

/** The chips the loading row stands in for. */
const CHIPS = [0, 1, 2] as const;
/** The width of a chip's stand-in: two targets. */
const CHIP_WIDTH = size.target * 2;

const FILL: ViewStyle = { flex: 1 };
const SEARCH_ROW: ViewStyle = {
  flexDirection: 'row',
  alignItems: 'center',
  gap: space.x2,
  paddingVertical: space.x2,
};
const FIELD: ViewStyle = { flex: 1 };
const CHIP_ROW: ViewStyle = { flexDirection: 'row', gap: space.x2 };
// On a phone and a tablet the chips are a row of their own, a step above the results line.
const CHIP_ROW_OWN: ViewStyle = { paddingBottom: space.x2 };
// As high as the results bar, with its line at the middle.
const BAR: ViewStyle = {
  minHeight: size.target,
  justifyContent: 'center',
  paddingBottom: space.x2,
};
const SENTENCE: ViewStyle = { width: '60%' };
const TOP_ROW: ViewStyle = {
  flexDirection: 'row',
  alignItems: 'center',
  gap: space.x3,
  paddingVertical: space.x3,
};
const PANES: ViewStyle = {
  flex: 1,
  flexDirection: 'row',
  gap: space.x6,
  paddingVertical: space.x4,
};
const MAP_PANEL: ViewStyle = {
  flex: 1,
  minWidth: 0,
  borderRadius: radius.card,
  overflow: 'hidden',
};

function Chips({ ownRow }: { ownRow: boolean }): JSX.Element {
  return (
    <View style={[CHIP_ROW, ownRow ? CHIP_ROW_OWN : null]}>
      {CHIPS.map((chip) => (
        <Skeleton key={chip} shape="block" width={CHIP_WIDTH} height={size.chip} />
      ))}
    </View>
  );
}

/** Six cell skeletons in the grid's own layout. */
function Cells({ gap }: { gap: 'pip' | 'x2' }): JSX.Element {
  return (
    <MediaGrid columns={2} gap={gap} cells={[]} status="loading" testID={EXPLORE_TEST_IDS.grid} />
  );
}

/**
 * SCR-explore while it loads: the frame of the ready screen in skeleton blocks. The search row,
 * three chips, the results line, then six cells where the grid will stand.
 */
export function ExploreLoading(): JSX.Element {
  const layout = useBreakpoint();

  if (layout.breakpoint === 'expanded') {
    return (
      <Screen width="split" appBar={null} scroll={false} testID={EXPLORE_TEST_IDS.screen}>
        <View style={[FILL, { paddingHorizontal: layout.gutter }]}>
          <View style={TOP_ROW}>
            <Skeleton shape="block" width={size.filterPanel} height={size.input} />
            <Chips ownRow={false} />
          </View>
          <View style={{ marginHorizontal: -layout.gutter }}>
            <Rule variant="strong" />
          </View>
          <View style={PANES}>
            <View style={{ width: size.exploreResults.two }}>
              <View style={BAR}>
                <View style={SENTENCE}>
                  <Skeleton shape="line" />
                </View>
              </View>
              <Cells gap="x2" />
            </View>
            <View style={MAP_PANEL}>
              <MapLoading pulsing={true} />
            </View>
          </View>
        </View>
      </Screen>
    );
  }

  const compact = layout.breakpoint === 'compact';
  const column: ViewStyle = compact
    ? {}
    : { width: size.feedColumn, maxWidth: '100%', alignSelf: 'center' };
  return (
    <Screen width="full" appBar={null} scroll={false} testID={EXPLORE_TEST_IDS.screen}>
      <View style={column}>
        <View style={SEARCH_ROW}>
          <View style={FIELD}>
            <Skeleton shape="block" height={size.input} />
          </View>
          <Skeleton shape="circle" />
        </View>
        <Chips ownRow={true} />
        <View style={BAR}>
          <View style={SENTENCE}>
            <Skeleton shape="line" />
          </View>
        </View>
      </View>
      {/* A phone's grid runs to the screen's edges, and is cut there. */}
      <View
        style={[
          FILL,
          column,
          compact ? { marginHorizontal: -layout.gutter, overflow: 'hidden' } : null,
        ]}
      >
        <Cells gap={compact ? 'pip' : 'x2'} />
      </View>
    </Screen>
  );
}
