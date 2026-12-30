import { assertNever } from '@citizenrun/shared';
import type { JSX } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import {
  isEmailRow,
  NOTIFICATION_GROUPS,
  rowEmailOn,
  rowPushOn,
} from '@/features/settings/view-models/notification-rows';
import type {
  EmailRowId,
  NotificationGroupId,
  NotificationRowId,
} from '@/features/settings/view-models/notification-rows';
import type { SettingsNotificationsViewModel } from '@/features/settings/view-models/settings-notifications.types';
import { useLineTarget } from '@/ui/components/line-target';
import { Link } from '@/ui/components/link';
import { Notice } from '@/ui/components/notice';
import { Switch } from '@/ui/components/switch';
import { space } from '@/ui/tokens';

import { SettingsGroup } from './settings-frame';
import { SETTINGS_NAMESPACES } from './settings-translation';
import type { SettingsT } from './settings-translation';

type SettingsNotificationsData = Extract<
  SettingsNotificationsViewModel,
  { status: 'ready' }
>['data'];

export type NotificationSwitchesProps = { data: SettingsNotificationsData; stale: boolean };

const PUSH_IDS = {
  offices: 'settings.notify-offices',
  money_votes: 'settings.notify-money-votes',
  results: 'settings.notify-results',
  holders: 'settings.notify-holders',
  deadline_reminder: 'settings.notify-deadline-reminder',
  deadline_changed: 'settings.notify-deadline-changed',
  help: 'settings.notify-help',
  messages: 'settings.notify-messages',
  followers: 'settings.notify-followers',
  account: 'settings.notify-account',
} as const satisfies Record<NotificationRowId, string>;

const EMAIL_IDS = {
  deadline_reminder: 'settings.notify-email-deadline-reminder',
  deadline_changed: 'settings.notify-email-deadline-changed',
  account: 'settings.notify-email-account',
} as const satisfies Record<EmailRowId, string>;

// Space, and no line, parts one kind of notification from the next (D-907).
const NEXT_KIND: ViewStyle = { marginTop: space.x3 };
// The email switch of a kind stands under its push switch, set in from it.
const EMAIL: ViewStyle = { paddingLeft: space.x4 };
const WARNING: ViewStyle = { marginTop: space.x3, marginBottom: space.x2 };
const ADD_EMAIL: ViewStyle = { marginTop: space.x3 };

/** What a kind's push switch says, and under it what the switch covers where that needs saying. */
function pushWords(row: NotificationRowId, t: SettingsT): { label: string; helper?: string } {
  switch (row) {
    case 'offices':
      return {
        label: t('settings:notifications.offices'),
        helper: t('settings:notifications.officesHelper'),
      };
    case 'money_votes':
      return {
        label: t('settings:notifications.moneyVotes'),
        helper: t('settings:notifications.moneyVotesHelper'),
      };
    case 'results':
      return {
        label: t('settings:notifications.results'),
        helper: t('settings:notifications.resultsHelper'),
      };
    case 'holders':
      return {
        label: t('settings:notifications.holders'),
        helper: t('settings:notifications.holdersHelper'),
      };
    case 'deadline_reminder':
      return {
        label: t('settings:notifications.deadlineReminder'),
        helper: t('settings:notifications.deadlineReminderHelper'),
      };
    case 'deadline_changed':
      return {
        label: t('settings:notifications.deadlineChanged'),
        helper: t('settings:notifications.deadlineChangedHelper'),
      };
    case 'help':
      return { label: t('settings:notifications.help') };
    case 'messages':
      return {
        label: t('settings:notifications.messages'),
        helper: t('settings:notifications.messagesHelper'),
      };
    case 'followers':
      return { label: t('settings:notifications.followers') };
    case 'account':
      return { label: t('settings:notifications.account') };
    default:
      return assertNever(row);
  }
}

function groupLabel(group: NotificationGroupId, t: SettingsT): string {
  switch (group) {
    case 'races':
      return t('settings:notifications.groupRaces');
    case 'own_run':
      return t('settings:notifications.groupOwnRun');
    case 'chats':
      return t('settings:notifications.groupChats');
    case 'account':
      return t('settings:notifications.groupAccount');
    default:
      return assertNever(group);
  }
}

function emailLabel(row: EmailRowId, t: SettingsT): string {
  switch (row) {
    case 'deadline_reminder':
      return t('settings:notifications.deadlineEmail');
    case 'deadline_changed':
      return t('settings:notifications.changedEmail');
    case 'account':
      return t('settings:notifications.accountEmail');
    default:
      return assertNever(row);
  }
}

/**
 * SCR-settings-notifications, the switches: one per kind of notification under what it is about, the
 * email switch of a kind under it, and message previews with the chats. A switch shows the saved
 * value until the server answers: it waits while its own change is on its way, and the others take no
 * press meanwhile.
 */
export function NotificationSwitches({ data, stale }: NotificationSwitchesProps): JSX.Element {
  const addEmailTarget = useLineTarget('body');
  const { t } = useTranslation(SETTINGS_NAMESPACES);
  const { settings, saving } = data;
  /** True while the switch saved under `key` takes no press: offline, or another change is on its way. */
  const held = (key: string): boolean => stale || (saving !== null && saving !== key);

  const row = (id: NotificationRowId, index: number): JSX.Element => {
    const words = pushWords(id, t);
    const pushKey = `push:${id}`;
    const emailKey = `email:${id}`;
    return (
      <View key={id} style={index === 0 ? null : NEXT_KIND}>
        <Switch
          label={words.label}
          {...(words.helper === undefined ? {} : { helper: words.helper })}
          value={rowPushOn(settings, id)}
          busy={saving === pushKey}
          disabled={held(pushKey)}
          onChange={(on) => {
            data.onSetPush(id, on);
          }}
          testID={PUSH_IDS[id]}
        />
        {isEmailRow(id) ? (
          <View style={EMAIL}>
            <Switch
              label={emailLabel(id, t)}
              {...(data.hasEmail ? {} : { helper: t('settings:notifications.needEmail') })}
              value={rowEmailOn(settings, id) ?? false}
              busy={saving === emailKey}
              disabled={held(emailKey) || !data.hasEmail}
              onChange={(on) => {
                data.onSetEmail(id, on);
              }}
              testID={EMAIL_IDS[id]}
            />
          </View>
        ) : null}
      </View>
    );
  };

  return (
    <>
      {data.emailStatus === 'ok' ? null : (
        <View style={WARNING}>
          <Notice kind="warning" text={t(`settings:account.emailStatus.${data.emailStatus}`)} />
        </View>
      )}
      {NOTIFICATION_GROUPS.map((group) => (
        <SettingsGroup key={group.id} label={groupLabel(group.id, t)}>
          {group.rows.map(row)}
          {group.id === 'chats' ? (
            <View style={NEXT_KIND}>
              <Switch
                label={t('settings:notifications.previews')}
                value={settings.messagePreviews}
                busy={saving === 'previews'}
                disabled={held('previews')}
                onChange={data.onSetPreviews}
                testID="settings.notify-previews"
              />
            </View>
          ) : null}
        </SettingsGroup>
      ))}
      {data.hasEmail ? null : (
        <View style={ADD_EMAIL}>
          <Link href={data.accountHref} drawn={addEmailTarget} testID="settings.notify-add-email">
            {t('settings:account.addEmail')}
          </Link>
        </View>
      )}
    </>
  );
}
