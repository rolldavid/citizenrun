import type { CardContext } from '@citizenrun/cards';
import { assertNever } from '@citizenrun/shared';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { JSX, RefObject } from 'react';
import { View } from 'react-native';
import type { TextInstance, ViewStyle } from 'react-native';

import { useScreenFocused } from '@/lib/navigation';
import { useNow } from '@/lib/now';
import { head } from '@/platform/head';
import { Button } from '@/ui/components/button';
import { EmptyState } from '@/ui/components/empty-state';
import { Rule } from '@/ui/components/rule';
import { Text } from '@/ui/components/text';
import { Screen } from '@/ui/components/screen';
import { useFocusOnMount } from '@/ui/focus';
import { useBreakpoint } from '@/ui/shells/use-breakpoint';
import { useShortcut } from '@/ui/shortcuts';
import { radius, size, space, rule } from '@/ui/tokens';

import { ExploreChipRow, ExploreSortChips } from '../components/explore-chip-row';
import { ExploreFilters } from '../components/explore-filters';
import { ExploreGrid } from '../components/explore-grid';
import { ExploreLoading } from '../components/explore-loading';
import { ExploreMapPane, ExploreSheet, mapIssueOf } from '../components/explore-map-pane';
import { ExploreResultsBar, ExploreResultsHead } from '../components/explore-results-bar';
import { ExploreSearchResults } from '../components/explore-search-results';
import { ExploreSearchField, ExploreSearchRow } from '../components/explore-search-row';
import type { ExploreFieldState } from '../components/explore-search-row';
import { EXPLORE_TEST_IDS } from '../components/explore-test-ids';
import {
  errorSentence,
  presentFilterButtonLabel,
  presentScopeSentence,
} from '../components/present-explore';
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
// A tablet's rows and its grid keep to the feed's measure, in the middle of the screen.
const COLUMN: ViewStyle = { width: size.feedColumn, maxWidth: '100%', alignSelf: 'center' };
const STATE: ViewStyle = { flex: 1, justifyContent: 'center' };
// The sort chips under the issue chips, a row of their own.
const SORT_ROW: ViewStyle = { paddingTop: space.x2 };

const TOP_ROW: ViewStyle = {
  flexDirection: 'row',
  alignItems: 'center',
  gap: space.x3,
  paddingVertical: space.x3,
};
const TOP_FIELD: ViewStyle = { width: size.filterPanel };
const TOP_CHIPS: ViewStyle = { flex: 1, minWidth: 0 };
const PANES: ViewStyle = {
  flex: 1,
  minHeight: 0,
  flexDirection: 'row',
  gap: space.x6,
  paddingVertical: space.x4,
};
const PANES_ALONE: ViewStyle = { justifyContent: 'center' };
// What a screen reader reads and the eye does not: one point, cut.
const UNSEEN: ViewStyle = {
  position: 'absolute',
  width: rule.hairline,
  height: rule.hairline,
  overflow: 'hidden',
};
const MIN_GRID = 2 * size.canvasMinCell + space.x2;
const MIN_MAP = size.filterPanel;
const RESULTS: ViewStyle = { width: size.exploreResults.two, flexShrink: 1, minWidth: MIN_GRID };
const RESULTS_ALONE: ViewStyle = { width: size.feedColumn, flexShrink: 1 };
// The map stays in place beside the results, which scroll: a rounded surface with no edge.
const MAP_PANEL: ViewStyle = {
  flex: 1,
  minWidth: MIN_MAP,
  borderRadius: radius.card,
  overflow: 'hidden',
};

/** Moves focus to the screen's heading as the screen mounts, so a screen reader announces it. */
function HeadingFocus({ target }: { target: RefObject<TextInstance | null> }): null {
  useFocusOnMount(target);
  return null;
}

/** A phone and a tablet: one column, the grid or the map under the three rows. */
function NarrowLayout({ vm, mapRef, field, headingRef, ctx }: LayoutProps): JSX.Element {
  const layout = useBreakpoint();
  const { data } = vm;
  const { search, map } = data;
  const compact = layout.breakpoint === 'compact';
  const column = compact ? null : COLUMN;
  // What runs to the screen's edges leaves the gutters the screen holds its rows in.
  const bleed: ViewStyle = { marginHorizontal: -layout.gutter };
  const showMap = data.mode === 'map' && map.status !== 'unsupported';

  let body: JSX.Element;
  if (search.active) {
    body = (
      <View style={[FILL, column]}>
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
      <View style={[FILL, compact ? bleed : column]}>
        <ExploreGrid
          data={data}
          refreshing={vm.refreshing}
          ctx={ctx}
          form={compact ? 'edge' : 'column'}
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
        <View style={column}>
          <ExploreSearchRow data={data} field={field} />
          {search.active ? null : (
            <>
              {/* A phone's chips scroll sideways from edge to edge. */}
              <View style={compact ? bleed : null}>
                <ExploreChipRow data={data} />
              </View>
              {/* The sorts order the grid; the map has no order to change. */}
              {showMap ? null : (
                <View style={[SORT_ROW, compact ? bleed : null]}>
                  <ExploreSortChips data={data} />
                </View>
              )}
              <ExploreResultsBar data={data} headingRef={headingRef} />
            </>
          )}
        </View>
        {body}
      </View>
      <ExploreFilters data={data} />
    </Screen>
  );
}

/** A desktop: the top row, then the results column beside the map. */
function WideLayout({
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
  const mapShown = map.status !== 'unsupported';
  // The wide map (D-1087): the list is hidden and the map fills its place. Search still needs the
  // column, so it comes back while search is open.
  const [wideChosen, setWide] = useWideMap();
  const wide = wideChosen && mapShown && !search.active;
  const { sheet } = map;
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
    // The filter panel beside the list is closed by the key first, on its own.
    screenFocused && mapShown && !data.filtersOpen && (sheet !== null || wide),
  );
  // Leave room for both grid cells and the map controls even at the first desktop width.
  const dialogFilters =
    mapShown &&
    layout.mainWidth - 2 * layout.gutter < size.filterPanel + MIN_GRID + MIN_MAP + 2 * space.x6;

  // A selected place puts its offices in the column, in the map's own order.
  const placeShown = mapShown && map.sheet !== null;
  let results: JSX.Element;
  if (search.active) {
    results = <ExploreSearchResults search={search} field={field} ctx={ctx} />;
  } else {
    results = (
      <>
        <ExploreResultsHead data={data} headingRef={headingRef} sortable={!placeShown} />
        {placeShown && map.sheet !== null ? (
          <ExploreSheet
            sheet={map.sheet}
            issueId={mapIssueOf(map, data.selectedIssueId)}
            ctx={ctx}
          />
        ) : (
          <View style={FILL}>
            <ExploreGrid data={data} refreshing={vm.refreshing} ctx={ctx} form="column" />
          </View>
        )}
      </>
    );
  }

  return (
    <Screen
      width="split"
      appBar={null}
      scroll={false}
      offline={vm.stale}
      testID={EXPLORE_TEST_IDS.screen}
    >
      <View style={[FILL, CUT, { paddingHorizontal: layout.gutter }]}>
        <View style={TOP_ROW}>
          <View style={TOP_FIELD}>
            <ExploreSearchField search={search} field={field} />
          </View>
          <View style={TOP_CHIPS}>
            <ExploreChipRow data={data} />
          </View>
          <Button
            variant="secondary"
            icon="filter"
            label={presentFilterButtonLabel(data.activeFilterCount, t)}
            onPress={data.filtersOpen ? data.onCloseFilters : data.onOpenFilters}
            testID={EXPLORE_TEST_IDS.filterOpen}
          />
        </View>
        <View style={{ marginHorizontal: -layout.gutter }}>
          <Rule variant="strong" />
        </View>
        <View style={[PANES, mapShown ? null : PANES_ALONE]}>
          <ExploreFilters data={data} dialog={dialogFilters} />
          {wide ? (
            // The list is hidden, and its heading with it: the screen keeps a heading to read.
            <View style={UNSEEN} pointerEvents="none">
              <Text role="heading" heading={1} ref={headingRef}>
                {presentScopeSentence(data, t)}
              </Text>
            </View>
          ) : (
            <View style={mapShown ? RESULTS : RESULTS_ALONE}>{results}</View>
          )}
          {mapShown ? (
            <View style={MAP_PANEL}>
              <ExploreMapPane
                map={map}
                mapRef={mapRef}
                selectedIssueId={data.selectedIssueId}
                stale={vm.stale}
                ctx={ctx}
                sheet={wide ? 'side' : 'beside'}
                wide={{
                  on: wide,
                  onToggle: () => {
                    setWide(!wide);
                  },
                }}
              />
            </View>
          ) : null}
        </View>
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

  const Layout = layout.breakpoint === 'expanded' ? WideLayout : NarrowLayout;
  return (
    <>
      <Layout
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
