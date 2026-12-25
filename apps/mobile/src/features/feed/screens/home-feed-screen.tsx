import { officeSourceLines } from '@citizenrun/cards';
import { payMinimum } from '@citizenrun/shared';
import type { FilingWindowInput, OfficeSummary, TFunction } from '@citizenrun/shared';
import { createRef, useCallback, useMemo, useState, useEffect, useRef } from 'react';
import type { JSX, RefObject } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import type { ViewInstance, ViewStyle } from 'react-native';
import { NudgeSlot } from '@/features/nudges';
import { movesByKeys, useScreenFocused } from '@/lib/navigation';
import { nextFilingChange } from '@/lib/filing-clock';
import { useNow } from '@/lib/now';
import { head } from '@/platform/head';
import { EmptyState } from '@/ui/components/empty-state';
import { List } from '@/ui/components/list';
import { FeedEnd } from '@/ui/components/feed-end';
import { NewPostsPill } from '@/ui/components/new-posts-pill';
import { Screen, ScreenVisit } from '@/ui/components/screen';
import { SourcesSheet } from '@/ui/components/sources-sheet';
import { showToast } from '@/ui/components/toast';
import { presentSources } from '@/ui/present';
import type { SourceEntry } from '@/ui/present';
import type { AppBarProps } from '@/ui/shells/app-bar';
import { useOnReselect } from '@/ui/shells/reselect';
import { useBreakpoint } from '@/ui/shells/use-breakpoint';
import { size, space } from '@/ui/tokens';
import { HeroSourceScope } from '@/ui/transition';
import { FeedCell } from '../components/feed-cell';
import { FEED_TEST_IDS } from '../components/feed-test-ids';
import { rowKey, rowVideo, useFeedCanvases } from '../components/feed-items';
import type { Row } from '../components/feed-items';
import { HomeAside, HomeAsideLoading } from '../components/home-aside';
import { HomeOverlays } from '../components/home-overlays';
import { newSnapshotAction } from '../components/new-snapshot';
import { homeFilingWindows, isPoster, presentHomeToast } from '../components/present-home';
import { UploadRow } from '../components/upload-row';
import { UploadSaid } from '../components/upload-said';
import type { HomeData, HomeViewModel } from '../view-models/home.types';
import { useHomeViewModel } from '../view-models/use-home-view-model';
const HOME_NAMESPACES = [
  'feed',
  'common',
  'cards',
  'errors',
  'office',
  'post',
  'onboarding',
  'system',
] as const;
// The nudge over the feed stands on the cards' own edges, one feed gap over the first.
const NUDGE_ROOM = {
  compact: { marginHorizontal: space.feedGap, marginBottom: space.feedGap },
  wide: { marginBottom: space.feedGap },
} as const satisfies Record<string, ViewStyle>;
// A state that is the whole screen: in the middle of it.
const WHOLE: ViewStyle = { flex: 1, justifyContent: 'center' };
const TEST_IDS = { sourcesSheet: 'feed.sources-sheet' };
/** Where Messages is before the feed has answered: the inbox. */
const MESSAGES_HREF = '/messages';
/** The Messages button is a link, so a press has nothing more to do. */
function linked(): void {
  // The link navigates.
}
/** Home's bar at compact: the lockup and the way to Messages with its unread count. */
function homeBar(unreadMessages: number, messagesHref: string): AppBarProps {
  return {
    variant: 'home',
    unreadMessages,
    messagesHref,
    partTestIDs: {
      messages: FEED_TEST_IDS.messagesButton,
      messagesBadge: FEED_TEST_IDS.messagesBadge,
    },
    onOpenMessages: linked,
  };
}
function useHomeT(): { t: TFunction; locale: string } {
  const { t, i18n } = useTranslation(HOME_NAMESPACES);
  // The typed t accepts catalog keys only; the presenters pass each key as a plain string.
  return { t: t as unknown as TFunction, locale: i18n.language };
}
function sourceLabels(office: OfficeSummary, t: TFunction): { field: string; label: string }[] {
  return [
    { field: 'payAmountCents', label: t('office:field.payAmountCents') },
    { field: 'payAnnualCents', label: t('office:field.payAnnualCents') },
    // The least the law allows is on the card only where nothing more is known of the pay (D-1111).
    ...(payMinimum(office) === null
      ? []
      : [{ field: 'payMinCents', label: t('office:field.payMinCents') }]),
    { field: 'hoursPerWeek', label: t('office:field.hoursPerWeek') },
    { field: 'filingDeadline', label: t('office:field.filingDeadline') },
    { field: 'filingFeeCents', label: t('office:field.filingFeeCents') },
  ];
}
type Sources = { office: OfficeSummary; open: boolean };
function CardSources({
  sources,
  now,
  onClose,
}: {
  sources: Sources | null;
  now: Date;
  onClose: () => void;
}): JSX.Element {
  const { t, locale } = useHomeT();
  const office = sources?.office ?? null;
  const entries = useMemo<SourceEntry[]>(() => {
    if (office === null) {
      return [];
    }
    const ctx = { locale, now };
    return presentSources(
      office.fieldMeta,
      sourceLabels(office, t),
      t,
      ctx,
      officeSourceLines(office, t, ctx),
    );
  }, [office, t, locale, now]);
  return (
    <SourcesSheet
      open={sources?.open === true}
      onClose={onClose}
      title={t('office:sources.title')}
      sources={entries}
      caution={t('common:confirmBeforeFiling')}
      testID={TEST_IDS.sourcesSheet}
    />
  );
}

/**
 * Where an item's menu stands: the right end of its header. The menu measures its anchor as it
 * opens, so the anchor of an item whose menu is already open says when it is in the page.
 */
function MenuAnchor({
  anchor,
  itemKey,
  top,
  right,
  open,
  onDrawn,
}: {
  anchor: RefObject<ViewInstance | null> | undefined;
  itemKey: string;
  top: number;
  /** How far the card's right edge stands inside the row's. */
  right: number;
  open: boolean;
  onDrawn: (itemKey: string) => void;
}): JSX.Element {
  useEffect(() => {
    if (open) onDrawn(itemKey);
  }, [open, itemKey, onDrawn]);
  return (
    <View
      ref={anchor}
      collapsable={false}
      style={{ position: 'absolute', top, right }}
      {...(open ? { testID: FEED_TEST_IDS.itemMenuAnchor } : {})}
    />
  );
}

// Home's one clock: the canvases, the ledger, the Why sheet and Run all move at a sourced closing
// minute or a midnight in a window's zone, without waiting for focus (L-filing-window-state).
function useHomeNow(data: HomeData): Date {
  const key = JSON.stringify(homeFilingWindows(data.items, data.aside));
  const windows = useMemo(() => JSON.parse(key) as FilingWindowInput[], [key]);
  const nextChange = useCallback((at: Date) => nextFilingChange(windows, at), [windows]);
  return useNow(nextChange);
}

function Ready({ vm }: { vm: Extract<HomeViewModel, { status: 'ready' }> }): JSX.Element {
  const { data } = vm;
  const { t, locale } = useHomeT();
  const { breakpoint } = useBreakpoint();
  const now = useHomeNow(data);
  const focused = useScreenFocused();
  const ctx = useMemo(() => ({ locale, now }), [locale, now]);
  const canvases = useFeedCanvases(data.items, t, ctx);
  const [sources, setSources] = useState<Sources | null>(null);
  const [atTop, setAtTop] = useState(true);
  const [scrollRequest, setScrollRequest] = useState(0);
  const requested = useRef<string | null>(null);
  const snapshot = data.snapshotId;
  const { staleSnapshot, onLoadNewer, toast } = data;
  // Reselect scrolls the list, but must not acknowledge the new-posts pill by loading a page.
  useOnReselect('home', () => {
    if (staleSnapshot && !atTop) requested.current = snapshot;
  });
  const lastToast = useRef<number | null>(null);
  useEffect(() => {
    if (toast !== null && toast.seq !== lastToast.current) {
      lastToast.current = toast.seq;
      showToast(presentHomeToast(toast, t));
    }
  }, [toast, t]);
  const canLoad = focused && !vm.stale && !vm.refreshing;
  useEffect(() => {
    if (
      canLoad &&
      newSnapshotAction(staleSnapshot, atTop, requested.current === snapshot) === 'loadNow'
    ) {
      requested.current = snapshot;
      onLoadNewer();
    }
  }, [atTop, canLoad, staleSnapshot, snapshot, onLoadNewer]);
  const rows = useMemo<readonly Row[]>(
    () => (data.ownNewPost ? [{ kind: 'own', post: data.ownNewPost }, ...data.items] : data.items),
    [data.items, data.ownNewPost],
  );
  // Filtering or hiding the last item can leave a cursor but no list to fire onEndReached.
  const { listStatus, endOfFeed, onEndReached } = data;
  const canPage = canLoad && listStatus === 'ready' && !endOfFeed && !staleSnapshot;
  useEffect(() => {
    if (canPage && rows.length === 0) onEndReached();
  }, [canPage, rows, onEndReached]);
  // One place, one thing at a time: the post on its way or the post that failed, and once it is
  // published the nudge that follows a post, where the row has just left.
  const upload =
    data.upload === null ? (
      <NudgeSlot
        slot="after_post"
        eligible={true}
        room={breakpoint === 'compact' ? NUDGE_ROOM.compact : NUDGE_ROOM.wide}
      />
    ) : (
      <UploadRow upload={data.upload} />
    );
  const anchors = useMemo(
    () => new Map(rows.map((row) => [rowKey(row), createRef<ViewInstance>()])),
    [rows],
  );
  const fallback = useRef<ViewInstance>(null);
  // Share preparation outlives the item menu. A recycled row can disappear before measurement.
  const shareAnchor = useMemo(
    () => ({
      get current() {
        return anchors.get(data.shareItemId ?? '')?.current ?? fallback.current;
      },
    }),
    [anchors, data.shareItemId],
  );
  const selected = rows.find((row) => rowKey(row) === data.openMenuItemId);
  // A menu can be open before its item is drawn. It is handed its anchor again once the item has
  // one: a new object, which the menu measures as it does on opening.
  const [drawnOpen, setDrawnOpen] = useState<string | null>(null);
  const openItem = data.openMenuItemId;
  const menuAnchor = useMemo<RefObject<ViewInstance | null>>(() => {
    const row = anchors.get(openItem ?? '');
    if (row === undefined) return fallback;
    return drawnOpen === openItem
      ? {
          get current() {
            return row.current;
          },
        }
      : row;
  }, [anchors, openItem, drawnOpen]);
  const overlay = !!(
    sources?.open ||
    data.openMenuItemId ||
    data.deletePost ||
    data.why ||
    data.report.target ||
    data.block.target ||
    data.repostFlow.target ||
    data.shareMenu.open
  );
  const aside = data.aside ? (
    // A poster is the gradient surface of its screen, so no featured card stands beside one.
    <HomeAside
      aside={data.aside}
      lead={!data.items.some(isPoster)}
      t={t}
      locale={locale}
      now={now}
    />
  ) : null;
  return (
    <Screen
      width="feed"
      scroll={false}
      appBar={breakpoint === 'compact' ? homeBar(data.unreadMessages, data.messagesHref) : null}
      offline={vm.stale}
      onRetry={data.onLoadNewer}
      aside={aside}
      testID="feed.screen"
    >
      <View style={{ flex: 1 }} testID="feed.home">
        <View
          ref={fallback}
          collapsable={false}
          style={{ position: 'absolute', right: 0, top: 0 }}
        />
        {/* The feed's office cards open their pages by MO-card-to-page. The scope holds the list and
            nothing else: a sheet or a menu opened from an item is drawn outside it. */}
        <HeroSourceScope testID="feed.item-hero">
          <List
            items={rows}
            keyOf={rowKey}
            typeOf={(row) => (row.kind === 'own' ? 'post' : row.kind)}
            videoOf={rowVideo}
            renderItem={(row) => {
              const key = rowKey(row);
              const repost =
                (row.kind === 'post' && row.item.type === 'repost') ||
                (row.kind === 'office' && row.item.type === 'office_share');
              return (
                <View {...(row.kind === 'own' ? { testID: 'feed.own-post' } : {})}>
                  <FeedCell
                    row={row}
                    offline={vm.stale}
                    data={data}
                    screenFocused={focused}
                    canPlay={focused && !overlay}
                    ctx={ctx}
                    t={t}
                    canvases={canvases}
                    onSources={(office) => {
                      setSources({ office, open: true });
                    }}
                  />
                  <MenuAnchor
                    anchor={anchors.get(key)}
                    itemKey={key}
                    top={size.cardHeaderMin + (repost ? size.repostBlock : 0)}
                    right={0}
                    open={key === openItem}
                    onDrawn={setDrawnOpen}
                  />
                </View>
              );
            }}
            separator="dotted"
            loadingShape="card"
            // J and K move between the items while Home is the screen in front. A phone has no such
            // keys: there an item's own box would be one more stop, "Item 1", before every post.
            keyboardItems={movesByKeys()}
            keyboardActive={focused}
            status={listStatus}
            header={upload}
            empty={upload}
            onEndReached={onEndReached}
            onRetryMore={data.onRetryMore}
            onRefresh={data.onRefresh}
            refreshing={vm.refreshing}
            restoreKey="/#feed"
            onVisibleChange={data.onVisibleChange}
            onAtTopChange={setAtTop}
            scrollToTopRequest={scrollRequest}
            end={<FeedEnd text={t('feed:end')} />}
            testID="feed.list"
          />
        </HeroSourceScope>
        <NewPostsPill
          label={t('feed:newPosts')}
          visible={data.staleSnapshot && !atTop}
          onPress={() => {
            setScrollRequest((value) => value + 1);
            // If a reload cannot start yet, let the effect at the top request it once ready.
            requested.current = canLoad ? snapshot : null;
            if (canLoad) onLoadNewer();
          }}
          testID="feed.new-posts"
        />
      </View>
      <CardSources
        sources={sources}
        now={now}
        onClose={() => {
          setSources((last) => (last ? { ...last, open: false } : null));
        }}
      />
      <UploadSaid upload={data.upload} postedSeq={data.postedSeq} />
      <HomeOverlays
        data={data}
        row={selected}
        offline={vm.stale}
        shareAnchor={shareAnchor}
        anchor={menuAnchor}
        now={now}
        t={t}
      />
    </Screen>
  );
}
function HomeStates({ vm }: { vm: HomeViewModel }): JSX.Element {
  const { t } = useHomeT();
  const { breakpoint, showsFeedAside, gutter } = useBreakpoint();
  if (vm.status === 'ready') return <Ready vm={vm} />;
  return (
    <Screen
      width="feed"
      scroll={false}
      appBar={breakpoint === 'compact' ? homeBar(0, MESSAGES_HREF) : null}
      // The skeletons stand where the feed will: beside the right column wherever it is drawn.
      aside={vm.status === 'loading' && showsFeedAside ? <HomeAsideLoading t={t} /> : null}
      testID="feed.screen"
    >
      {vm.status === 'loading' ? (
        <List
          items={[]}
          keyOf={() => ''}
          renderItem={() => <View />}
          status="loading"
          loadingShape="card"
          testID="feed.list"
        />
      ) : (
        // The column runs to the edges on a phone, where the words keep the gutter.
        <View style={[WHOLE, { paddingHorizontal: gutter }]}>
          <EmptyState
            kind={vm.status === 'error' ? 'error' : 'empty'}
            headingLevel={1}
            title={
              vm.status === 'offline'
                ? t('common:states.offlineTitle')
                : t('common:states.errorTitle')
            }
            body={
              vm.status === 'offline'
                ? t('common:states.offlineBody')
                : vm.code === 'handle_change_too_soon'
                  ? t('errors:generic')
                  : t(`errors:${vm.code}`)
            }
            action={{ label: t('common:ui.retry'), onPress: vm.onRetry, testID: 'feed.retry' }}
          />
        </View>
      )}
    </Screen>
  );
}
export function HomeScreenView({ vm }: { vm: HomeViewModel }): JSX.Element {
  return (
    <ScreenVisit>
      <HomeStates vm={vm} />
    </ScreenVisit>
  );
}
export function HomeScreen(): JSX.Element {
  const { t } = useHomeT();
  const vm = useHomeViewModel();
  return (
    <>
      <head.Title>{t('common:documentTitle', { title: t('feed:documentTitle') })}</head.Title>
      <HomeScreenView vm={vm} />
    </>
  );
}
