import type { CardContext } from '@citizenrun/cards';
import { useMemo, useState } from 'react';
import type { JSX, ReactNode, RefObject } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';
import Animated from 'react-native-reanimated';

import type { MapPadding } from '@/platform/map';
import { usePresence } from '@/ui/components/dialog';
import { useGestureParts } from '@/ui/components/gesture-parts-loader';
import { elevationStyle } from '@/ui/elevation';
import { useFade, useReducedMotion } from '@/ui/motion';
import { useTheme } from '@/ui/theme';
import { mapStyle, radius, size } from '@/ui/tokens';

import type { OfficeMapHandle, OfficeMapProps } from '../map/office-map.types';
import type { ExploreMap, ExploreMapSheet } from '../view-models/explore.types';

import { EXPLORE_TEST_IDS } from './explore-test-ids';
import { useExploreMapLoad } from './explore-map-loader';
import { ExploreMapStandIn } from './explore-map-stand-in';
import { presentSheet } from './present-explore';
import { useExploreT } from './use-explore-t';
import { useNearMeToast } from './use-near-me-toast';

export type ExploreMapPaneProps = {
  map: ExploreMap;
  mapRef: RefObject<OfficeMapHandle | null>;
  /** The issue the screen shows; the map's own while it is drawn. */
  selectedIssueId: string | null;
  /** The device is offline and what the screen shows may be out of date. */
  stale: boolean;
  ctx: CardContext;
  /**
   * 'over': the sheet of a selected place lies over the map. 'beside': the results draw it, beside
   * the map or under it. 'side': the wide map, with the place's panel over its left side.
   */
  sheet: 'over' | 'beside' | 'side';
  /** The wide-map button's state; null where the map has no list beside it to hide. */
  wide: OfficeMapProps['wide'];
};

export type ExploreSheetProps = {
  sheet: ExploreMapSheet;
  /** The issue the map is colored by; null is "My issues". */
  issueId: string | null;
  ctx: CardContext;
  /** True moves focus to the place's name when the panel opens. */
  focusHeading?: boolean;
  /** Where the sheet form first stands. Default 'half'. */
  initialDetent?: 'peek' | 'half' | 'full';
  onCoveredHeightChange?: (height: number) => void;
};

const PANE: ViewStyle = { flex: 1, overflow: 'hidden' };
const NO_INSETS: MapPadding = { top: 0, right: 0, bottom: 0, left: 0 };
// The wide map's place panel: over the map's left side, under the level control.
const SIDE_PANEL: ViewStyle = {
  position: 'absolute',
  top: mapStyle.panelTop,
  bottom: mapStyle.controlInset,
  left: mapStyle.controlInset,
  width: size.mapPanel,
  maxWidth: '100%',
  borderRadius: radius.card,
};
// What the panel covers of the map: the camera and the key keep to the right of it.
const SIDE_INSETS: MapPadding = { ...NO_INSETS, left: mapStyle.controlInset + size.mapPanel };

/** The box of the wide map's panel. It fades in with its shadow, and stands at once under reduced motion. */
function SidePanel({ children }: { children: ReactNode }): JSX.Element {
  const theme = useTheme();
  const { shown } = usePresence(true);
  const reduced = useReducedMotion();
  const fade = useFade(shown || reduced);
  return (
    <Animated.View
      style={[SIDE_PANEL, elevationStyle(theme.name, 'overlay'), fade]}
      testID={EXPLORE_TEST_IDS.mapSidePanel}
    >
      {children}
    </Animated.View>
  );
}

/** The issue the map is narrowed to: the map's own while it is drawn, else the chip's. */
export function mapIssueOf(map: ExploreMap, selectedIssueId: string | null): string | null {
  return map.props === null ? selectedIssueId : map.props.filter.issueId;
}

/**
 * The offices of the selected place, as C-MapSheet: a sheet over the map on a phone, a sheet over
 * the results on a tablet, a panel in the results column on a desktop. It draws once the sheet's code has loaded.
 */
export function ExploreSheet({
  sheet,
  issueId,
  ctx,
  focusHeading = false,
  initialDetent,
  onCoveredHeightChange,
}: ExploreSheetProps): JSX.Element | null {
  const { t } = useExploreT();
  const parts = useGestureParts(true);
  if (parts === null) {
    return null;
  }
  return (
    <parts.MapSheet
      {...presentSheet(sheet, { issueId }, t, ctx, focusHeading)}
      testID={EXPLORE_TEST_IDS.mapSheet}
      {...(initialDetent === undefined ? {} : { initialDetent })}
      {...(onCoveredHeightChange === undefined ? {} : { onCoveredHeightChange })}
    />
  );
}

/**
 * The map's box: the map, or what stands in for it while it has nothing to mount with, and on a
 * phone and a tablet the sheet of the selected place over it. The map is told how much of it the
 * sheet covers, so what is selected stays in view above it (D-523).
 */
export function ExploreMapPane({
  map,
  mapRef,
  selectedIssueId,
  stale,
  ctx,
  sheet,
  wide,
}: ExploreMapPaneProps): JSX.Element {
  const over = sheet === 'over';
  const side = sheet === 'side' && map.sheet !== null;
  /** What the sheet last said it covers; 0 while there is none. */
  const [coveredHeight, setCoveredHeight] = useState(0);
  const insets = useMemo<MapPadding>(
    () => (over ? { ...NO_INSETS, bottom: coveredHeight } : side ? SIDE_INSETS : NO_INSETS),
    [over, side, coveredHeight],
  );
  // The sheet's code is asked for as soon as the map is shown, so a first selection finds it.
  useGestureParts(true);
  useNearMeToast(map.nearMe.failure);

  const { props } = map;
  const mounts = props !== null && map.status !== 'unsupported';
  // The map's code is a chunk of its own: until it has loaded, the pane shows a loading map, and where
  // it did not arrive, the notice that asks for it again.
  const { parts, failed, retry } = useExploreMapLoad(mounts);
  return (
    <View style={PANE}>
      {props !== null && mounts && parts !== null ? (
        <parts.OfficeMap
          {...props}
          ref={mapRef}
          testID={EXPLORE_TEST_IDS.map}
          insets={insets}
          wide={wide}
        />
      ) : mounts ? (
        <ExploreMapStandIn state={failed ? 'error' : 'loading'} onRetry={retry} />
      ) : (
        <ExploreMapStandIn
          state={map.status === 'error' ? 'error' : stale ? 'offline' : 'loading'}
          onRetry={map.onRetry}
        />
      )}
      {over && map.sheet !== null ? (
        <ExploreSheet
          sheet={map.sheet}
          issueId={mapIssueOf(map, selectedIssueId)}
          ctx={ctx}
          onCoveredHeightChange={setCoveredHeight}
        />
      ) : null}
      {side && map.sheet !== null ? (
        <SidePanel>
          <ExploreSheet
            sheet={map.sheet}
            issueId={mapIssueOf(map, selectedIssueId)}
            ctx={ctx}
            focusHeading={true}
          />
        </SidePanel>
      ) : null}
    </View>
  );
}
