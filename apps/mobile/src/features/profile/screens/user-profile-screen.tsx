import type { CardContext } from '@citizenrun/cards';
import { assertNever } from '@citizenrun/shared';
import type { ErrorCode, TFunction } from '@citizenrun/shared';
import { useMemo, useRef, useState } from 'react';
import type { JSX, ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { ScrollView, View } from 'react-native';
import type { HostInstance, ViewStyle } from 'react-native';

import { SafetyOverlays, ShareMenu } from '@/features/safety';
import { goBack } from '@/lib/navigation';
import { useNow } from '@/lib/now';
import { head } from '@/platform/head';
import { EmptyState } from '@/ui/components/empty-state';
import { MediaGrid } from '@/ui/components/media-grid';
import { Menu } from '@/ui/components/menu';
import { OfficeRow } from '@/ui/components/office-row';
import { Screen, ScreenVisit } from '@/ui/components/screen';
import type { ScreenProps } from '@/ui/components/screen';
import { SectionHeader } from '@/ui/components/section-header';
import { Skeleton } from '@/ui/components/skeleton';
import { Text } from '@/ui/components/text';
import { presentItemMenu } from '@/ui/present/item-menu';
import { presentOfficeRow } from '@/ui/present/present-office-row';
import { space } from '@/ui/tokens';

import { FollowListSheet } from '../components/follow-list-sheet';
import { MenuAnchor } from '../components/menu-anchor';
import { PostGrid } from '../components/post-grid';
import { UserHeader } from '../components/user-header';
import { useUserProfileViewModel } from '../view-models/use-user-profile-view-model';
import type { UserProfileViewModel } from '../view-models/user-profile.types';

export type UserProfileScreenProps = { handle: string };

type ReadyUser = Extract<UserProfileViewModel, { status: 'ready' }>;
type RunningItem = ReadyUser['data']['running'][number];
type AppBar = NonNullable<ScreenProps['appBar']>;

const USER_NAMESPACES = ['profile', 'common', 'errors', 'office', 'cards', 'post'] as const;

const SCREEN_ID = 'profile.user-screen';
const GRID_ID = 'profile.post-grid';

/** A handle as it is written. */
const AT = '@';

const FILL: ViewStyle = { flex: 1, minHeight: 0 };
// What stands under the app bar starts a step below it.
const TOP: ViewStyle = { paddingTop: space.x4 };
const STATE: ViewStyle = { paddingTop: space.x4, paddingBottom: space.x8 };
// The header, then what the grid stands under, a step over its first cells.
const OVER_POSTS: ViewStyle = { paddingTop: space.x4, paddingBottom: space.x4 };
const SECTION: ViewStyle = { paddingTop: space.x6 };
// The offices run for, each a row card.
const ROWS: ViewStyle = { gap: space.x2 };
// The loading blocks stand where the header's photo and its lines will.
const LOADING_HEADER: ViewStyle = { flexDirection: 'row', alignItems: 'flex-start', gap: space.x4 };
const LOADING_LINES: ViewStyle = { flex: 1, minWidth: 0 };
const LOADING_GRID: ViewStyle = { flex: 1, minHeight: 0, paddingTop: space.x4 };

/** Out of a screen reader's way: every loading block after the first, which says nothing new. */
const QUIET = {
  'aria-hidden': true,
  accessibilityElementsHidden: true,
  importantForAccessibility: 'no-hide-descendants',
} as const;

/** Back from an account's page: where the viewer came from, or Home on a direct load. */
function leave(): void {
  goBack('/');
}

/** The screen's translate function as the presenters take it, and the language it speaks. */
function useUserT(): { t: TFunction; locale: string } {
  const { t, i18n } = useTranslation(USER_NAMESPACES);
  // The typed t accepts catalog keys only; the presenters pass each key as a plain string.
  return { t: t as unknown as TFunction, locale: i18n.language };
}

/** The sentence of an error code; the one that needs a date the screen does not have is the generic one. */
function errorSentence(code: ErrorCode, t: TFunction): string {
  return code === 'handle_change_too_soon' ? t('errors:generic') : t(`errors:${code}`);
}

/** The bar of a state that shows no account: the way back, and nothing else. */
const PLAIN_BAR: AppBar = { variant: 'screen', title: null, onBack: leave };

/** A full-screen state of the page: its sentence is the heading. */
function StateFrame({ children }: { children: ReactNode }): JSX.Element {
  return (
    <Screen width="profile" appBar={PLAIN_BAR} testID={SCREEN_ID}>
      <View style={STATE}>{children}</View>
    </Screen>
  );
}

/** The page while it loads: blocks in the shape of the header, then the grid's own waiting cells. */
function UserLoading(): JSX.Element {
  return (
    <Screen width="profile" appBar={PLAIN_BAR} scroll={false} testID={SCREEN_ID}>
      <View style={TOP}>
        <View style={LOADING_HEADER}>
          <Skeleton shape="circle" />
          <View {...QUIET} style={LOADING_LINES}>
            <Skeleton shape="line" lines={3} />
          </View>
        </View>
      </View>
      <View {...QUIET} style={LOADING_GRID}>
        <MediaGrid columns={3} gap="pip" cells={[]} status="loading" testID={GRID_ID} />
      </View>
    </Screen>
  );
}

/** One public run as a row: the office as every list words it, then whether the run is filed. */
function RunningRow({
  item,
  t,
  ctx,
}: {
  item: RunningItem;
  t: TFunction;
  ctx: CardContext;
}): JSX.Element {
  const row = presentOfficeRow(item.entry.office, t, ctx);
  return (
    <OfficeRow
      {...row}
      line={t('profile:user.runningLine', {
        line: row.line,
        status: item.entry.filed ? t('profile:user.filed') : t('common:notVerifiedTag'),
      })}
      tag={null}
      action={null}
      href={item.officeHref}
      testID="profile.user-running-row"
    />
  );
}

/**
 * The ready page: the header, the offices the account runs for in public, then its posts. Only
 * what the view-model holds is drawn: no issue and no place of the account (INV-18).
 */
function UserPage({ vm }: { vm: ReadyUser }): JSX.Element {
  const { t, locale } = useUserT();
  const now = useNow();
  const ctx = useMemo<CardContext>(() => ({ locale, now }), [locale, now]);
  const anchor = useRef<HostInstance>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const { data, stale } = vm;
  const { profile } = data;

  const items = presentItemMenu(data.menu, t, { handle: profile.handle, deleteLabel: 'plain' });
  const appBar: AppBar = {
    variant: 'screen',
    title: null,
    onBack: leave,
    center: (
      <Text role="meta" align="center" numberOfLines={1}>
        {AT + profile.handle}
      </Text>
    ),
    action:
      items.length === 0
        ? null
        : {
            icon: 'more',
            label: t('common:ui.more'),
            onPress: () => {
              setMenuOpen(true);
            },
            testID: 'profile.more',
          },
  };

  const header = <UserHeader data={data} stale={stale} t={t} />;
  const overlays = (
    <>
      <Menu
        open={menuOpen}
        onClose={() => {
          setMenuOpen(false);
        }}
        anchor={anchor}
        items={items}
        label={t('common:ui.more')}
        testID="profile.menu"
      />
      <ShareMenu vm={data.shareMenu} anchor={anchor} />
      <SafetyOverlays report={data.report} block={data.block} />
      <FollowListSheet list={data.followList} t={t} ctx={ctx} />
    </>
  );

  if (data.blockedByViewer) {
    // Who it is, one sentence and Unblock: no bio, no count, no run and no post.
    return (
      <>
        <Screen width="profile" appBar={appBar} scroll={false} offline={stale} testID={SCREEN_ID}>
          <MenuAnchor anchor={anchor} />
          <ScrollView style={FILL} contentContainerStyle={STATE}>
            {header}
          </ScrollView>
        </Screen>
        {overlays}
      </>
    );
  }

  const top = (
    <View style={OVER_POSTS}>
      {header}
      {data.running.length === 0 ? null : (
        <View style={SECTION}>
          <SectionHeader label={t('profile:user.running')} />
          <View style={ROWS}>
            {data.running.map((item) => (
              <RunningRow key={item.entry.declarationId} item={item} t={t} ctx={ctx} />
            ))}
          </View>
        </View>
      )}
    </View>
  );

  return (
    <>
      <Screen width="profile" appBar={appBar} scroll={false} offline={stale} testID={SCREEN_ID}>
        <MenuAnchor anchor={anchor} />
        <PostGrid
          posts={data.posts}
          top={top}
          empty={<EmptyState art="none" title={t('profile:user.noPosts')} />}
          t={t}
          onRefresh={data.onRefresh}
          refreshing={vm.refreshing}
          restoreKey={`/u/${profile.handle}#grid`}
          testID={GRID_ID}
        />
      </Screen>
      {overlays}
    </>
  );
}

function UserStates({ vm }: { vm: UserProfileViewModel }): JSX.Element {
  const { t } = useUserT();
  switch (vm.status) {
    case 'loading':
      return <UserLoading />;
    case 'error':
      if (vm.code === 'not_found') {
        // No such account, or one the viewer cannot see: the same sentence for each.
        return (
          <StateFrame>
            <EmptyState
              kind="empty"
              art="chair"
              headingLevel={1}
              title={t('profile:user.notFound')}
            />
          </StateFrame>
        );
      }
      return (
        <StateFrame>
          <EmptyState
            kind="error"
            art="chair"
            headingLevel={1}
            title={t('common:states.errorTitle')}
            body={errorSentence(vm.code, t)}
            action={{
              label: t('common:ui.retry'),
              onPress: vm.onRetry,
              testID: 'profile.user-retry',
            }}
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
            action={{
              label: t('common:ui.retry'),
              onPress: vm.onRetry,
              testID: 'profile.user-retry',
            }}
          />
        </StateFrame>
      );
    case 'ready':
      return <UserPage vm={vm} />;
    default:
      return assertNever(vm);
  }
}

/** SCR-u-handle: an account's page in every state of its view-model, all of them one visit. */
export function UserProfileScreenView({ vm }: { vm: UserProfileViewModel }): JSX.Element {
  return (
    <ScreenVisit>
      <UserStates vm={vm} />
    </ScreenVisit>
  );
}

/** SCR-u-handle: the route's screen. */
export function UserProfileScreen({ handle }: UserProfileScreenProps): JSX.Element {
  const { t } = useUserT();
  const vm = useUserProfileViewModel({ handle });
  return (
    <>
      <head.Title>{t('common:documentTitle', { title: AT + handle })}</head.Title>
      <UserProfileScreenView vm={vm} />
    </>
  );
}
