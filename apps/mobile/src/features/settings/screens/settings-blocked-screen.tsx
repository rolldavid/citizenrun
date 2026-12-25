import type { CardContext } from '@citizenrun/cards';
import type { TFunction } from '@citizenrun/shared';
import { Fragment, useMemo } from 'react';
import type { JSX } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { errorText } from '@/features/settings/components/error-text';
import { SettingsFrame } from '@/features/settings/components/settings-frame';
import { SETTINGS_NAMESPACES } from '@/features/settings/components/settings-translation';
import { useSettingsPanes } from '@/features/settings/components/use-settings-panes';
import { useToastOn } from '@/features/settings/components/use-toast-on';
import type { SettingsBlockedViewModel } from '@/features/settings/view-models/settings-blocked.types';
import { useSettingsBlockedViewModel } from '@/features/settings/view-models/use-settings-blocked-view-model';
import { useNow } from '@/lib/now';
import { head } from '@/platform/head';
import { Button } from '@/ui/components/button';
import { EmptyState } from '@/ui/components/empty-state';
import { List } from '@/ui/components/list';
import { PersonRow } from '@/ui/components/person-row';
import { presentPersonRow } from '@/ui/present/present-person-row';
import { rule, space } from '@/ui/tokens';

type BlockedData = Extract<SettingsBlockedViewModel, { status: 'ready' }>['data'];
type BlockedRow = BlockedData['blocked']['items'][number];

const ROW_ID = 'settings.blocked-row';
const UNBLOCK_ID = 'settings.blocked-unblock';

/** How many accounts the card beside the settings list shows at its own height, with no list that scrolls. */
const SHORT = 8;

/** A handle as it is written. */
const AT = '@';

// The list draws its focus ring inside its own edge, so it stands that much wider than the column
// and its rows stay in line with the column.
const RING = rule.focus + rule.focusGap;
const LIST: ViewStyle = { flex: 1, minHeight: 0, marginHorizontal: -RING };
const SHORT_LIST: ViewStyle = { marginHorizontal: -RING };
// Each row stands a step from the next, and clear of the ring the list draws while it has the
// keyboard's focus.
const ROW: ViewStyle = { paddingHorizontal: RING, paddingVertical: space.x2 / 2 };

/**
 * One blocked account: who it is, and the one thing to do about it. The row is not a link: a
 * blocked account's page shows the viewer nothing.
 */
function BlockedAccount({
  row,
  stale,
  t,
  ctx,
}: {
  row: BlockedRow;
  stale: boolean;
  t: TFunction;
  ctx: CardContext;
}): JSX.Element {
  const { user } = row.view;
  const who = user.name ?? AT + user.handle;
  return (
    <PersonRow
      {...presentPersonRow({ kind: 'account', user, href: null, testID: ROW_ID }, t, ctx)}
      // The whole handle is what tells one account from another, so it has a line of its own.
      stackHandle={true}
      action={
        stale ? (
          <Button
            variant="secondary"
            size="sm"
            label={t('common:states.offlineAction')}
            disabled={true}
            testID={UNBLOCK_ID}
          />
        ) : (
          <Button
            variant="secondary"
            size="sm"
            label={t('profile:user.unblock')}
            accessibilityLabel={t('settings:blocked.unblockNamed', { name: who })}
            onPress={row.onUnblock}
            busy={row.unblocking}
            testID={UNBLOCK_ID}
          />
        )
      }
    />
  );
}

/** The list ended within a few rows: beside the settings list the card is as tall as they are. */
function isShort({ blocked }: BlockedData): boolean {
  return blocked.items.length <= SHORT && blocked.status === 'end';
}

/** Nobody is blocked: the list ended with nothing in it. */
function isEmpty({ blocked }: BlockedData): boolean {
  return blocked.items.length === 0 && blocked.status === 'end';
}

/** The list itself, and the toast of an unblock that was refused. */
function BlockedList({ data, stale }: { data: BlockedData; stale: boolean }): JSX.Element {
  const { t, i18n } = useTranslation(SETTINGS_NAMESPACES);
  // The typed t accepts catalog keys only; the presenter passes each key as a plain string.
  const plain = t as unknown as TFunction;
  const now = useNow();
  const ctx = useMemo<CardContext>(() => ({ locale: i18n.language, now }), [i18n.language, now]);
  const { blocked, errorCode } = data;
  const inPane = useSettingsPanes() !== null;

  useToastOn(errorCode !== null, {
    kind: 'error',
    text: errorCode === null ? '' : errorText(errorCode, t),
  });

  const none = isEmpty(data);
  const empty = <EmptyState art="none" title={t('settings:blocked.empty')} />;
  // With no row there is nothing to scroll: beside the settings list the card is as tall as the words.
  if (none && inPane) {
    return empty;
  }
  const rowOf = (row: BlockedRow): JSX.Element => (
    <View style={ROW}>
      <BlockedAccount row={row} stale={stale} t={plain} ctx={ctx} />
    </View>
  );
  if (inPane && isShort(data)) {
    return (
      <View style={SHORT_LIST} testID="settings.blocked-list">
        {blocked.items.map((row) => (
          <Fragment key={row.view.user.id}>{rowOf(row)}</Fragment>
        ))}
      </View>
    );
  }
  return (
    <View style={LIST}>
      <List<BlockedRow>
        items={blocked.items}
        renderItem={rowOf}
        keyOf={(row) => row.view.user.id}
        loadingShape="row"
        inset={RING}
        // The list draws its empty state only while it is ready: a list that ended with nothing is that.
        status={none ? 'ready' : blocked.status}
        empty={empty}
        onEndReached={blocked.onEndReached}
        onRetryMore={blocked.onRetryMore}
        restoreKey="/settings/blocked#list"
        testID="settings.blocked-list"
      />
    </View>
  );
}

/** SCR-settings-blocked: the accounts the viewer has blocked, each with Unblock. */
export function SettingsBlockedScreenView({ vm }: { vm: SettingsBlockedViewModel }): JSX.Element {
  const { t } = useTranslation(SETTINGS_NAMESPACES);
  const inPane = useSettingsPanes() !== null;
  return (
    <SettingsFrame
      state={vm}
      title={t('settings:blocked.title')}
      parentHref="/settings"
      firstGroup={null}
      marked={true}
      list={!(inPane && vm.status === 'ready' && isShort(vm.data))}
      testID="settings.blocked"
    >
      {(data, stale) => <BlockedList data={data} stale={stale} />}
    </SettingsFrame>
  );
}

export function SettingsBlockedScreen(): JSX.Element {
  const { t } = useTranslation(['common', 'settings']);
  const vm = useSettingsBlockedViewModel();
  return (
    <>
      <head.Title>{t('common:documentTitle', { title: t('settings:blocked.title') })}</head.Title>
      <SettingsBlockedScreenView vm={vm} />
    </>
  );
}
