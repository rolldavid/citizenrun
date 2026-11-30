import type { CardContext } from '@citizenrun/cards';
import { useMemo, useState } from 'react';
import type { JSX, RefObject } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import type { MapPadding } from '@/platform/map';
import { useGestureParts } from '@/ui/components/gesture-parts-loader';

import type { OfficeMapHandle } from '../map/office-map.types';
import type { ExploreMap, ExploreMapSheet } from '../view-models/explore.types';

import { EXPLORE_TEST_IDS } from './explore-test-ids';
import { useExploreMapParts } from './explore-map-loader';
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
  /** 'over': the sheet of a selected place lies over the map. 'beside': the results column draws it. */
  sheet: 'over' | 'beside';
};

export type ExploreSheetProps = {
  sheet: ExploreMapSheet;
  /** The issue the map is colored by; null is "My issues". */
  issueId: string | null;
  ctx: CardContext;
  onCoveredHeightChange?: (height: number) => void;
};

const PANE: ViewStyle = { flex: 1, overflow: 'hidden' };
const NO_INSETS: MapPadding = { top: 0, right: 0, bottom: 0, left: 0 };

/** The issue the map is colored by: the map's own while it is drawn, else the chip's. */
export function mapIssueOf(map: ExploreMap, selectedIssueId: string | null): string | null {
  return map.props === null ? selectedIssueId : map.props.colorBy.issueId;
}

/**
 * The offices of the selected place, as C-MapSheet: a sheet over the map on a phone and a tablet,
 * a panel in the results column on a desktop. It draws once the sheet's code has loaded.
 */
export function ExploreSheet({
  sheet,
  issueId,
  ctx,
  onCoveredHeightChange,
}: ExploreSheetProps): JSX.Element | null {
  const { t } = useExploreT();
  const parts = useGestureParts(true);
  if (parts === null) {
    return null;
  }
  return (
    <parts.MapSheet
      {...presentSheet(sheet, { issueId }, t, ctx)}
      testID={EXPLORE_TEST_IDS.mapSheet}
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
}: ExploreMapPaneProps): JSX.Element {
  const over = sheet === 'over';
  /** What the sheet last said it covers; 0 while there is none. */
  const [coveredHeight, setCoveredHeight] = useState(0);
  const insets = useMemo<MapPadding>(
    () => (over ? { ...NO_INSETS, bottom: coveredHeight } : NO_INSETS),
    [over, coveredHeight],
  );
  // The sheet's code is asked for as soon as the map is shown, so a first selection finds it.
  useGestureParts(true);
  useNearMeToast(map.nearMe.failure);

  const { props } = map;
  const mounts = props !== null && map.status !== 'unsupported';
  // The map's code is a chunk of its own: until it has loaded, the pane shows a loading map.
  const parts = useExploreMapParts(mounts);
  return (
    <View style={PANE}>
      {props !== null && mounts && parts !== null ? (
        <parts.OfficeMap {...props} ref={mapRef} testID={EXPLORE_TEST_IDS.map} insets={insets} />
      ) : mounts ? (
        <ExploreMapStandIn state="loading" onRetry={map.onRetry} />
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
    </View>
  );
}
