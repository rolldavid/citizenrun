import type { CardContext } from '@citizenrun/cards';
import type { TFunction } from '@citizenrun/shared';
import { useMemo, useRef, useState } from 'react';
import type { JSX } from 'react';
import { ScrollView, View } from 'react-native';
import type { HostInstance, ViewStyle } from 'react-native';

import { PublicFooter } from '@/features/nudges';
import { SafetyOverlays, ShareMenu } from '@/features/safety';
import { useNow } from '@/lib/now';
import { EmptyState } from '@/ui/components/empty-state';
import { Menu } from '@/ui/components/menu';
import { OfficeRow } from '@/ui/components/office-row';
import { Screen } from '@/ui/components/screen';
import type { ScreenProps } from '@/ui/components/screen';
import { SectionHeader } from '@/ui/components/section-header';
import { Text } from '@/ui/components/text';
import { presentItemMenu } from '@/ui/present/item-menu';
import { presentOfficeRow } from '@/ui/present/present-office-row';
import { space } from '@/ui/tokens';
import { noSnippet } from '@/ui/web-attrs';

import type { UserProfileViewModel } from '../view-models/user-profile.types';

import { FollowListSheet } from './follow-list-sheet';
import { HelpNotice } from './help-button';
import { MenuAnchor } from './menu-anchor';
import { PostGrid } from './post-grid';
import { useUserT } from './use-user-t';
import { UserHeader } from './user-header';
import { USER_TEST_IDS } from './user-test-ids';

type ReadyUser = Extract<UserProfileViewModel, { status: 'ready' }>;
type RunningItem = ReadyUser['data']['running'][number];
type AppBar = NonNullable<ScreenProps['appBar']>;

/** A handle as it is written. */
const AT = '@';

const FILL: ViewStyle = { flex: 1, minHeight: 0 };
const STATE: ViewStyle = { paddingTop: space.x4, paddingBottom: space.x8 };
// The header, then what the grid stands under, a step over its first cells.
const OVER_POSTS: ViewStyle = { paddingTop: space.x4, paddingBottom: space.x4 };
const SECTION: ViewStyle = { paddingTop: space.x6 };
// The offices run for, each a row card.
const ROWS: ViewStyle = { gap: space.x2 };
// Why an offer of help did not go in, a step under the header.
const UNDER_HEADER: ViewStyle = { paddingTop: space.x4 };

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
 * what the view-model holds is drawn: no issue and no place of the account (INV-18). All of it is
 * the account's own, so one view holds it that search engines are told not to quote (INV-19). A
 * visitor with no session on the web finds the public footer under the page at every width. The
 * screen loads this module on demand (D-1058).
 */
export function UserPage({ vm, onBack }: { vm: ReadyUser; onBack: () => void }): JSX.Element {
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
            onPress: () => {
              setMenuOpen(true);
            },
            testID: 'profile.more',
          },
  };

  const header = <UserHeader data={data} stale={stale} t={t} />;
  const footer =
    data.publicPage === null
      ? {}
      : { footer: <PublicFooter chrome={data.publicPage} testID="public.footer" /> };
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
        <Screen
          width="profile"
          appBar={appBar}
          scroll={false}
          offline={stale}
          {...footer}
          testID={USER_TEST_IDS.screen}
        >
          <MenuAnchor anchor={anchor} />
          <View style={FILL} testID={USER_TEST_IDS.content} {...noSnippet()}>
            <ScrollView
              style={FILL}
              contentContainerStyle={STATE}
              showsVerticalScrollIndicator={false}
            >
              {header}
            </ScrollView>
          </View>
        </Screen>
        {overlays}
      </>
    );
  }

  const top = (
    <View style={OVER_POSTS}>
      {header}
      {data.help === null || data.help.errorCode === null ? null : (
        <View style={UNDER_HEADER}>
          <HelpNotice code={data.help.errorCode} t={t} />
        </View>
      )}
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
      <Screen
        width="profile"
        appBar={appBar}
        scroll={false}
        offline={stale}
        {...footer}
        testID={USER_TEST_IDS.screen}
      >
        <MenuAnchor anchor={anchor} />
        <View style={FILL} testID={USER_TEST_IDS.content} {...noSnippet()}>
          <PostGrid
            posts={data.posts}
            top={top}
            empty={<EmptyState art="none" title={t('profile:user.noPosts')} />}
            t={t}
            onRefresh={data.onRefresh}
            refreshing={vm.refreshing}
            restoreKey={`/u/${profile.handle}#grid`}
            testID={USER_TEST_IDS.postGrid}
          />
        </View>
      </Screen>
      {overlays}
    </>
  );
}
