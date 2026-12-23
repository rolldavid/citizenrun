import type { CardContext } from '@citizenrun/cards';
import { assertNever } from '@citizenrun/shared';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { JSX, RefObject } from 'react';
import { View } from 'react-native';
import type { TextInstance, ViewStyle } from 'react-native';

import { useDailyLimit } from '@/lib/daily-limit';
import { navigateTo, signInHref, useScreenFocused } from '@/lib/navigation';
import { useNow } from '@/lib/now';
import { explorePathOf } from '@/lib/pending-action';
import { head } from '@/platform/head';
import { EmptyState } from '@/ui/components/empty-state';
import { Rule } from '@/ui/components/rule';
import { Text } from '@/ui/components/text';
import { Screen } from '@/ui/components/screen';
import { useFocusOnMount } from '@/ui/focus';
import { useBreakpoint } from '@/ui/shells/use-breakpoint';
import type { Layout } from '@/ui/shells/use-breakpoint';
import { useShortcut } from '@/ui/shortcuts';
import { radius, size, space, rule } from '@/ui/tokens';

import { ExploreChipRow } from '../components/explore-chip-row';
import { ExploreGrid } from '../components/explore-grid';
import { ExploreLoading } from '../components/explore-loading';
import { ExploreMapPane, ExploreSheet, mapIssueOf } from '../components/explore-map-pane';
import { ExploreResultsBar, ExploreResultsHeading } from '../components/explore-results-bar';
import { ExploreSearchResults } from '../components/explore-search-results';
import { ExploreControlRow, ExploreSearchRow } from '../components/explore-search-row';
import type { ExploreFieldState } from '../components/explore-search-row';
import { EXPLORE_TEST_IDS } from '../components/explore-test-ids';
import { errorSentence } from '../components/present-explore';
import { useExploreT } from '../components/use-explore-t';
import { useSearchFieldFocus } from '../components/use-search-field-focus';
import { useWideMap } from '../components/wide-map-session';
import type { OfficeMapHandle } from '../map/office-map.types';
import type { ExploreViewModel } from '../view-models/explore.types';
import { useExploreViewModel } from '../view-models/use-explore-view-model';

export type ExploreScreenProps = { office?: string | null; view: 'map' | null };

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
};

const FILL: ViewStyle = { flex: 1, minHeight: 0 };
// The chip row measures its chips in a row nobody sees, which runs past the screen's edge, and a
// phone's grid runs a hair past both: neither may widen the page.
const CUT: ViewStyle = { overflow: 'hidden' };
const STATE: ViewStyle = { flex: 1, justifyContent: 'center' };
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
/** A tile's width in a grid that has the whole screen: as wide as beside the map. */
const ALONE_TILE = size.explore.fieldMin;

/** How many tiles of `tile` points or more stand in `width`, from two to five. */
function columnsIn(width: number, tile: number): 2 | 3 | 4 | 5 {
  const fit = Math.floor((width + space.x2) / (tile + space.x2));
  return fit >= 5 ? 5 : fit === 4 ? 4 : fit === 3 ? 3 : 2;
}

/** Whether a phone's two tiles fit with room at their sides; a narrower one's run edge to edge. */
function hasSideRoom(layout: Layout): boolean {
  return (layout.mainWidth - 2 * space.x3 - space.x2) / 2 >= size.canvasMinCell;
}

/** Moves focus to the screen's heading as the screen mounts, so a screen reader announces it. */
function HeadingFocus({ target }: { target: RefObject<TextInstance | null> }): null {
  useFocusOnMount(target);
  return null;
}

/** A phone: one column, the grid or the map under the rows of controls. */
function PhoneLayout({ vm, mapRef, field, headingRef, ctx }: LayoutProps): JSX.Element {
  const layout = useBreakpoint();
  const { data } = vm;
  const { search, map } = data;
  // What runs to the screen's edges leaves the gutters the screen holds its rows in.
  const bleed: ViewStyle = { marginHorizontal: -layout.gutter };
  const showMap = data.mode === 'map' && map.status !== 'unsupported';
  const roomy = hasSideRoom(layout);

  let body: JSX.Element;
  if (search.active) {
    body = (
      <View style={FILL}>
        <ExploreSearchResults search={search} field={field} ctx={ctx} />
      </View>
    );
  } else if (showMap) {
    body = (
      <>
        <View style={bleed}>
          <Rule variant="strong" />
        </View>
        {/* The map is no child of a scroll view: its sheet scrolls and the map pans. */}
        <View style={[FILL, bleed]}>
          <ExploreMapPane
            map={map}
            mapRef={mapRef}
            selectedIssueId={data.selectedIssueId}
            stale={vm.stale}
            ctx={ctx}
            sheet="over"
            wide={null}
          />
        </View>
      </>
    );
  } else {
    body = (
      <View style={[FILL, roomy ? { marginHorizontal: space.x3 - layout.gutter } : bleed]}>
        <ExploreGrid
          data={data}
          refreshing={vm.refreshing}
          ctx={ctx}
          columns={2}
          form={roomy ? 'column' : 'edge'}
        />
      </View>
    );
  }

  return (
    <Screen
      width="full"
      appBar={null}
      scroll={false}
      offline={vm.stale}
      testID={EXPLORE_TEST_IDS.screen}
    >
      {/* The screen from edge to edge: what a row lays out past an edge is cut there. */}
      <View style={[FILL, CUT, bleed, { paddingHorizontal: layout.gutter }]}>
        <ExploreSearchRow data={data} field={field} />
        {search.active ? null : (
          <>
            {/* The chips scroll sideways from edge to edge. */}
            <View style={bleed}>
              <ExploreChipRow data={data} />
            </View>
            <ExploreResultsBar data={data} headingRef={headingRef} switches={true} />
          </>
        )}
        {body}
      </View>
    </Screen>
  );
}

/**
 * A tablet and a desktop: the list and the map together. On a desktop one row of controls, then the
 * results column with the map at its right, to the window's edges. On a tablet two rows of
 * controls, then the map as a card over the grid. The wide map hides the list on both.
 */
function PairLayout({
  vm,
  screenFocused,
  mapRef,
  field,
  headingRef,
  ctx,
}: LayoutProps): JSX.Element {
  const { t } = useExploreT();
  const layout = useBreakpoint();
  const { data } = vm;
  const { search, map } = data;
  const { sheet } = map;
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
      description: sheet !== null ? t('explore:map.showWholeMap') : t('explore:map.wideOff'),
      handler: () => {
        if (sheet === null) {
          setWide(false);
          return;
        }
        sheet.onClose();
        // The panel over the wide map is gone: the keys go back to the map it lay on.
        if (wide) mapRef.current?.focusCanvas?.();
      },
    },
    screenFocused && mapShown && (sheet !== null || wide),
  );

  // A selected place puts its offices where the grid stands, in the map's own order.
  const place = mapShown && sheet !== null ? sheet : null;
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

  let results: JSX.Element;
  if (search.active) {
    results = <ExploreSearchResults search={search} field={field} ctx={ctx} />;
  } else if (place !== null) {
    results = (
      <>
        {/* The panel's own head names the place and gives the whole map back. */}
        {unseenHeading}
        <View style={FILL}>
          <ExploreSheet
            sheet={place}
            issueId={mapIssueOf(map, data.selectedIssueId)}
            ctx={ctx}
            initialDetent="full"
          />
        </View>
      </>
    );
  } else {
    results = (
      <>
        <ExploreResultsBar data={data} headingRef={headingRef} />
        <View style={FILL}>
          <ExploreGrid
            data={data}
            refreshing={vm.refreshing}
            ctx={ctx}
            columns={columns}
            form="column"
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
      <Screen
        width="split"
        appBar={null}
        scroll={false}
        offline={vm.stale}
        testID={EXPLORE_TEST_IDS.screen}
      >
        <View style={[FILL, CUT]}>
          <View style={{ paddingHorizontal: layout.gutter }}>
            <ExploreControlRow data={data} field={field} />
          </View>
          <View style={PANES}>
            {/* The list is hidden, and its heading with it: the screen keeps a heading to read. */}
            {wide ? unseenHeading : <View style={column}>{results}</View>}
            {mapShown ? <View style={MAP_BESIDE}>{mapPane}</View> : null}
          </View>
        </View>
      </Screen>
    );
  }

  const card: ViewStyle = wide
    ? { flex: 1, marginBottom: layout.gutter }
    : { height: Math.min(size.explore.mapHeight, Math.round(layout.freeHeight * MAP_CARD_SHARE)) };
  return (
    <Screen
      width="full"
      appBar={null}
      scroll={false}
      offline={vm.stale}
      testID={EXPLORE_TEST_IDS.screen}
    >
      <View
        style={[FILL, CUT, { marginHorizontal: -layout.gutter, paddingHorizontal: layout.gutter }]}
      >
        <ExploreSearchRow data={data} field={field} />
        {search.active ? null : (
          <View style={CHIPS_OVER_MAP}>
            <ExploreChipRow data={data} />
          </View>
        )}
        {mapShown ? <View style={[MAP_CARD, card]}>{mapPane}</View> : null}
        {wide ? unseenHeading : <View style={UNDER_MAP}>{results}</View>}
      </View>
    </Screen>
  );
}

/** The ready screen: what both layouts share, which outlives a change of width. */
function ExploreReady({ vm, mapRef, screenFocused, fieldFocus }: ReadyProps): JSX.Element {
  const { locale } = useExploreT();
  const layout = useBreakpoint();
  const now = useNow();
  const ctx = useMemo<CardContext>(() => ({ locale, now }), [locale, now]);
  const { search } = vm.data;
  const { t } = useExploreT();
  const seq = vm.data.map.clearedSeq;
  const previousClear = useRef(seq);
  useEffect(() => {
    if (seq > previousClear.current && screenFocused) mapRef.current?.focusCanvas?.();
    previousClear.current = seq;
  }, [mapRef, seq, screenFocused]);

  /** What is typed in the search field. It is held here and never leaves the screen. */
  const [text, setText] = useState('');
  /** Counts the times search was cancelled: each gives the field a new key, so it lets go of focus. */
  const [cancels, setCancels] = useState(0);
  const [wasActive, setWasActive] = useState(search.active);
  if (wasActive !== search.active) {
    setWasActive(search.active);
    // Search was closed for the viewer (a place was chosen, an office opened): the field empties.
    if (!search.active && text !== '') setText('');
  }

  const headingRef = useRef<TextInstance | null>(null);
  // A screen that opens to search gives its focus to the field, not to the heading.
  const [headingTakesFocus] = useState(() => !fieldFocus.autoFocus);

  const field: ExploreFieldState = {
    text,
    onText: setText,
    fieldKey: `${fieldFocus.fieldKey}-${String(cancels)}`,
    autoFocus: fieldFocus.autoFocus,
    slashShortcut: screenFocused,
    onCancel: () => {
      setText('');
      setCancels((count) => count + 1);
      search.onClose();
    },
  };

  const Arrangement = layout.breakpoint === 'compact' ? PhoneLayout : PairLayout;
  return (
    <>
      <Arrangement
        vm={vm}
        screenFocused={screenFocused}
        mapRef={mapRef}
        field={field}
        headingRef={headingRef}
        ctx={ctx}
      />
      <View
        role="status"
        testID="explore.map-cleared"
        aria-live="polite"
        pointerEvents="none"
        style={UNSEEN}
      >
        {seq > 0 ? (
          <Text key={seq} role="caption">
            {t('explore:map.selectionCleared')}
          </Text>
        ) : null}
      </View>
      {headingTakesFocus ? <HeadingFocus target={headingRef} /> : null}
    </>
  );
}

/** The day's reading was done before Explore had anything to show: an account goes on, or tomorrow does. */
function ExploreUsedUp(): JSX.Element {
  const { t } = useExploreT();
  const isVisitor = useDailyLimit()?.isVisitor ?? false;
  return (
    <Screen width="full" appBar={null} scroll={false} testID={EXPLORE_TEST_IDS.screen}>
      <View style={STATE}>
        <EmptyState
          headingLevel={1}
          title={
            isVisitor
              ? t('common:ui.dailyLimit.visitorTitle')
              : t('common:ui.dailyLimit.accountTitle')
          }
          body={
            isVisitor
              ? t('common:ui.dailyLimit.visitorBody')
              : t('common:ui.dailyLimit.accountBody')
          }
          {...(isVisitor
            ? {
                action: {
                  label: t('common:ui.visitor.signUp'),
                  onPress: () => {
                    navigateTo(signInHref(explorePathOf(null)));
                  },
                  testID: EXPLORE_TEST_IDS.limitSignUp,
                },
              }
            : {})}
          testID={EXPLORE_TEST_IDS.limit}
        />
      </View>
    </Screen>
  );
}

/** SCR-explore: every state of the screen, drawn from its view-model. */
export function ExploreScreenView({
  vm,
  mapRef,
}: {
  vm: ExploreViewModel;
  mapRef?: RefObject<OfficeMapHandle | null>;
}): JSX.Element {
  const { t } = useExploreT();
  const ownMapRef = useRef<OfficeMapHandle | null>(null);
  const screenFocused = useScreenFocused();
  const fieldFocus = useSearchFieldFocus(vm.status === 'ready' ? vm.data.search.focusSeq : 0);

  switch (vm.status) {
    case 'loading':
      return <ExploreLoading />;
    case 'error':
      if (vm.code === 'daily_limit_reached') return <ExploreUsedUp />;
      return (
        <Screen width="full" appBar={null} scroll={false} testID={EXPLORE_TEST_IDS.screen}>
          <View style={STATE}>
            <EmptyState
              kind="error"
              art="chair"
              headingLevel={1}
              title={t('common:states.errorTitle')}
              body={errorSentence(vm.code, t)}
              action={{
                label: t('common:ui.retry'),
                onPress: vm.onRetry,
                testID: EXPLORE_TEST_IDS.retry,
              }}
            />
          </View>
        </Screen>
      );
    case 'offline':
      return (
        <Screen width="full" appBar={null} scroll={false} testID={EXPLORE_TEST_IDS.screen}>
          <View style={STATE}>
            <EmptyState
              art="chair"
              headingLevel={1}
              title={t('common:states.offlineTitle')}
              body={t('common:states.offlineBody')}
              action={{
                label: t('common:ui.retry'),
                onPress: vm.onRetry,
                testID: EXPLORE_TEST_IDS.retry,
              }}
            />
          </View>
        </Screen>
      );
    case 'ready':
      return (
        <ExploreReady
          vm={vm}
          mapRef={mapRef ?? ownMapRef}
          screenFocused={screenFocused}
          fieldFocus={fieldFocus}
        />
      );
    default:
      return assertNever(vm);
  }
}

/** SCR-explore: the route's screen. */
export function ExploreScreen({ view, office = null }: ExploreScreenProps): JSX.Element {
  const { t } = useExploreT();
  const mapRef = useRef<OfficeMapHandle | null>(null);
  const vm = useExploreViewModel({ view, office, mapRef });
  return (
    <>
      <head.Title>{t('common:documentTitle', { title: t('explore:documentTitle') })}</head.Title>
      <ExploreScreenView vm={vm} mapRef={mapRef} />
    </>
  );
}
