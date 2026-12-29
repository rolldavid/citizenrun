import type { CardContext } from '@citizenrun/cards';
import { useMemo, useState } from 'react';
import type { JSX, ReactNode, RefObject } from 'react';
import { View } from 'react-native';
import type { LayoutChangeEvent, ViewStyle } from 'react-native';
import Animated from 'react-native-reanimated';

import type { MapPadding } from '@/platform/map';
import { usePresence } from '@/ui/components/dialog';
import { useGestureParts } from '@/ui/components/gesture-parts-loader';
import { elevationStyle } from '@/ui/elevation';
import { useFade, useReducedMotion } from '@/ui/motion';
import { useBreakpoint } from '@/ui/shells/use-breakpoint';
import { useTheme } from '@/ui/theme';
import { mapStyle, radius, rule, size, space } from '@/ui/tokens';

import type { OfficeMapHandle, OfficeMapProps } from '../map/office-map.types';
import type { ExploreMap, ExploreMapSheet } from '../view-models/explore.types';

import { EXPLORE_TEST_IDS } from './explore-test-ids';
import { useExploreMapLoad } from './explore-map-loader';
import { ExploreMapStandIn } from './explore-map-stand-in';
import { presentSheet } from './present-explore';
import { useExploreT } from './use-explore-t';
import { useLeavingSheet } from './use-leaving-sheet';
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
  /** How far the screen's own controls reach over the map from its top. Default 0. */
  top?: number;
  /** On a phone, how the controls over the map move out of its way. */
  topAway?: OfficeMapProps['topAway'];
  /** The wide-map button's state; null where the map has no list beside it to hide. */
  wide: OfficeMapProps['wide'];
};

export type ExploreSheetProps = {
  sheet: ExploreMapSheet;
  /** The issue the map is colored by; null for every issue. */
  issueId: string | null;
  ctx: CardContext;
  /** True moves focus to the place's name when the panel opens. */
  focusHeading?: boolean;
  /** Where the sheet form first stands. Default 'half'. */
  initialDetent?: 'peek' | 'half' | 'full';
  onCoveredHeightChange?: (height: number) => void;
  /** The most the sheet form covers of its box at its half detent. */
  halfHeight?: number;
  /** The sheet slides away: its place is no longer chosen. */
  leaving?: boolean;
  onLeft?: () => void;
};

/** The least of the window's height a chosen place leaves the map, between the level bar and the sheet. */
const MAP_SHARE = 0.45;
/** What the sheet needs to show its heading and one whole office, before the map gets its share. */
const SHEET_LEAST = 212;
/** And the least of its own box it takes where that is more than half of the box. */
const SHEET_SHARE = 0.3;
/** What the level bar takes of the map's top, with the gap over it. */
const LEVEL_BAR = mapStyle.controlInset + size.target + 2 * (space.x1 - rule.hairline);

/** How high a sheet first stands in a box of `room`: half of it, or less where the map would have too little. */
export function sheetHeight(room: number, windowHeight: number): number {
  const least = SHEET_LEAST <= room / 2 ? SHEET_LEAST : room * SHEET_SHARE;
  const spare = Math.max(room - LEVEL_BAR - MAP_SHARE * windowHeight, least);
  return Math.round(Math.min(room / 2, spare));
}

const PANE: ViewStyle = { flex: 1, overflow: 'hidden' };
const SHEET_ROOM: ViewStyle = { position: 'absolute', right: 0, bottom: 0, left: 0 };
const NO_INSETS: MapPadding = { top: 0, right: 0, bottom: 0, left: 0 };
// The wide map's place panel: over the map's left side, under the level control.
const SIDE_PANEL: ViewStyle = {
  position: 'absolute',
  top: mapStyle.panelTop,
  bottom: mapStyle.controlInset,
  left: mapStyle.controlInset,
  width: size.mapPanel,
  maxWidth: '100%',
};
// The panel is as high as its rows. What is left under it is the map's, to press and to drag.
const SIDE_CARD: ViewStyle = { flexShrink: 1, minHeight: 0, borderRadius: radius.card };
const SIDE_BOX = { x: mapStyle.controlInset, y: mapStyle.panelTop, width: size.mapPanel };
// What the panel covers of the map: the camera and the key keep to the right of it.
const SIDE_INSETS: MapPadding = { ...NO_INSETS, left: mapStyle.controlInset + size.mapPanel };

/** The box of the wide map's panel. It fades in with its shadow, and stands at once under reduced motion. */
function SidePanel({
  onHeight,
  children,
}: {
  onHeight: (height: number) => void;
  children: ReactNode;
}): JSX.Element {
  const theme = useTheme();
  const { shown } = usePresence(true);
  const reduced = useReducedMotion();
  const fade = useFade(shown || reduced);
  return (
    <View style={SIDE_PANEL} pointerEvents="box-none">
      <Animated.View
        style={[SIDE_CARD, elevationStyle(theme.name, 'overlay'), fade]}
        testID={EXPLORE_TEST_IDS.mapSidePanel}
        onLayout={(event: LayoutChangeEvent) => {
          onHeight(event.nativeEvent.layout.height);
        }}
      >
        {children}
      </Animated.View>
    </View>
  );
}

/** The issue the map is narrowed to: the map's own while it is drawn, else the chip's. */
export function mapIssueOf(map: ExploreMap, selectedIssueId: string | null): string | null {
  return map.props === null ? selectedIssueId : map.props.filter.issueId;
}

/**
 * What a screen reader is told of the place that was chosen: its name and how many offices its list holds,
 * once either the map or the list has said so. Null while nothing is known to say.
 */
export function placeToSay(sheet: ExploreMapSheet): { name: string; count: number | null } | null {
  const name = sheet.place?.name ?? null;
  if (name === null) return null;
  const { byLevel, offices } = sheet;
  const read = byLevel === null ? offices.status !== 'loading' : byLevel.status === 'ready';
  const failed = (sheet.errorCode ?? byLevel?.errorCode ?? null) !== null;
  if (failed) return { name, count: null };
  if (read) return { name, count: byLevel === null ? (sheet.place?.of ?? null) : byLevel.total };
  const told = sheet.listCount ?? null;
  return told === null ? null : { name, count: told };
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
  halfHeight,
  leaving = false,
  onLeft,
}: ExploreSheetProps): JSX.Element | null {
  const { t } = useExploreT();
  const parts = useGestureParts(true);
  if (parts === null) {
    return null;
  }
  const shown = presentSheet(sheet, { issueId }, t, ctx, focusHeading);
  // Until the list answers, the place's number is the one that was pressed on the map.
  const told = sheet.listCount ?? null;
  let { place } = shown;
  if (place !== null) {
    const held = sheet.byLevel === null ? sheet.place?.of : sheet.byLevel.total;
    const failed = sheet.errorCode ?? sheet.byLevel?.errorCode ?? null;
    if (shown.status === 'empty' && failed === null && held === 0) {
      // The line under the head says that there is none: a count of none says it twice.
      place = { ...place, countLabel: null };
    } else if (place.countLabel === null && told !== null) {
      place = { ...place, countLabel: t('explore:map.placeCount', { count: told }) };
    }
  }
  const back = sheet.back ?? null;
  return (
    <parts.MapSheet
      {...shown}
      place={place}
      {...(back === null
        ? {}
        : { closeLabel: back, backName: t('explore:map.backTo', { place: back }) })}
      {...(sheet.onDismiss === undefined ? {} : { onDismiss: sheet.onDismiss })}
      testID={EXPLORE_TEST_IDS.mapSheet}
      {...(initialDetent === undefined ? {} : { initialDetent })}
      {...(onCoveredHeightChange === undefined ? {} : { onCoveredHeightChange })}
      {...(halfHeight === undefined ? {} : { halfHeight })}
      leaving={leaving}
      {...(onLeft === undefined ? {} : { onLeft })}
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
  top = 0,
  topAway,
  wide,
}: ExploreMapPaneProps): JSX.Element {
  const { height: windowHeight } = useBreakpoint();
  const over = sheet === 'over';
  const side = sheet === 'side' && map.sheet !== null;
  /** What the sheet last said it covers; 0 while there is none. */
  const [coveredHeight, setCoveredHeight] = useState(0);
  const [height, setHeight] = useState(0);
  const [panelHeight, setPanelHeight] = useState(0);
  const { drawn, leaving, onLeft } = useLeavingSheet(map.sheet, over);
  // The screen's controls come back with the whole map: the sheet that slides away keeps its box.
  const [sheetTop, setSheetTop] = useState(top);
  if (!leaving && sheetTop !== top) setSheetTop(top);
  // The camera is given the sheet's room with the press, not once the sheet has come to rest, so it
  // flies once.
  const halfHeight = sheetHeight(Math.max(0, height - top), windowHeight);
  const covered =
    !over || map.sheet === null ? 0 : coveredHeight === 0 ? halfHeight : coveredHeight;
  const insets = useMemo<MapPadding>(
    () => (over ? { ...NO_INSETS, top, bottom: covered } : side ? SIDE_INSETS : NO_INSETS),
    [over, side, top, covered],
  );
  const coveredBy = useMemo(
    () => (side ? [{ ...SIDE_BOX, height: panelHeight }] : []),
    [side, panelHeight],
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
    <View
      style={PANE}
      onLayout={(event) => {
        setHeight(event.nativeEvent.layout.height);
      }}
    >
      {props !== null && mounts && parts !== null ? (
        <parts.OfficeMap
          {...props}
          ref={mapRef}
          testID={EXPLORE_TEST_IDS.map}
          insets={insets}
          coveredBy={coveredBy}
          {...(topAway === undefined ? {} : { topAway })}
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
      {over && drawn !== null ? (
        // At its highest the sheet stands below the screen's controls.
        <View style={[SHEET_ROOM, { top: sheetTop }]} pointerEvents="box-none">
          <ExploreSheet
            sheet={drawn}
            issueId={mapIssueOf(map, selectedIssueId)}
            ctx={ctx}
            onCoveredHeightChange={setCoveredHeight}
            halfHeight={halfHeight}
            leaving={leaving}
            onLeft={onLeft}
          />
        </View>
      ) : null}
      {side && map.sheet !== null ? (
        <SidePanel onHeight={setPanelHeight}>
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
