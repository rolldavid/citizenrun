import { resolveNotificationSettings } from '@citizenrun/shared';
import type { Me } from '@citizenrun/shared';

import { fixtureMe, noop } from '@/lib/view-models/__fixtures__/common';

import type { SettingsNotificationsViewModel } from './settings-notifications.types';

type Ready = Extract<SettingsNotificationsViewModel, { status: 'ready' }>;
type NotificationsData = Ready['data'];
type Push = NotificationsData['push'];

const GRANTED: Push = { supported: true, permission: 'granted', registered: true };

function readyWith(
  overrides: { push?: Push; me?: Me } & Partial<
    Pick<NotificationsData, 'saving' | 'errorCode'>
  > = {},
): Ready {
  const me = overrides.me ?? fixtureMe({ notificationSettings: resolveNotificationSettings({}) });
  return {
    status: 'ready',
    data: {
      settings: me.notificationSettings,
      push: overrides.push ?? GRANTED,
      emailStatus: me.emailStatus,
      hasEmail: me.email !== null,
      saving: overrides.saving ?? null,
      errorCode: overrides.errorCode ?? null,
      accountHref: '/settings/account',
      onSetPush: noop,
      onSetEmail: noop,
      onSetPreviews: noop,
      onEnablePush: noop,
      onOpenSettings: noop,
    },
    refreshing: false,
    stale: false,
  };
}

export const notificationsDefault = readyWith() satisfies SettingsNotificationsViewModel;

export const notificationsPushOff = readyWith({
  push: { supported: true, permission: 'denied', registered: false },
}) satisfies SettingsNotificationsViewModel;

export const notificationsPushBlocked = readyWith({
  push: { supported: true, permission: 'blocked', registered: false },
}) satisfies SettingsNotificationsViewModel;

// The owner of the account wants no news of money and votes.
export const notificationsMoneyVotesOff = readyWith({
  me: fixtureMe({
    notificationSettings: resolveNotificationSettings({
      new_money: { push: false },
      new_vote: { push: false },
    }),
  }),
}) satisfies SettingsNotificationsViewModel;

// A build without the owner's push inputs: granted, but no token reached E-ME-15.
export const notificationsNotRegistered = readyWith({
  push: { supported: true, permission: 'granted', registered: false },
}) satisfies SettingsNotificationsViewModel;

export const notificationsWeb = readyWith({
  push: { supported: false, permission: 'unsupported', registered: false },
}) satisfies SettingsNotificationsViewModel;

export const notificationsNoEmail = readyWith({
  me: fixtureMe({ email: null, signInMethods: ['apple'] }),
}) satisfies SettingsNotificationsViewModel;

export const notificationsEmailBouncing = readyWith({
  me: fixtureMe({ emailStatus: 'bounced' }),
}) satisfies SettingsNotificationsViewModel;

export const notificationsSaving = readyWith({
  saving: 'push:deadline_reminder',
}) satisfies SettingsNotificationsViewModel;

export const notificationsSaveFailed = readyWith({
  errorCode: 'unavailable',
}) satisfies SettingsNotificationsViewModel;

export const notificationsLoading = { status: 'loading' } satisfies SettingsNotificationsViewModel;

export const notificationsError = {
  status: 'error',
  code: 'internal',
  onRetry: noop,
} satisfies SettingsNotificationsViewModel;

export const notificationsOffline = {
  status: 'offline',
  onRetry: noop,
} satisfies SettingsNotificationsViewModel;

export const notificationsStale = {
  ...readyWith(),
  stale: true,
} satisfies SettingsNotificationsViewModel;
