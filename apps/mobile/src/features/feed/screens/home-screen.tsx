import { officeSourceLines } from '@citizenrun/cards';
import { assertNever } from '@citizenrun/shared';
import type { ErrorCode, OfficeSummary, TFunction } from '@citizenrun/shared';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { JSX, ReactElement, ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { HomeOfficeCard } from '@/features/feed/components/home-office-card';
import {
  OwnPostOverlays,
  OwnPosts,
  isOwnPostOverlayOpen,
  useOwnPostMenu,
} from '@/features/feed/components/own-posts';
import { UploadRow } from '@/features/feed/components/upload-row';
import type { HomeOfficesData, HomeOfficesViewModel } from '@/features/feed/view-models/home.types';
import { useHomeViewModel } from '@/features/feed/view-models/use-home-view-model';
import { navigateTo, useScreenFocused } from '@/lib/navigation';
import { useNow } from '@/lib/now';
import type { OfficeEntry } from '@/lib/view-models/common.types';
import { head } from '@/platform/head';
import { Button } from '@/ui/components/button';
import { EmptyState } from '@/ui/components/empty-state';
import { List } from '@/ui/components/list';
import { Notice } from '@/ui/components/notice';
import { Screen, ScreenVisit } from '@/ui/components/screen';
import type { ScreenProps } from '@/ui/components/screen';
import { SourcesSheet } from '@/ui/components/sources-sheet';
import { presentSources } from '@/ui/present';
import type { SourceEntry } from '@/ui/present';
import { playHaptic } from '@/ui/haptic';
import { useBreakpoint } from '@/ui/shells/use-breakpoint';
import { space } from '@/ui/tokens';

type ReadyHome = Extract<HomeOfficesViewModel, { status: 'ready' }>;

const HOME_NAMESPACES = ['feed', 'office', 'post', 'common', 'errors'] as const;

const TEST_IDS = {
  screen: 'feed.home',
  retry: 'feed.home-retry',
  list: 'feed.list',
  nationwide: 'feed.offices-nationwide',
  setLocation: 'feed.offices-set-location',
  empty: 'feed.offices-empty',
  sourcesSheet: 'feed.sources-sheet',
} as const;

// The bar of Home appears only at compact. Larger screens already have Explore in the rail.
const HOME_BAR: NonNullable<ScreenProps['appBar']> = {
  variant: 'home',
  unreadMessages: 0,
  onOpenMessages: null,
};

/** Where the list keeps its scroll offset between visits of the tab. */
const RESTORE_KEY = '/#offices';

// The room between the top of a window with no app bar and the first card.
const TOP_ROOM: ViewStyle = { height: space.x4 };
const UNDER_NOTICE: ViewStyle = { paddingBottom: space.x4 };
// The last card stands clear of what is under the list, as it does of the card before it.
const END_ROOM: ViewStyle = { height: space.feedGap };
// A state that takes the whole screen stands a little under the bar and clear of the tab bar.
const TOP_STATE: ViewStyle = { paddingTop: space.x4, paddingBottom: space.x8 };

/** The home bar is a phone's: from medium up the mark stands in the rail. */
function useHomeBar(): NonNullable<ScreenProps['appBar']> | null {
  const layout = useBreakpoint();
  return layout.breakpoint === 'compact' ? HOME_BAR : null;
}

/** The screen's translate function as the presenters take it. */
function useHomeT(): { t: TFunction; locale: string } {
  const { t, i18n } = useTranslation(HOME_NAMESPACES);
  // The typed t accepts catalog keys only; the presenters pass each key as a plain string.
  return { t: t as unknown as TFunction, locale: i18n.language };
}

/**
 * The sentence of an error code. The one code whose sentence holds a date this screen does not have
 * reads the generic sentence.
 */
function errorSentence(code: ErrorCode, t: TFunction): string {
  return code === 'handle_change_too_soon' ? t('errors:generic') : t(`errors:${code}`);
}

/** Words keep the gutter on a phone, where the feed column runs to the edges for its cards. */
function Words({ children, style }: { children: ReactNode; style?: ViewStyle }): JSX.Element {
  const layout = useBreakpoint();
  return (
    <View
      style={[layout.breakpoint === 'compact' ? { paddingHorizontal: layout.gutter } : null, style]}
    >
      {children}
    </View>
  );
}

/** Said when the list is the whole country's: there is no location to choose offices by. */
function NationwideNotice({ data }: { data: HomeOfficesData }): JSX.Element {
  const { t } = useTranslation(HOME_NAMESPACES);
  return (
    <Notice
      kind="info"
      text={t('feed:offices.nationwide')}
      action={{
        label: t('feed:offices.setLocation'),
        onPress: () => {
          navigateTo(data.setLocationHref);
        },
        testID: TEST_IDS.setLocation,
      }}
      testID={TEST_IDS.nationwide}
    />
  );
}

/** A state that takes the whole screen: its sentence is the heading, since the home bar holds none. */
function StateFrame({ children }: { children: ReactNode }): JSX.Element {
  const appBar = useHomeBar();
  return (
    <Screen width="feed" appBar={appBar} testID={TEST_IDS.screen}>
      <Words style={TOP_STATE}>{children}</Words>
    </Screen>
  );
}

/** The fields a card shows a proof for, in the order the office page lists them. */
function sourceLabels(t: TFunction): { field: string; label: string }[] {
  return [
    { field: 'payAmountCents', label: t('office:field.payAmountCents') },
    { field: 'payAnnualCents', label: t('office:field.payAnnualCents') },
    { field: 'hoursPerWeek', label: t('office:field.hoursPerWeek') },
    { field: 'filingDeadline', label: t('office:field.filingDeadline') },
    { field: 'filingFeeCents', label: t('office:field.filingFeeCents') },
  ];
}

/** The office whose sources the sheet shows, kept after it closes so its words stay while it leaves. */
type Sources = { office: OfficeSummary; open: boolean };

/**
 * The one sources sheet of the list: the proofs of the card whose source row was pressed. Its pay
 * and filing entries print the lines that card's canvas prints.
 */
function CardSources({
  sources,
  onClose,
}: {
  sources: Sources | null;
  onClose: () => void;
}): JSX.Element {
  const { t, locale } = useHomeT();
  const now = useNow();
  const office = sources?.office ?? null;
  const entries = useMemo<SourceEntry[]>(() => {
    if (office === null) {
      return [];
    }
    const ctx = { locale, now };
    return presentSources(
      office.fieldMeta,
      sourceLabels(t),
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

function keyOf(entry: OfficeEntry): string {
  return entry.itemKey;
}

function typeOf(): string {
  return 'card';
}

const NO_ENTRIES: readonly OfficeEntry[] = [];

/**
 * The success haptic of a post that was created: once each time the count rises while the screen
 * is mounted. The count the screen first reads is where it starts, so nothing plays for a post
 * made before.
 */
function usePostedHaptic(postedSeq: number | null): void {
  const last = useRef<number | null>(null);
  useEffect(() => {
    if (postedSeq === null) {
      return;
    }
    if (last.current !== null && postedSeq > last.current) {
      playHaptic('success');
    }
    last.current = postedSeq;
  }, [postedSeq]);
}

/**
 * The list: one office card after another with the feed's gap between them. Above the first
 * stand the post that is being sent, the posts the viewer made in this session, and, when the
 * offices are the whole country's, the notice that says so. While the first page loads it is
 * three card skeletons in the same frame.
 */
function OfficeList({ vm }: { vm: ReadyHome | { status: 'loading' } }): JSX.Element {
  const bar = useHomeBar();
  const { t } = useHomeT();
  const appBar =
    bar?.variant === 'home' && vm.status === 'ready'
      ? {
          ...bar,
          discovery: (
            <Button
              variant="quiet"
              icon="search"
              size="sm"
              href="/explore"
              label={t('common:ui.nav.explore')}
              testID="feed.explore"
            />
          ),
        }
      : bar;
  const focused = useScreenFocused();
  const { shown, openMenu, markShare, closeMenu } = useOwnPostMenu();
  const [sources, setSources] = useState<Sources | null>(null);
  const openSources = useCallback((office: OfficeSummary): void => {
    setSources({ office, open: true });
  }, []);
  const closeSources = useCallback((): void => {
    setSources((shown) => (shown === null ? null : { ...shown, open: false }));
  }, []);

  const data = vm.status === 'ready' ? vm.data : null;
  const scope = data?.scope ?? 'mine';
  const viewerIssueIds = data?.viewerIssueIds;
  const renderItem = useCallback(
    (entry: OfficeEntry): ReactElement => (
      <HomeOfficeCard
        entry={entry}
        scope={scope}
        viewerIssueIds={viewerIssueIds ?? []}
        onOpenSources={openSources}
      />
    ),
    [scope, viewerIssueIds, openSources],
  );

  // With no bar above it the first card keeps clear of the top of the window.
  const top = appBar === null ? <View style={TOP_ROOM} /> : null;
  const header =
    data === null ? (
      top
    ) : (
      <>
        <UploadRow upload={data.upload} />
        {top}
        <OwnPosts
          posts={data.ownPosts}
          active={focused && !isOwnPostOverlayOpen(data, shown)}
          onRetryMedia={data.onRetryMedia}
          onOpenMenu={openMenu}
          onShareFrom={markShare}
        />
        {data.scope === 'nation' ? (
          <Words style={UNDER_NOTICE}>
            <NationwideNotice data={data} />
          </Words>
        ) : null}
      </>
    );

  return (
    <>
      <Screen
        width="feed"
        scroll={false}
        appBar={appBar}
        offline={vm.status === 'ready' && vm.stale}
        testID={TEST_IDS.screen}
      >
        <List<OfficeEntry>
          items={data?.offices.items ?? NO_ENTRIES}
          renderItem={renderItem}
          keyOf={keyOf}
          typeOf={typeOf}
          header={header}
          separator="dotted"
          loadingShape="card"
          status={data?.offices.status ?? 'loading'}
          end={<View style={END_ROOM} />}
          {...(data === null
            ? {}
            : {
                onEndReached: data.offices.onEndReached,
                onRetryMore: data.offices.onRetryMore,
                onRefresh: data.onRefresh,
                refreshing: vm.status === 'ready' && vm.refreshing,
              })}
          restoreKey={RESTORE_KEY}
          testID={TEST_IDS.list}
        />
      </Screen>
      <CardSources sources={sources} onClose={closeSources} />
      {data === null ? null : <OwnPostOverlays data={data} shown={shown} onCloseMenu={closeMenu} />}
    </>
  );
}

/** No office is loaded for the viewer's districts: the next step is another place. */
function NoOffices({ data }: { data: HomeOfficesData }): JSX.Element {
  const { t } = useTranslation(HOME_NAMESPACES);
  return (
    <StateFrame>
      {data.scope === 'nation' ? (
        <View style={UNDER_NOTICE}>
          <NationwideNotice data={data} />
        </View>
      ) : null}
      <EmptyState
        kind="empty"
        art="chair"
        headingLevel={1}
        title={t('feed:offices.emptyTitle')}
        body={t('feed:offices.emptyBody')}
        action={{
          label: t('feed:offices.setLocation'),
          href: data.setLocationHref,
          testID: `${TEST_IDS.empty}-action`,
        }}
        testID={TEST_IDS.empty}
      />
    </StateFrame>
  );
}

/** True when the list has come to its end with nothing in it. */
function hasNoOffices(data: HomeOfficesData): boolean {
  const { items, status } = data.offices;
  return items.length === 0 && (status === 'end' || status === 'ready');
}

function HomeStates({ vm }: { vm: HomeOfficesViewModel }): JSX.Element {
  const { t } = useHomeT();
  usePostedHaptic(vm.status === 'ready' ? vm.data.postedSeq : null);
  switch (vm.status) {
    case 'loading':
      return <OfficeList vm={vm} />;
    case 'error':
      return (
        <StateFrame>
          <EmptyState
            kind="error"
            art="chair"
            headingLevel={1}
            title={t('common:states.errorTitle')}
            body={errorSentence(vm.code, t)}
            action={{ label: t('common:ui.retry'), onPress: vm.onRetry, testID: TEST_IDS.retry }}
          />
        </StateFrame>
      );
    case 'offline':
      return (
        <StateFrame>
          <EmptyState
            art="chair"
            headingLevel={1}
            title={t('common:states.offlineTitle')}
            body={t('common:states.offlineBody')}
            action={{ label: t('common:ui.retry'), onPress: vm.onRetry, testID: TEST_IDS.retry }}
          />
        </StateFrame>
      );
    case 'ready':
      return hasNoOffices(vm.data) ? <NoOffices data={vm.data} /> : <OfficeList vm={vm} />;
    default:
      return assertNever(vm);
  }
}

/**
 * SCR-home: the offices of the viewer's districts, or of the whole country while no location is
 * set, as a column of office cards. Every state of the view-model is one visit of the screen.
 */
export function HomeScreenView({ vm }: { vm: HomeOfficesViewModel }): JSX.Element {
  return (
    <ScreenVisit>
      <HomeStates vm={vm} />
    </ScreenVisit>
  );
}

export function HomeScreen(): JSX.Element {
  const { t } = useTranslation(HOME_NAMESPACES);
  const vm = useHomeViewModel();
  return (
    <>
      <head.Title>{t('common:documentTitle', { title: t('feed:documentTitle') })}</head.Title>
      <HomeScreenView vm={vm} />
    </>
  );
}
