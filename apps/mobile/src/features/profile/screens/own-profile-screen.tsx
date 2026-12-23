import { canvasColorsFrom } from '@citizenrun/cards';
import type { CardContext } from '@citizenrun/cards';
import { assertNever } from '@citizenrun/shared';
import type { ErrorCode, TFunction } from '@citizenrun/shared';
import { useMemo, useState } from 'react';
import type { JSX, ReactElement, ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { ScrollView, View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { navigateTo } from '@/lib/navigation';
import type { Paged } from '@/lib/view-models/common.types';
import { useNow } from '@/lib/now';
import { head } from '@/platform/head';
import { EmptyState } from '@/ui/components/empty-state';
import type { EmptyStateProps } from '@/ui/components/empty-state';
import { Link } from '@/ui/components/link';
import { List } from '@/ui/components/list';
import { MediaGrid } from '@/ui/components/media-grid';
import { OfficeRow } from '@/ui/components/office-row';
import { Screen } from '@/ui/components/screen';
import type { ScreenProps } from '@/ui/components/screen';
import { Skeleton } from '@/ui/components/skeleton';
import { Text } from '@/ui/components/text';
import { useFontsReady } from '@/ui/fonts';
import { useBreakpoint } from '@/ui/shells/use-breakpoint';
import { useTheme } from '@/ui/theme';
import { color, issue, size, space } from '@/ui/tokens';

import { bookmarkCellPresenter } from '../components/bookmark-cell';
import { candidacyTagFor } from '../components/candidacy-status';
import { FollowListSheet } from '../components/follow-list-sheet';
import { OwnProfileHeader, OwnProfileTabs } from '../components/own-profile-header';
import { OwnProfileLoading } from '../components/own-profile-loading';
import { PostGrid } from '../components/post-grid';
import { presentRunningRow } from '../components/present-running-row';
import { SupportersSection } from '../components/supporters-section';
import type { OwnProfileViewModel, RunningEntry } from '../view-models/own-profile.types';
import type { PostCell } from '../view-models/user-profile.types';
import { useOwnProfileViewModel } from '../view-models/use-own-profile-view-model';

type ReadyProfile = Extract<OwnProfileViewModel, { status: 'ready' }>;
type AppBar = NonNullable<ScreenProps['appBar']>;
type EmptyAction = NonNullable<EmptyStateProps['action']>;

const PROFILE_NAMESPACES = ['profile', 'common', 'errors', 'office', 'cards', 'post'] as const;

/** Where each tab's list keeps its scroll offset. */
const RESTORE_POSTS = '/profile#posts';
const RESTORE_RUNNING = '/profile#running';
const RESTORE_BOOKMARKS = '/profile#bookmarks';

const FILL: ViewStyle = { flex: 1, minHeight: 0 };
// What stands under the app bar starts a step below it.
const TOP: ViewStyle = { paddingTop: space.x4 };
// The tab words: a step under the header, and a step over the tab's first row.
const TABS: ViewStyle = { paddingVertical: space.x4 };
// The way to the viewer's public page stands close under the header, and the tabs close under it.
const CLAIMED_LINK: ViewStyle = { paddingTop: space.x3, alignItems: 'flex-start' };
const TABS_UNDER_LINK: ViewStyle = { paddingTop: space.x2, paddingBottom: space.x4 };
const END_ROOM: ViewStyle = { height: space.x6 };
// The grid stands half its gap outside its cells at each side: what stands above them is set in by
// as much, so the header keeps its place when the tab changes.
const OVER_GRID: ViewStyle = { paddingHorizontal: space.x2 / 2 };
const EMPTY_END: ViewStyle = { paddingBottom: space.x6 };

/** The Posts tab until its first page is asked for: a grid that waits, and asks for nothing. */
const POSTS_WAITING: Paged<PostCell> = {
  items: [],
  status: 'loading',
  onEndReached: () => undefined,
  onRetryMore: () => undefined,
};

/** The screen's translate function as the presenters take it, and the language it speaks. */
function useProfileT(): { t: TFunction; locale: string } {
  const { t, i18n } = useTranslation(PROFILE_NAMESPACES);
  // The typed t accepts catalog keys only; the presenters pass each key as a plain string.
  return { t: t as unknown as TFunction, locale: i18n.language };
}

/** The sentence of an error code; the one that needs a date the screen does not have is the generic one. */
function errorSentence(code: ErrorCode, t: TFunction): string {
  return code === 'handle_change_too_soon' ? t('errors:generic') : t(`errors:${code}`);
}

/**
 * The handle in the app bar's middle. The bar keeps a slot only at the side that holds a control,
 * so the same room at the other side sets the handle in the middle of the bar.
 */
function BarHandle({ handle }: { handle: string }): JSX.Element {
  const layout = useBreakpoint();
  const lead = Math.max(0, size.target - Math.max(0, layout.gutter - space.x1));
  return (
    <View style={{ paddingLeft: lead }}>
      <Text role="meta" align="center" numberOfLines={1}>
        {`@${handle}`}
      </Text>
    </View>
  );
}

/** What stands in a cell until the app's faces have loaded: a canvas is never drawn in a fallback face. */
function CellWait({ width }: { width: number }): JSX.Element {
  return <Skeleton shape="cell" width={width} />;
}

/** One run as a row of the list. */
function RunningRow({ entry, ctx }: { entry: RunningEntry; ctx: CardContext }): JSX.Element {
  const { t } = useProfileT();
  const row = useMemo(() => presentRunningRow(entry, t, ctx), [entry, t, ctx]);
  return <OfficeRow {...row} testID="profile.running-row" />;
}

/**
 * A tab with nothing in it: the header and the tabs, then the sentence and the way to Explore. It
 * scrolls, so nothing is cut on a short screen or at a large text size.
 */
function EmptyTab({
  top,
  pad,
  title,
  body,
  action,
  after = null,
}: {
  top: ReactNode;
  pad: ViewStyle | null;
  title: string;
  body: string;
  action: EmptyAction;
  /** What the tab still holds under its sentence. */
  after?: ReactNode;
}): JSX.Element {
  return (
    <ScrollView
      style={FILL}
      contentContainerStyle={[pad, EMPTY_END]}
      showsVerticalScrollIndicator={false}
    >
      {top}
      <EmptyState kind="empty" art="chair" title={title} body={body} action={action} />
      {after}
    </ScrollView>
  );
}

type TabProps = {
  vm: ReadyProfile;
  /** The header and the tabs: they scroll away with the tab's content. */
  top: ReactElement;
  emptyAction: EmptyAction;
  ctx: CardContext;
};

/**
 * The Posts tab: the viewer's posts as the grid every profile draws, and with none of them the one
 * sentence and the way to make the first.
 */
function PostsTab({ vm, top }: Pick<TabProps, 'vm' | 'top'>): JSX.Element {
  const { t } = useProfileT();
  const { data } = vm;
  return (
    <View style={FILL} role="tabpanel" aria-label={t('profile:tabs.posts')}>
      <PostGrid
        posts={data.posts ?? POSTS_WAITING}
        top={top}
        empty={
          <EmptyState
            kind="empty"
            art="chair"
            title={t('profile:posts.emptyTitle')}
            body={t('profile:posts.emptyBody')}
            action={{
              label: t('profile:posts.create'),
              href: data.createHref,
              variant: 'primary',
              testID: 'profile.empty-create',
            }}
          />
        }
        t={t}
        onRefresh={data.onRefresh}
        refreshing={vm.refreshing}
        restoreKey={RESTORE_POSTS}
        testID="profile.post-grid"
      />
    </View>
  );
}

/**
 * The Running tab: one row a run, at every width (PC6B-28), then the people who offered to help
 * the viewer's campaign, where there are any.
 */
function RunningTab({ vm, top, emptyAction, ctx }: TabProps): JSX.Element {
  const { t } = useProfileT();
  const layout = useBreakpoint();
  const { data } = vm;
  const { running } = data;
  const supporters = data.supporters === null ? null : <SupportersSection rows={data.supporters} />;
  // The list runs the width of the column, so a row card's shadow is not cut at the list's edge;
  // each cell keeps the gutter itself.
  const bleed: ViewStyle = { marginHorizontal: -layout.gutter };
  const cell: ViewStyle = { paddingHorizontal: layout.gutter };
  const waiting = running.status === 'loading';
  const none = running.items.length === 0 && running.status === 'end';
  return (
    <View style={[FILL, bleed]} role="tabpanel" aria-label={t('profile:tabs.running')}>
      {/* A list that is loading draws its skeletons alone. */}
      {waiting ? <View style={cell}>{top}</View> : null}
      <List<RunningEntry>
        items={running.items}
        renderItem={(entry) => (
          <View style={cell}>
            <RunningRow entry={entry} ctx={ctx} />
          </View>
        )}
        keyOf={(entry) => entry.declaration.id}
        separator="soft"
        loadingShape="row"
        // The list draws its empty state only while it is ready: a list that ended with nothing is that.
        status={none ? 'ready' : running.status}
        header={<View style={cell}>{top}</View>}
        empty={
          <EmptyTab
            top={top}
            pad={cell}
            title={t('profile:running.emptyTitle')}
            body={t('profile:running.emptyBody')}
            action={emptyAction}
            after={supporters}
          />
        }
        end={
          <View style={cell}>
            {supporters}
            <View style={END_ROOM} />
          </View>
        }
        onEndReached={running.onEndReached}
        onRetryMore={running.onRetryMore}
        onRefresh={data.onRefresh}
        refreshing={vm.refreshing}
        restoreKey={RESTORE_RUNNING}
        testID="profile.running-list"
      />
    </View>
  );
}

/**
 * The Bookmarks tab: every cell carries its thumbnail and its row card, and the grid decides which
 * one it draws from its own width (D-521). It stands inside the gutter, so a row card is as wide
 * as the header above it, and its cells stand as far apart as the rows of a list (D-907).
 */
function BookmarksTab({ vm, top, emptyAction, ctx }: TabProps): JSX.Element {
  const { t } = useProfileT();
  const theme = useTheme();
  const fontsReady = useFontsReady();
  const { data } = vm;
  const { bookmarks } = data;

  // One presenter for a language, a day and a theme: it keeps each office's cell (D-178).
  const present = useMemo(
    // A poster's white tiles take the light theme's text in both themes.
    () =>
      bookmarkCellPresenter(t, ctx, canvasColorsFrom(theme.name, theme.color, issue, color.light)),
    [t, ctx, theme],
  );
  const cells = useMemo(() => {
    const drawn = bookmarks.items.map(present);
    if (fontsReady) {
      return drawn;
    }
    const wait: ReactElement<{ width: number }> = <CellWait width={0} />;
    return drawn.map((cell) => ({ ...cell, canvas: wait }));
  }, [bookmarks.items, present, fontsReady]);

  // The grid draws nothing in the frame it takes to learn its width, and its skeletons alone while
  // it loads: the header stands above it until the grid draws it itself.
  const [measured, setMeasured] = useState(false);
  const waiting = bookmarks.status === 'loading';
  const none = bookmarks.items.length === 0 && bookmarks.status === 'end';
  return (
    <View
      style={FILL}
      role="tabpanel"
      aria-label={t('profile:tabs.bookmarks')}
      // The panel and the grid in it are laid out together.
      onLayout={() => {
        setMeasured(true);
      }}
    >
      {waiting || !measured ? top : null}
      <MediaGrid
        columns={3}
        gap="x2"
        cells={cells}
        // The list draws its empty state only while it is ready: a list that ended with nothing is that.
        status={none ? 'ready' : bookmarks.status}
        header={<View style={OVER_GRID}>{top}</View>}
        empty={
          <EmptyTab
            top={top}
            pad={OVER_GRID}
            title={t('profile:bookmarks.emptyTitle')}
            body={t('profile:bookmarks.emptyBody')}
            action={emptyAction}
          />
        }
        onEndReached={bookmarks.onEndReached}
        onRetryMore={bookmarks.onRetryMore}
        onRefresh={data.onRefresh}
        refreshing={vm.refreshing}
        restoreKey={RESTORE_BOOKMARKS}
        testID="profile.bookmark-grid"
      />
    </View>
  );
}

/** The ready profile: the header and the tabs at the top of the active tab's own list. */
function ProfileReady({ vm }: { vm: ReadyProfile }): JSX.Element {
  const { t, locale } = useProfileT();
  const now = useNow();
  const { data } = vm;
  const ctx = useMemo<CardContext>(() => ({ locale, now }), [locale, now]);

  const { claimed } = data;
  const top = (
    <View style={TOP}>
      <OwnProfileHeader
        me={data.me}
        profile={data.profile}
        tag={
          claimed === null || claimed.currentStatus === null
            ? null
            : candidacyTagFor(claimed.currentStatus, t)
        }
        editHref={data.editHref}
        onOpenFollowers={data.onOpenFollowers}
        onOpenFollowing={data.onOpenFollowing}
      />
      {claimed === null ? null : (
        <View style={CLAIMED_LINK}>
          <Link href={claimed.href} testID="profile.claimed-link">
            <Text role="caption">{t('profile:own.publicPage')}</Text>
          </Link>
        </View>
      )}
      <View style={claimed === null ? TABS : TABS_UNDER_LINK}>
        <OwnProfileTabs tabs={data.tabs} active={data.tab} onChange={data.onTabChange} />
      </View>
    </View>
  );
  const emptyAction: EmptyAction = {
    label: t('profile:empty.explore'),
    href: data.exploreHref,
    variant: 'primary',
    testID: 'profile.empty-explore',
  };

  // One list a tab; changing tabs swaps it in one frame (MO-cut).
  const tab = (): JSX.Element => {
    switch (data.tab) {
      case 'posts':
        return <PostsTab vm={vm} top={top} />;
      case 'running':
        return <RunningTab vm={vm} top={top} emptyAction={emptyAction} ctx={ctx} />;
      case 'bookmarks':
        return <BookmarksTab vm={vm} top={top} emptyAction={emptyAction} ctx={ctx} />;
      default:
        return assertNever(data.tab);
    }
  };
  return (
    <>
      {tab()}
      <FollowListSheet list={data.followList} t={t} ctx={ctx} />
    </>
  );
}

/** SCR-profile: every state of the viewer's own profile, drawn from its view-model. */
export function OwnProfileScreenView({ vm }: { vm: OwnProfileViewModel }): JSX.Element {
  const { t } = useProfileT();

  const content = (): JSX.Element => {
    switch (vm.status) {
      case 'loading':
        return <OwnProfileLoading />;
      case 'error':
        return (
          <View style={TOP}>
            <EmptyState
              kind="error"
              art="chair"
              // The bar holds no title in this state: the sentence is the screen's heading.
              headingLevel={1}
              title={t('common:states.errorTitle')}
              body={errorSentence(vm.code, t)}
              action={{
                label: t('common:ui.retry'),
                onPress: vm.onRetry,
                testID: 'profile.retry',
              }}
            />
          </View>
        );
      case 'offline':
        return (
          <View style={TOP}>
            <EmptyState
              art="chair"
              headingLevel={1}
              title={t('common:states.offlineTitle')}
              body={t('common:states.offlineBody')}
              action={{
                label: t('common:ui.retry'),
                onPress: vm.onRetry,
                testID: 'profile.retry',
              }}
            />
          </View>
        );
      case 'ready':
        return <ProfileReady vm={vm} />;
      default:
        return assertNever(vm);
    }
  };

  // The handle and the way into settings are the viewer's: the bar shows them once the profile is.
  const handle = vm.status === 'ready' ? vm.data.me.handle : null;
  const appBar: AppBar =
    vm.status === 'ready'
      ? {
          variant: 'screen',
          title: null,
          onBack: null,
          center: handle === null ? null : <BarHandle handle={handle} />,
          action: {
            icon: 'settings',
            label: t('profile:own.settings'),
            onPress: () => {
              navigateTo(vm.data.settingsHref);
            },
            testID: 'profile.settings',
          },
        }
      : { variant: 'screen', title: null, onBack: null };

  return (
    // The same block in the profile column at every breakpoint, under its own bar. A tab's list
    // scrolls itself.
    <Screen
      width="profile"
      appBar={appBar}
      scroll={vm.status !== 'ready'}
      offline={vm.status === 'ready' && vm.stale}
      testID="profile.screen"
    >
      {content()}
    </Screen>
  );
}

/** SCR-profile: the route's screen. */
export function OwnProfileScreen(): JSX.Element {
  const { t } = useProfileT();
  const vm = useOwnProfileViewModel();
  return (
    <>
      <head.Title>{t('common:documentTitle', { title: t('profile:own.title') })}</head.Title>
      <OwnProfileScreenView vm={vm} />
    </>
  );
}
