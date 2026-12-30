import type { CardContext } from '@citizenrun/cards';
import type { ExplorePhase } from '@citizenrun/shared';
import { useIsFocused } from 'expo-router';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { JSX, RefObject } from 'react';
import { View } from 'react-native';
import type { LayoutChangeEvent, TextInstance, ViewInstance, ViewStyle } from 'react-native';
import Animated from 'react-native-reanimated';

import { useOfficeNow } from '@/lib/filing-clock';
import { EdgeFade } from '@/ui/components/edge-fade';
import { EmptyState } from '@/ui/components/empty-state';
import { IconButton } from '@/ui/components/icon-button';
import { KeptTextsContext, newKeptTexts } from '@/ui/components/kept-text';
import { ListUnderContext } from '@/ui/components/list-under';
import { Screen } from '@/ui/components/screen';
import { Text } from '@/ui/components/text';
import { elevationStyle } from '@/ui/elevation';
import { useFocusOnMount } from '@/ui/focus';
import { useShell } from '@/ui/shells/app-shell';
import { useBreakpoint } from '@/ui/shells/use-breakpoint';
import { useShortcut } from '@/ui/shortcuts';
import { useTheme } from '@/ui/theme';
import { mapStyle, radius, rule, size, space, z } from '@/ui/tokens';

import type { OfficeMapHandle } from '../map/office-map.types';
import type { ExploreViewModel } from '../view-models/explore.types';

import { useExploreAppBar } from './explore-app-bar';
import { useExploreChoices, useExploreChoicesAhead } from './explore-choices-loader';
import { ExploreGrid } from './explore-grid';
import { ExploreMapPane, ExploreSheet, mapIssueOf, placeToSay } from './explore-map-pane';
import { ExploreModeSwitch, ExploreResultsBar, ExploreResultsHeading } from './explore-results-bar';
import { ExploreControls } from './explore-search-row';
import type { ExploreFieldState } from './explore-search-row';
import type { ExploreSearchResultsProps } from './explore-search-results';
import { EXPLORE_TEST_IDS } from './explore-test-ids';
import { ExploreTopics } from './explore-topics';
import { MeasuredRow } from './measured-row';
import { phoneGrid } from './phone-grid';
import { errorSentence, useExploreT } from './use-explore-t';
import { useLeavingSheet } from './use-leaving-sheet';
import type { useSearchFieldFocus } from './use-search-field-focus';
import { useTopAway } from './use-top-away';
import { useNearMeToast } from './use-near-me-toast';
import type { TopAway } from './use-top-away';
import { useWideMap } from './wide-map-session';

// What Explore draws once its offices have answered: the rows of controls, the grid, the map's
// pane and the search. The screen loads it on demand, by './explore-ready-loader' (D-448).

type ReadyExplore = Extract<ExploreViewModel, { status: 'ready' }>;
type FieldFocus = ReturnType<typeof useSearchFieldFocus>;

type ReadyProps = {
  vm: ReadyExplore;
  mapRef: RefObject<OfficeMapHandle | null>;
  /** Explore is the screen in front. */
  screenFocused: boolean;
  fieldFocus: FieldFocus;
};

type LayoutProps = {
  vm: ReadyExplore;
  /** Explore is the screen in front. */
  screenFocused: boolean;
  mapRef: RefObject<OfficeMapHandle | null>;
  field: ExploreFieldState;
  headingRef: RefObject<TextInstance | null>;
  ctx: CardContext;
  /** How high the row of the search field is. */
  controlsHeight: number;
  /** On a phone, how the header and the search row go out of the way. */
  top: TopAway;
  /** The list lies under the rows over it, as the map does, and those move out of its way. */
  listUnder: boolean;
  onRowsHeight: (height: number) => void;
  rowsHeight: number;
};

const FILL: ViewStyle = { flex: 1, minHeight: 0 };
// The chip row measures its chips in a row nobody sees, which runs past the screen's edge, and a
// phone's grid runs a hair past both: neither may widen the page.
const CUT: ViewStyle = { overflow: 'hidden' };
// Over a phone's map the screen's controls float, on one line with the map's own at both sides.
const FLOATING: ViewStyle = {
  position: 'absolute',
  left: mapStyle.controlInset,
  right: mapStyle.controlInset,
  zIndex: z.sticky,
};
// Over a phone's list they stand on a ground of their own.
const OVER_LIST: ViewStyle = { position: 'absolute', left: 0, right: 0, zIndex: z.sticky };
// The issues scroll out at the left edge of the screen; the switch keeps its place at the right.
const FLOATING_ROW: ViewStyle = {
  position: 'absolute',
  left: 0,
  right: mapStyle.controlInset,
  zIndex: z.sticky,
  flexDirection: 'row',
  alignItems: 'center',
};
// The switch stands over the end of the issues, which fade into the page before they reach it.
const MODE_OVER: ViewStyle = {
  position: 'absolute',
  right: 0,
  top: 0,
  bottom: 0,
  justifyContent: 'center',
};
const MODE_FACE: ViewStyle = { borderRadius: radius.control };
const MODE_GROUP: ViewStyle = { flexDirection: 'row', alignItems: 'center', gap: space.x2 };
const ISSUES_FADE = space.x8;
// From the fade to the edge of the screen, and down to the level bar.
const ISSUES_END: ViewStyle = {
  position: 'absolute',
  top: 0,
  right: -mapStyle.controlInset,
  bottom: -mapStyle.controlInset,
};
const ISSUES: ViewStyle = { flex: 1, minWidth: 0 };
const PANES: ViewStyle = { flex: 1, minHeight: 0, flexDirection: 'row' };
// What a screen reader reads and the eye does not: one point, cut.
const UNSEEN: ViewStyle = {
  position: 'absolute',
  width: rule.hairline,
  height: rule.hairline,
  overflow: 'hidden',
};
// The results' own room at their right, before the map.
const RESULTS_END: ViewStyle = { paddingRight: space.x4 };
// The map runs to the window's right and bottom edges: only its corner at the controls is rounded.
const MAP_BESIDE: ViewStyle = {
  flex: 1,
  minWidth: 0,
  borderTopLeftRadius: radius.card,
  overflow: 'hidden',
};
const MAP_CARD: ViewStyle = { borderRadius: radius.card, overflow: 'hidden' };
/** The most of a tablet's height the map over the grid takes: a low window keeps room for the grid. */
const MAP_CARD_SHARE = 0.4;
// Under a tablet's rows of controls and over its map.
const CHIPS_OVER_MAP: ViewStyle = { paddingBottom: space.x3 };
const UNDER_MAP: ViewStyle = { flex: 1, minHeight: 0, paddingTop: space.x2 };
const OVER_RESULTS: ViewStyle = {
  position: 'absolute',
  top: space.x2,
  right: 0,
  bottom: 0,
  left: 0,
};
/** A tile's width in a grid that has the whole screen: as wide as beside the map. */
const ALONE_TILE = size.explore.fieldMin;

/** How many tiles of `tile` points or more stand in `width`, from two to five. */
function columnsIn(width: number, tile: number): 2 | 3 | 4 | 5 {
  const fit = Math.floor((width + space.x2) / (tile + space.x2));
  return fit >= 5 ? 5 : fit === 4 ? 4 : fit === 3 ? 3 : 2;
}

/** Whether the map has a phone's whole screen, with the controls floating on it. */
function mapFills({ mode, search, map }: ReadyExplore['data']): boolean {
  return mode === 'map' && map.status !== 'unsupported' && !search.active;
}

/** Moves focus to the screen's heading as the screen mounts, so a screen reader announces it. */
function HeadingFocus({ target }: { target: RefObject<TextInstance | null> }): null {
  useFocusOnMount(target);
  return null;
}

/** The results of a search, whose code comes with the first one or, more often, before it. */
function SearchResults(props: ExploreSearchResultsProps): JSX.Element {
  const { t } = useExploreT();
  const { parts, failed, retry } = useExploreChoices();
  if (parts !== null) return <parts.ExploreSearchResults {...props} />;
  if (!failed) return <View style={FILL} />;
  return (
    <EmptyState
      kind="error"
      title={t('common:states.errorTitle')}
      body={errorSentence(null, t)}
      action={{
        label: t('common:ui.retry'),
        onPress: retry,
        testID: EXPLORE_TEST_IDS.retry,
      }}
    />
  );
}

/** Under a phone's controls: one column, the grid or the map under the issues. */
function PhoneBody({
  vm,
  mapRef,
  field,
  headingRef,
  ctx,
  controlsHeight,
  top,
  listUnder,
  onRowsHeight,
  rowsHeight,
}: LayoutProps): JSX.Element {
  const layout = useBreakpoint();
  const { data } = vm;
  const { search, map } = data;
  // What runs to the screen's edges leaves the gutters the screen holds its rows in.
  const bleed: ViewStyle = { marginHorizontal: -layout.gutter };
  const theme = useTheme();
  const [rowHeight, setRowHeight] = useState<number>(size.target);
  const [switchWidth, setSwitchWidth] = useState(0);
  const [reading, setReading] = useState<ExplorePhase | null>(null);
  const topicsButton = useRef<ViewInstance | null>(null);
  const [topicsOpen, setTopicsOpen] = useState(false);
  const { t } = useExploreT();
  const issuesEnd = ISSUES_FADE + switchWidth + mapStyle.controlInset;
  const tiles = phoneGrid(layout);
  const under = listUnder
    ? {
        room: top.room + controlsHeight + rowsHeight,
        away: top.distance,
        onScroll: top.onScroll,
      }
    : null;

  let body: JSX.Element;
  if (search.active) {
    body = (
      <View style={FILL}>
        <SearchResults search={search} field={field} ctx={ctx} />
      </View>
    );
  } else if (mapFills(data)) {
    // A chosen place needs the room more than the issues do: they come back with the whole map.
    const issuesShown = map.sheet === null;
    return (
      <>
        <View style={UNSEEN} pointerEvents="none">
          <ExploreResultsHeading
            data={data}
            headingRef={headingRef}
            place={map.sheet?.place?.name ?? null}
          />
        </View>
        {issuesShown ? (
          <Animated.View
            style={[FLOATING_ROW, { top: top.room + controlsHeight }, top.style]}
            pointerEvents="box-none"
            onLayout={(event: LayoutChangeEvent) => {
              setRowHeight(event.nativeEvent.layout.height);
            }}
          >
            <View style={[ISSUES, { marginLeft: mapStyle.controlInset - layout.gutter }]}>
              <ExploreTopics
                data={data}
                floats={true}
                coveredEnd={switchWidth + ISSUES_FADE / 2}
                button={{
                  ref: topicsButton,
                  open: topicsOpen,
                  onClose: () => {
                    setTopicsOpen(false);
                  },
                }}
              />
            </View>
            {switchWidth === 0 ? null : (
              <EdgeFade
                side="after"
                ground={theme.color.bg}
                solidFrom={ISSUES_FADE / issuesEnd}
                style={{ ...ISSUES_END, width: issuesEnd }}
              />
            )}
            <View style={MODE_OVER} pointerEvents="box-none">
              <View
                style={MODE_GROUP}
                onLayout={(event: LayoutChangeEvent) => {
                  setSwitchWidth(event.nativeEvent.layout.width);
                }}
              >
                {data.issuesFailed ? null : (
                  <View
                    ref={topicsButton}
                    style={[
                      MODE_FACE,
                      { backgroundColor: theme.color.surface },
                      elevationStyle(theme.name, 'card'),
                    ]}
                  >
                    <IconButton
                      icon="alignLeft"
                      label={t('explore:topics.open')}
                      onPress={() => {
                        setTopicsOpen(true);
                      }}
                      testID={EXPLORE_TEST_IDS.topicsOpen}
                    />
                  </View>
                )}
                <View style={[MODE_FACE, elevationStyle(theme.name, 'card')]}>
                  <ExploreModeSwitch data={data} short={true} />
                </View>
              </View>
            </View>
          </Animated.View>
        ) : null}
        {/* The map is no child of a scroll view: its sheet scrolls and the map pans. */}
        <View style={[FILL, bleed]}>
          <ExploreMapPane
            map={map}
            mapRef={mapRef}
            selectedIssueId={data.selectedIssueId}
            stale={vm.stale}
            ctx={ctx}
            sheet="over"
            top={top.room + controlsHeight + (issuesShown ? rowHeight : 0)}
            topAway={{ distance: top.distance, style: top.style, onDrag: top.onDrag }}
            wide={null}
          />
        </View>
      </>
    );
  } else {
    body = (
      <View style={[FILL, tiles.box]}>
        <ListUnderContext.Provider value={under}>
          <ExploreGrid
            data={data}
            refreshing={vm.refreshing}
            ctx={ctx}
            columns={2}
            form={tiles.form}
            onReading={setReading}
          />
        </ListUnderContext.Provider>
      </View>
    );
  }

  return (
    <>
      {search.active ? null : (
        <MeasuredRow
          onHeight={onRowsHeight}
          style={
            listUnder
              ? {
                  ...OVER_LIST,
                  top: top.room + controlsHeight,
                  paddingHorizontal: layout.gutter,
                  backgroundColor: theme.color.bg,
                }
              : null
          }
          moved={listUnder ? top.style : null}
          testID={EXPLORE_TEST_IDS.listRows}
        >
          {/* The chips scroll sideways from edge to edge. */}
          <View style={bleed}>
            <ExploreTopics data={data} />
          </View>
          <ExploreResultsBar
            data={data}
            headingRef={headingRef}
            reading={reading}
            switches={true}
          />
        </MeasuredRow>
      )}
      {body}
    </>
  );
}

/**
 * Under the controls of a tablet and a desktop: the list and the map together. On a desktop the
 * results column with the map at its right, to the window's edges. On a tablet the issues, then the
 * map as a card over the grid. The wide map hides the list on both.
 */
function PairBody({ vm, screenFocused, mapRef, field, headingRef, ctx }: LayoutProps): JSX.Element {
  const { t } = useExploreT();
  const layout = useBreakpoint();
  const { data } = vm;
  const { search, map } = data;
  const { sheet } = map;
  const [reading, setReading] = useState<ExplorePhase | null>(null);
  const expanded = layout.breakpoint === 'expanded';
  const canMap = map.status !== 'unsupported';
  // A tablet's search takes the whole screen under its field.
  const mapShown = canMap && (expanded || !search.active);
  // The wide map (D-1087): the list is hidden and the map fills its place. Search still needs the
  // column, so it comes back while search is open.
  const [wideChosen, setWide] = useWideMap();
  const wide = wideChosen && mapShown && !search.active;
  // Escape closes what is open first (an overlay holds the key while it is open): then the
  // selected place, then the wide map.
  useShortcut(
    {
      key: 'Escape',
      description:
        sheet === null
          ? t('explore:map.wideOff')
          : sheet.back == null
            ? t('explore:map.showWholeMap')
            : t('explore:map.backTo', { place: sheet.back }),
      handler: () => {
        if (sheet === null) {
          setWide(false);
          return;
        }
        sheet.onClose();
        // The panel over the wide map is gone: the keys go back to the map it lay on.
        if (wide && sheet.back == null) mapRef.current?.focusCanvas?.();
      },
    },
    screenFocused && mapShown && (sheet !== null || wide),
  );

  // A selected place puts its offices where the grid stands, in the map's own order. On a tablet they
  // lie over the results as a sheet, which slides away over the grid that is back under it.
  const place = mapShown && sheet !== null ? sheet : null;
  const slides = mapShown && !expanded && !wide && !search.active;
  const { drawn, leaving, onLeft } = useLeavingSheet(place, slides);
  const unseenHeading = (
    <View style={UNSEEN} pointerEvents="none">
      <ExploreResultsHeading
        data={data}
        headingRef={headingRef}
        place={place?.place?.name ?? null}
      />
    </View>
  );
  const alone = layout.mainWidth - 2 * layout.gutter;
  const columns = !mapShown
    ? columnsIn(alone, ALONE_TILE)
    : expanded
      ? layout.gridColumns
      : columnsIn(alone, size.canvasMinCell);

  const placeSheet =
    drawn === null ? null : (
      <ExploreSheet
        sheet={drawn}
        issueId={mapIssueOf(map, data.selectedIssueId)}
        ctx={ctx}
        initialDetent="full"
        leaving={leaving}
        onLeft={onLeft}
      />
    );

  let results: JSX.Element;
  if (search.active) {
    results = <SearchResults search={search} field={field} ctx={ctx} />;
  } else if (place !== null) {
    results = (
      <>
        {/* The panel's own head names the place and gives the whole map back. */}
        {unseenHeading}
        {expanded ? <View style={FILL}>{placeSheet}</View> : null}
      </>
    );
  } else {
    results = (
      <>
        <ExploreResultsBar data={data} headingRef={headingRef} reading={reading} />
        <View style={FILL}>
          <ExploreGrid
            data={data}
            refreshing={vm.refreshing}
            ctx={ctx}
            columns={columns}
            form="column"
            onReading={setReading}
          />
        </View>
      </>
    );
  }

  const mapPane = (
    <ExploreMapPane
      map={map}
      mapRef={mapRef}
      selectedIssueId={data.selectedIssueId}
      stale={vm.stale}
      ctx={ctx}
      sheet={wide ? (expanded ? 'side' : 'over') : 'beside'}
      wide={{
        on: wide,
        onToggle: () => {
          setWide(!wide);
        },
      }}
    />
  );

  if (expanded) {
    const column: ViewStyle = mapShown
      ? { width: layout.resultsWidth, paddingLeft: layout.gutter, ...RESULTS_END }
      : { flex: 1, minWidth: 0, paddingHorizontal: layout.gutter };
    return (
      <View style={PANES}>
        {/* The list is hidden, and its heading with it: the screen keeps a heading to read. */}
        {wide ? unseenHeading : <View style={column}>{results}</View>}
        {mapShown ? <View style={MAP_BESIDE}>{mapPane}</View> : null}
      </View>
    );
  }

  const card: ViewStyle = wide
    ? { flex: 1, marginBottom: layout.gutter }
    : { height: Math.min(size.explore.mapHeight, Math.round(layout.freeHeight * MAP_CARD_SHARE)) };
  return (
    <>
      {search.active ? null : (
        <View style={CHIPS_OVER_MAP}>
          <ExploreTopics data={data} />
        </View>
      )}
      {mapShown ? <View style={[MAP_CARD, card]}>{mapPane}</View> : null}
      {wide ? (
        unseenHeading
      ) : (
        <View style={UNDER_MAP}>
          {results}
          {slides && drawn !== null ? (
            <View style={OVER_RESULTS} pointerEvents="box-none">
              {placeSheet}
            </View>
          ) : null}
        </View>
      )}
    </>
  );
}

/**
 * The one time of the grid, the search results, the list of a place and its groups. It is set again
 * with what they show: another choice, more rows or a late answer.
 */
function useExploreNow({ grid, search, map: { sheet } }: ReadyProps['vm']['data']): Date {
  return useOfficeNow([
    ...grid.items.flatMap((cell) =>
      cell.kind === 'office'
        ? [cell.office.office]
        : cell.kind === 'candidate'
          ? [cell.office]
          : [],
    ),
    ...search.offices.map(({ office }) => office),
    ...(sheet?.offices.items ?? []).map(({ office }) => office),
    ...(sheet?.byLevel?.groups ?? []).flatMap(({ offices }) => offices.map(({ office }) => office)),
  ]);
}

/** The ready screen: its row of controls and what every width shares, which outlives a change of it. */
export function ExploreReady({ vm, mapRef, screenFocused, fieldFocus }: ReadyProps): JSX.Element {
  const { locale } = useExploreT();
  const layout = useBreakpoint();
  const now = useExploreNow(vm.data);
  const ctx = useMemo<CardContext>(() => ({ locale, now }), [locale, now]);
  const { search } = vm.data;
  const { t } = useExploreT();
  useNearMeToast(vm.data.map.nearMe.failure);
  const seq = vm.data.map.clearedSeq;
  const previousClear = useRef(seq);
  useEffect(() => {
    if (seq > previousClear.current && screenFocused) mapRef.current?.focusCanvas?.();
    previousClear.current = seq;
  }, [mapRef, seq, screenFocused]);

  const { sheet } = vm.data.map;
  const opened = sheet === null ? null : placeToSay(sheet);
  const said =
    opened === null
      ? sheet === null && seq > 0
        ? t('explore:map.selectionCleared')
        : null
      : opened.count === null
        ? opened.name
        : t('explore:map.placeOpened', { place: opened.name, count: opened.count });

  /** What is typed in the search field. It is held here and never leaves the screen. */
  const [text, setTyped] = useState('');
  /** The kind of result chosen for that text: another text starts with every kind. */
  const [kind, setKind] = useState('all');
  const [keptTexts] = useState(newKeptTexts);
  const setText = (next: string): void => {
    if (next !== text) setKind('all');
    setTyped(next);
  };
  /** Counts the times search was cancelled: each gives the field a new key, so it lets go of focus. */
  const [cancels, setCancels] = useState(0);
  const [wasActive, setWasActive] = useState(search.active);
  if (wasActive !== search.active) {
    setWasActive(search.active);
    // Search was closed for the viewer (a place was chosen, an office opened): the field empties.
    if (!search.active && text !== '') setText('');
  }

  useExploreChoicesAhead(screenFocused);
  const headingRef = useRef<TextInstance | null>(null);
  // A screen that opens to search gives its focus to the field, not to the heading.
  const [headingTakesFocus] = useState(() => !fieldFocus.autoFocus);

  const field: ExploreFieldState = {
    text,
    onText: setText,
    kind,
    onKind: setKind,
    fieldKey: `${fieldFocus.fieldKey}-${String(cancels)}`,
    autoFocus: fieldFocus.autoFocus,
    slashShortcut: screenFocused,
    onCancel: () => {
      setText('');
      setCancels((count) => count + 1);
      search.onClose();
    },
  };

  const appBar = useExploreAppBar();
  const expanded = layout.breakpoint === 'expanded';
  const theme = useTheme();
  const { banner } = useShell();
  const compact = layout.breakpoint === 'compact';
  const floats = compact && mapFills(vm.data);
  const [controlsHeight, setControlsHeight] = useState(0);
  const [rowsHeight, setRowsHeight] = useState(0);
  // What stands above the screen's own content keeps the header where it is.
  const folds = compact && !search.active && !vm.stale && appBar === null && banner === null;
  // Known at the first drawing already, where `screenFocused` comes with the first focus.
  const inFront = useIsFocused();
  const top = useTopAway(folds, !inFront, controlsHeight);
  const listUnder = folds && !floats && controlsHeight > 0 && rowsHeight > 0;
  // The whole map, the other of the two views, and a list that starts anew or has nothing in it open
  // with everything in its place: none of them says that it was scrolled.
  const { back } = top;
  const whole = sheet === null;
  const { run, items } = vm.data.grid;
  const bare = items.length === 0;
  useEffect(() => {
    if (whole) back();
  }, [back, whole, vm.data.mode, run, bare]);
  const Body = layout.breakpoint === 'compact' ? PhoneBody : PairBody;
  // Up to a desktop the screen from edge to edge: what a row lays out past an edge is cut there.
  const edges: ViewStyle | null = expanded
    ? null
    : { marginHorizontal: -layout.gutter, paddingHorizontal: layout.gutter };
  return (
    <View style={[FILL, top.reach > 0 ? { marginTop: -top.reach } : null]}>
      <Screen
        width={expanded ? 'split' : 'full'}
        appBar={appBar}
        scroll={false}
        offline={vm.stale}
        testID={EXPLORE_TEST_IDS.screen}
      >
        <View style={[FILL, CUT, edges]}>
          {/* One element in every layout, so the field keeps its focus from one to the other. */}
          <MeasuredRow
            onHeight={setControlsHeight}
            style={
              floats
                ? { ...FLOATING, top: top.room }
                : listUnder
                  ? {
                      ...OVER_LIST,
                      top: top.room,
                      paddingHorizontal: layout.gutter,
                      backgroundColor: theme.color.bg,
                    }
                  : expanded
                    ? { paddingHorizontal: layout.gutter }
                    : null
            }
            moved={floats || listUnder ? top.style : null}
            onFocus={back}
            testID={EXPLORE_TEST_IDS.controlRow}
          >
            <ExploreControls data={vm.data} field={field} />
          </MeasuredRow>
          <KeptTextsContext.Provider value={keptTexts}>
            <Body
              vm={vm}
              screenFocused={screenFocused}
              mapRef={mapRef}
              field={field}
              headingRef={headingRef}
              ctx={ctx}
              controlsHeight={controlsHeight}
              top={top}
              listUnder={listUnder}
              onRowsHeight={setRowsHeight}
              rowsHeight={rowsHeight}
            />
          </KeptTextsContext.Provider>
        </View>
      </Screen>
      <View
        role="status"
        testID="explore.map-cleared"
        aria-live="polite"
        pointerEvents="none"
        style={UNSEEN}
      >
        {said === null ? null : (
          <Text key={`${String(seq)}-${said}`} role="caption">
            {said}
          </Text>
        )}
      </View>
      {headingTakesFocus ? <HeadingFocus target={headingRef} /> : null}
    </View>
  );
}
