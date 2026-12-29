import type { CardContext } from '@citizenrun/cards';
import type { TFunction } from '@citizenrun/shared';
import { useMemo, useRef, useState } from 'react';
import type { JSX, ReactNode } from 'react';
import { ScrollView, View } from 'react-native';
import type { HostInstance, ViewStyle } from 'react-native';

import { SafetyOverlays, ShareMenu } from '@/features/safety';
import { useOfficeNow } from '@/lib/filing-clock';
import { EmptyState } from '@/ui/components/empty-state';
import { Menu } from '@/ui/components/menu';
import { OfficeRow } from '@/ui/components/office-row';
import { Screen } from '@/ui/components/screen';
import type { ScreenProps } from '@/ui/components/screen';
import { Tabs } from '@/ui/components/tabs';
import { Text } from '@/ui/components/text';
import { presentItemMenu } from '@/ui/present/item-menu';
import { presentOfficeRow } from '@/ui/present/present-office-row';
import { useBreakpoint } from '@/ui/shells/use-breakpoint';
import { space } from '@/ui/tokens';
import { noSnippet } from '@/ui/web-attrs';

import type { UserProfileViewModel } from '../view-models/user-profile.types';

import { FollowListSheet } from './follow-list-sheet';
import { HelpNotice } from './help-button';
import { MoreButton } from './more-button';
import { PostGrid } from './post-grid';
import { ProfileTabsRow } from './profile-tabs';
import { useUserT } from './use-user-t';
import { UserHeader } from './user-header';
import { USER_TEST_IDS } from './user-test-ids';

type ReadyUser = Extract<UserProfileViewModel, { status: 'ready' }>;
type RunningItem = ReadyUser['data']['running'][number];
type AppBar = NonNullable<ScreenProps['appBar']>;
type UserTab = 'posts' | 'running';

/** A handle as it is written. */
const AT = '@';

const FILL: ViewStyle = { flex: 1, minHeight: 0 };
// With no bar over it the page starts a step under the window's edge, and that step scrolls away.
const UNDER_NO_BAR: ViewStyle = { paddingTop: space.x4 };
const STATE: ViewStyle = { paddingBottom: space.x8 };
// The offices run for, each a row card.
const ROWS: ViewStyle = { gap: space.x2 };
// Why an offer of help did not go in, a step under the header.
const UNDER_HEADER: ViewStyle = { paddingTop: space.x4 };
// With no tabs the grid's first row stands a step under the header.
const NO_TABS: ViewStyle = { height: space.x4 };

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

/** What a tab holds, or the page under its header, scrolling as one. */
function Scrolled({ children }: { children: ReactNode }): JSX.Element {
  const layout = useBreakpoint();
  return (
    // As wide as the column and its gutters, so a card's shadow is not cut at the scroller's edge.
    <ScrollView
      style={[FILL, { marginHorizontal: -layout.gutter }]}
      contentContainerStyle={[STATE, { paddingHorizontal: layout.gutter }]}
      showsVerticalScrollIndicator={false}
    >
      {children}
    </ScrollView>
  );
}

/**
 * The ready page: the header, then the account's posts, and in a second tab the offices it runs for
 * in public where there are any. Only what the view-model holds is drawn: no issue and no place of
 * the account (INV-18). All of it is the account's own, so one view holds it that search engines
 * are told not to quote (INV-19). On a phone the bar shows the handle, the way back and the menu;
 * from medium up the header holds the menu and there is no bar. The screen loads this module on
 * demand (D-1058).
 */
export function UserPage({ vm, onBack }: { vm: ReadyUser; onBack: () => void }): JSX.Element {
  const { t, locale } = useUserT();
  const now = useOfficeNow(vm.data.running.map(({ entry }) => entry.office));
  const ctx = useMemo<CardContext>(() => ({ locale, now }), [locale, now]);
  const compact = useBreakpoint().breakpoint === 'compact';
  const anchor = useRef<HostInstance>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [asked, setAsked] = useState<UserTab>('posts');
  const { data, stale } = vm;
  const { profile, running } = data;
  // An account that stops running while its page is open has its posts alone again.
  const tab: UserTab = running.length === 0 ? 'posts' : asked;

  const items = presentItemMenu(data.menu, t, { handle: profile.handle, deleteLabel: 'plain' });
  const openMenu = (): void => {
    setMenuOpen(true);
  };
  const appBar: AppBar | null = compact
    ? {
        variant: 'screen',
        title: null,
        onBack,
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
                onPress: openMenu,
                testID: 'profile.more-bar',
              },
      }
    : null;

  const header = (
    <UserHeader
      data={data}
      stale={stale}
      more={
        // On a phone the bar over the header holds the menu.
        items.length === 0 || compact ? null : (
          <MoreButton anchor={anchor} onPress={openMenu} t={t} testID="profile.more" />
        )
      }
      t={t}
      locale={locale}
    />
  );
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

  const top = (
    <View style={compact ? null : UNDER_NO_BAR}>
      {header}
      {data.help === null || data.help.errorCode === null ? null : (
        <View style={UNDER_HEADER}>
          <HelpNotice code={data.help.errorCode} t={t} />
        </View>
      )}
      {running.length === 0 ? (
        <View style={NO_TABS} />
      ) : (
        <ProfileTabsRow>
          <Tabs
            tabs={[
              { id: 'posts', label: t('profile:tabs.posts') },
              { id: 'running', label: t('profile:tabs.running') },
            ]}
            active={tab}
            onChange={(id) => {
              setAsked(id === 'running' ? 'running' : 'posts');
            }}
            label={t('profile:tabs.sections')}
            testID="profile.tab"
          />
        </ProfileTabsRow>
      )}
    </View>
  );

  const body = (): JSX.Element => {
    if (data.blockedByViewer) {
      // Who it is, one sentence and Unblock: no bio, no count, no run and no post.
      return (
        <Scrolled>
          <View style={compact ? null : UNDER_NO_BAR}>{header}</View>
        </Scrolled>
      );
    }
    if (tab === 'running') {
      return (
        <Scrolled>
          {top}
          <View style={ROWS} role="tabpanel" aria-label={t('profile:tabs.running')}>
            {running.map((item) => (
              <RunningRow key={item.entry.declarationId} item={item} t={t} ctx={ctx} />
            ))}
          </View>
        </Scrolled>
      );
    }
    return (
      <PostGrid
        posts={data.posts}
        top={top}
        empty={<EmptyState title={t('profile:user.noPosts')} />}
        t={t}
        onRefresh={data.onRefresh}
        refreshing={vm.refreshing}
        restoreKey={`/u/${profile.handle}#grid`}
        testID={USER_TEST_IDS.postGrid}
      />
    );
  };

  return (
    <>
      <Screen
        width="profile"
        appBar={appBar}
        scroll={false}
        offline={stale}
        testID={USER_TEST_IDS.screen}
      >
        <View style={FILL} testID={USER_TEST_IDS.content} {...noSnippet()}>
          {body()}
        </View>
      </Screen>
      {overlays}
    </>
  );
}
