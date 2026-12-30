import type { CardContext } from '@citizenrun/cards';
import type { TFunction } from '@citizenrun/shared';
import { useMemo, useRef, useState } from 'react';
import type { JSX } from 'react';
import { View } from 'react-native';
import type { HostInstance, ViewStyle } from 'react-native';

import { SafetyOverlays, ShareMenu } from '@/features/safety';
import { useOfficeNow } from '@/lib/filing-clock';
import { List } from '@/ui/components/list';
import { Menu } from '@/ui/components/menu';
import { OfficeRow } from '@/ui/components/office-row';
import { Screen } from '@/ui/components/screen';
import type { ScreenProps } from '@/ui/components/screen';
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
import { useUserT } from './use-user-t';
import { UserHeader } from './user-header';
import { USER_TEST_IDS } from './user-test-ids';

// The title of the account's public page comes with the page itself.
export { UserDocumentTitle } from './user-document-title';

type ReadyUser = Extract<UserProfileViewModel, { status: 'ready' }>;
type RunningItem = ReadyUser['data']['running'][number];
type AppBar = NonNullable<ScreenProps['appBar']>;

/** A handle as it is written. */
const AT = '@';

const FILL: ViewStyle = { flex: 1, minHeight: 0 };
// With no bar over it the page starts a step under the window's edge, and that step scrolls away.
const UNDER_NO_BAR: ViewStyle = { paddingTop: space.x4 };
// Why an offer of help did not go in, a step under the header.
const UNDER_HEADER: ViewStyle = { paddingTop: space.x4 };
// The words over the offices run for: a section's step under the header, and one card's gap over them.
const RUNS_HEADING: ViewStyle = { paddingTop: space.x6, paddingBottom: space.x3 };
const END_ROOM: ViewStyle = { height: space.x8 };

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
 * The ready page: the header, then the offices the account runs for in public where there are any. Only what the view-model holds is drawn: no issue and no place of
 * the account (INV-18). All of it is the account's own, so one view holds it that search engines
 * are told not to quote (INV-19). On a phone the bar shows the handle, the way back and the menu;
 * from medium up the header holds the menu and there is no bar. The screen loads this module on
 * demand (D-1058).
 */
export function UserPage({ vm, onBack }: { vm: ReadyUser; onBack: () => void }): JSX.Element {
  const { t, locale } = useUserT();
  const now = useOfficeNow(vm.data.running.map(({ entry }) => entry.office));
  const ctx = useMemo<CardContext>(() => ({ locale, now }), [locale, now]);
  const layout = useBreakpoint();
  const compact = layout.breakpoint === 'compact';
  const anchor = useRef<HostInstance>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const { data, stale } = vm;
  const { profile, running } = data;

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

  // As wide as the column and its gutters, so a card's shadow is not cut at the scroller's edge.
  const bleed: ViewStyle = { marginHorizontal: -layout.gutter };
  const cell: ViewStyle = { paddingHorizontal: layout.gutter };
  // An account the viewer has blocked: who it is, one sentence and Unblock, and no run.
  const runs = data.blockedByViewer ? [] : running;
  const top = (
    <View style={[cell, compact ? null : UNDER_NO_BAR]}>
      {header}
      {data.blockedByViewer || data.help === null || data.help.errorCode === null ? null : (
        <View style={UNDER_HEADER}>
          <HelpNotice code={data.help.errorCode} t={t} />
        </View>
      )}
      {runs.length === 0 ? null : (
        <View style={RUNS_HEADING}>
          <Text role="heading" heading={2}>
            {t('profile:user.running')}
          </Text>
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
        testID={USER_TEST_IDS.screen}
      >
        <View style={FILL} testID={USER_TEST_IDS.content} {...noSnippet()}>
          <View style={[FILL, bleed]}>
            <List<RunningItem>
              items={runs}
              renderItem={(item) => (
                <View style={cell}>
                  <RunningRow item={item} t={t} ctx={ctx} />
                </View>
              )}
              keyOf={(item) => item.entry.declarationId}
              separator="soft"
              loadingShape="row"
              status="end"
              header={top}
              end={<View style={END_ROOM} />}
              onRefresh={data.onRefresh}
              refreshing={vm.refreshing}
              restoreKey={`/u/${profile.handle}#runs`}
              testID="profile.user-runs"
            />
          </View>
        </View>
      </Screen>
      {overlays}
    </>
  );
}
